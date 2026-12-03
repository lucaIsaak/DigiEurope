import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { useChangedOntology } from "./testOntology.js";

/** Runs on a copy of docs/ontology/, so accepted changes are written there and not into the repo. */
const DIR = useChangedOntology([]);

const { buildApp } = await import("./app.js");
const { Store } = await import("./store.js");
const { readOntologyDir } = await import("./ontologyDoc.js");
const { applyChanges, parseOffice, renderOffice, validateOffice } = await import("./ontologyEdit.js");

const NOW = new Date("2026-11-16T10:00:00Z");
const OFFICE = join(DIR, "office.md");

afterEach(() => {
  delete process.env.OPENROUTER_API_KEY;
});

/** A model that answers with the given replies in turn, and records what it was asked. */
function model(...answers: object[]) {
  const asked: { system: string; user: string }[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    asked.push({ system: body.messages[0].content, user: body.messages[1].content });
    const a = answers[Math.min(asked.length - 1, answers.length - 1)];
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(a) } }] }), { status: 200 });
  };
  return { asked, fetchImpl };
}

function setup(fetchImpl?: typeof fetch) {
  const store = new Store();
  const app = buildApp({ store, now: () => NOW, agentFetch: fetchImpl });
  store.login("s-obermeier", "admin");
  store.login("s-beispiel", "worker");
  const as = (token: string) => (o: Record<string, unknown>) => app.inject({ ...o, headers: { "x-staff-token": token } } as never);
  return { store, admin: as("admin"), worker: as("worker") };
}

const costCentre = { op: "add_field", entity: "case", name: "costCentre", type: "text", description: "Cost centre the case is booked to" };

describe("changes to the office's file", () => {
  it("adds to the core through an extension, sends changes of the core to the product team, and keeps the file valid", () => {
    const o = readOntologyDir();
    const r = applyChanges(
      [
        costCentre as never,
        { op: "add_entity", id: "cost_centre", name: "Cost centre", de: "Kostenstelle", group: "organisation", description: "Where costs are booked." },
        { op: "add_relation", from: "case", kind: "booked_to", to: "cost_centre", labelEn: "booked to", labelDe: "gebucht auf", fromCard: "0..*", toCard: "0..1", description: "x" },
        { op: "add_note", entity: "applicant", text: "Here applicants are employees." },
        { op: "update_field", entity: "case", name: "reference", description: "Our file number" },
      ],
      o,
      [],
    );
    expect(r.problems).toEqual([]);
    expect(r.requests).toMatchObject([{ change: { op: "update_field", name: "reference" }, layer: "core" }]);
    expect(r.applied).toHaveLength(4);
    const text = renderOffice(r.sections);
    expect(text).toMatch(/## Case \(office\)\n- extends: `case`/);
    const merged = validateOffice(text).ontology!;
    const c = merged.types.find((t) => t.type === "case")!;
    expect(c.attributes.find((a) => a.name === "costCentre")).toMatchObject({ layer: "office" });
    expect(merged.types.find((t) => t.type === "cost_centre")).toMatchObject({ layer: "office" });
    expect(merged.relations.find((x) => x.kind === "booked_to")).toMatchObject({ from: "case", to: "cost_centre", layer: "office" });
    expect(merged.types.find((t) => t.type === "applicant")!.description).toMatch(/Here applicants are employees\.$/);
    // Written and read back, the file is the same.
    expect(renderOffice(parseOffice(text))).toBe(text);

    // What the office added, it can change and remove; the element takes its relations with it.
    const later = applyChanges([{ op: "update_field", entity: "case", name: "costCentre", type: "number" }, { op: "remove_entity", entity: "cost_centre" }], merged, parseOffice(text));
    expect(later.requests).toEqual([]);
    const after = validateOffice(renderOffice(later.sections)).ontology!;
    expect(after.types.find((t) => t.type === "case")!.attributes.find((a) => a.name === "costCentre")!.type).toBe("number");
    expect(after.types.some((t) => t.type === "cost_centre")).toBe(false);
    expect(after.relations.some((x) => x.kind === "booked_to")).toBe(false);
  });

  it("names mistakes instead of applying them", () => {
    const o = readOntologyDir();
    const r = applyChanges(
      [
        { op: "add_field", entity: "ghost", name: "x", type: "text", description: "" },
        { op: "add_field", entity: "case", name: "reference", type: "text", description: "" },
        { op: "add_relation", from: "case", kind: "x", to: "applicant", labelEn: "x", labelDe: "x", fromCard: "many" as never, toCard: "1", description: "" },
        { op: "add_entity", id: "case", name: "Case", de: "Fall", group: "cases", description: "" },
      ],
      o,
      [],
    );
    expect(r.applied).toEqual([]);
    expect(r.problems).toEqual(['"ghost" is not an element', 'Case already has the field "reference"', "Cardinality must use 1, 0..1, 0..*, 1..*", 'An element with the id "case" exists already']);
  });
});

describe("the editor loop", () => {
  it("only administrators change the ontology; everyone can look", async () => {
    const s = setup();
    expect((await s.worker({ method: "GET", url: "/office/ontology" })).statusCode).toBe(200);
    expect((await s.worker({ method: "POST", url: "/office/ontology/proposals", payload: { entity: "case", message: "x" } })).statusCode).toBe(403);
  });

  it("without a language model it says so and proposes nothing", async () => {
    const s = setup();
    const p = (await s.admin({ method: "POST", url: "/office/ontology/proposals", payload: { entity: "case", message: "Cases need a cost centre." } })).json();
    expect(p.turns.map((t: { role: string }) => t.role)).toEqual(["admin", "ai"]);
    expect(p.turns[1].text).toMatch(/No language model is configured/);
    expect((await s.admin({ method: "POST", url: `/office/ontology/proposals/${p.id}/accept` })).statusCode).toBe(409);
  });

  it("describe → proposal → refine → accept: written to office.md, read again, and recorded", async () => {
    process.env.OPENROUTER_API_KEY = "test";
    const m = model(
      { reply: "Add a cost centre to the case.", changes: [{ ...costCentre, name: "costCenter" }] },
      { reply: "Spelled the British way now.", changes: [costCentre] },
    );
    const s = setup(m.fetchImpl);
    let p = (await s.admin({ method: "POST", url: "/office/ontology/proposals", payload: { entity: "case", message: "Every case is booked to a cost centre; that is missing." } })).json();
    expect(p.status).toBe("open");
    const first = p.turns[1];
    expect(first.changes).toEqual([{ ...costCentre, name: "costCenter" }]);
    expect(first.preview).toMatchObject({ problems: [], requests: [], file: "docs/ontology/office.md" });
    expect(first.preview.changes[0].en).toBe("Add field “costCenter” (text) to Case: Cost centre the case is booked to");
    // The model saw the picked element in full, which layer each part comes from, and the administrator's words.
    expect(m.asked[0]!.user).toMatch(/PICKED: case \(Case \/ Antrag\), layer core/);
    expect(m.asked[0]!.user).toMatch(/field reference \[text\] \(core\)/);
    expect(m.asked[0]!.user).toMatch(/ADMINISTRATOR: Every case is booked to a cost centre/);

    p = (await s.admin({ method: "POST", url: `/office/ontology/proposals/${p.id}/refine`, payload: { message: "British spelling, please." } })).json();
    expect(p.turns.map((t: { role: string }) => t.role)).toEqual(["admin", "ai", "admin", "ai"]);
    expect(m.asked[1]!.user).toMatch(/YOU PROPOSED: .*costCenter[\s\S]*ADMINISTRATOR: British spelling, please\./);

    expect(existsSync(OFFICE)).toBe(false);
    p = (await s.admin({ method: "POST", url: `/office/ontology/proposals/${p.id}/accept` })).json();
    expect(p).toMatchObject({ status: "accepted", decidedBy: "Herr Obermeier", applied: { changes: [costCentre], requests: [] } });
    expect(readFileSync(OFFICE, "utf8")).toMatch(/\| costCentre \| text \| Cost centre the case is booked to \|/);

    const view = (await s.admin({ method: "GET", url: "/office/ontology" })).json();
    expect(view.files).toEqual(["core", "bafoeg-abroad", "office"]);
    expect(view.types.find((t: { type: string }) => t.type === "case").attributes.find((a: { name: string }) => a.name === "costCentre")).toMatchObject({ layer: "office" });
    expect(view.proposals[0]).toMatchObject({ id: p.id, status: "accepted" });
    const ctx = (await s.admin({ method: "GET", url: "/office/context" })).json();
    expect(ctx.findings.filter((f: { kind: string }) => ["schema", "contract", "lifecycle"].includes(f.kind))).toEqual([]);
    expect(ctx.runs[0].reason.en).toBe("Ontology changed in the editor");

    // A second proposal for the same field no longer fits: it is refused, not written twice.
    const again = (await s.admin({ method: "POST", url: "/office/ontology/proposals", payload: { entity: "case", message: "cost centre" } })).json();
    expect(again.turns.at(-1).preview.problems).toEqual(['Case already has the field "costCentre"']);
    expect((await s.admin({ method: "POST", url: `/office/ontology/proposals/${again.id}/accept` })).statusCode).toBe(409);
    expect((await s.admin({ method: "POST", url: `/office/ontology/proposals/${again.id}/reject` })).json().status).toBe("rejected");
  });

  it("a proposal that does not fit goes back to the model once before it is shown", async () => {
    process.env.OPENROUTER_API_KEY = "test";
    const m = model({ reply: "x", changes: [{ op: "add_field", entity: "invoice", name: "total", type: "number", description: "Total" }] }, { reply: "Added to the case instead.", changes: [{ op: "add_field", entity: "case", name: "total", type: "number", description: "Total" }] });
    const s = setup(m.fetchImpl);
    const p = (await s.admin({ method: "POST", url: "/office/ontology/proposals", payload: { entity: "case", message: "We need the total." } })).json();
    expect(m.asked).toHaveLength(2);
    expect(m.asked[1]!.user).toMatch(/THAT COULD NOT BE APPLIED: "invoice" is not an element/);
    expect(p.turns.at(-1)).toMatchObject({ text: "Added to the case instead.", preview: { problems: [] } });
  });

  it("a change to the core is recorded as a request to the product team, and the file is left alone", async () => {
    process.env.OPENROUTER_API_KEY = "test";
    const before = existsSync(OFFICE) ? readFileSync(OFFICE, "utf8") : null;
    const m = model({ reply: "That description belongs to the product.", changes: [{ op: "update_description", entity: "rule", description: "A check." }] });
    const s = setup(m.fetchImpl);
    const p = (await s.admin({ method: "POST", url: "/office/ontology/proposals", payload: { entity: "rule", message: "The description is outdated." } })).json();
    expect(p.turns.at(-1).preview.requests[0]).toMatchObject({ layer: "core", reason: { en: "Belongs to the core: sent to the product team as a request." } });
    const done = (await s.admin({ method: "POST", url: `/office/ontology/proposals/${p.id}/accept` })).json();
    expect(done.applied).toMatchObject({ changes: [], requests: [{ change: { op: "update_description" }, layer: "core" }] });
    expect(existsSync(OFFICE) ? readFileSync(OFFICE, "utf8") : null).toBe(before);
  });
});
