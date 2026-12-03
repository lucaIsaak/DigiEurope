import { CASE_STATUSES } from "@digieurope/shared";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { buildGraph } from "./context.js";
import { transitionAllowed } from "./lifecycle.js";
import { parseOntology, readOntologyDir } from "./ontologyDoc.js";
import { getPerson, sampleDocuments, type Defect } from "./samples.js";
import { checkSchema } from "./schema.js";
import { seedDemoData } from "./seed.js";
import { Store } from "./store.js";

const NOW = new Date("2026-11-16T10:00:00Z");
const REPO = readOntologyDir();

const doc = (transitions: string, states = "| `open` | open / offen | x |\n| `closed` | closed / zu | x |") => `# O

## Ticket
- id: \`ticket\`
- group: cases
- de: Ticket

A ticket.

**States**

| State | Label (en / de) | Description |
|---|---|---|
${states}

**Transitions**

| From | To | By | Description |
|---|---|---|---|
${transitions}
`;

describe("lifecycles in the ontology", () => {
  it("reads states and transitions, with (new) for creation and several actors per row", () => {
    const t = parseOntology(doc("| `(new)` | `open` | applicant | x |\n| `open` | `closed` | caseworker, agent | x |")).types[0]!;
    expect(t.states!.map((s) => s.id)).toEqual(["open", "closed"]);
    expect(t.states![1]!.label).toEqual({ en: "closed", de: "zu" });
    expect(t.transitions).toEqual([
      { from: null, to: "open", by: ["applicant"], description: "x" },
      { from: "open", to: "closed", by: ["caseworker", "agent"], description: "x" },
    ]);
  });

  it("names unknown states, unknown actors, repeated rows and transitions without states", () => {
    expect(() => parseOntology(doc("| `open` | `gone` | caseworker | x |"))).toThrow(/"gone" is not a state of Ticket/);
    expect(() => parseOntology(doc("| `open` | `closed` | robot | x |"))).toThrow(/not robot/);
    expect(() => parseOntology(doc("| `open` | `closed` | agent | x |\n| `open` | `closed` | caseworker | x |"))).toThrow(/listed twice/);
    expect(() => parseOntology(doc("| `open` | `open` | agent | x |"))).toThrow(/must change the state/);
    expect(() => parseOntology(doc("| `open` | `closed` | agent | x |", ""))).toThrow(/no \*\*States\*\* table/);
  });

  it("the Case states in the repo are exactly the statuses the code knows", () => {
    const states = REPO.types.find((t) => t.type === "case")!.states!.map((s) => s.id);
    expect([...states].sort()).toEqual([...CASE_STATUSES].sort());
  });

  it("only a person decides; agents may ask for documents; nobody reopens a decided case", () => {
    expect(transitionAllowed("case", "in_review", "approved", "caseworker", REPO).ok).toBe(true);
    expect(transitionAllowed("case", "in_review", "approved", "agent", REPO)).toMatchObject({ ok: false, reason: expect.stringMatching(/only caseworker/) });
    expect(transitionAllowed("case", "submitted", "info_requested", "agent", REPO).ok).toBe(true);
    expect(transitionAllowed("case", "approved", "submitted", "caseworker", REPO)).toMatchObject({ ok: false, reason: expect.stringMatching(/no change approved → submitted/) });
    // Staying in the same state is no change; entities without states are not governed.
    expect(transitionAllowed("case", "info_requested", "info_requested", "agent", REPO).ok).toBe(true);
    expect(transitionAllowed("rule", "draft", "live", "agent", REPO).ok).toBe(true);
  });
});

describe("the code keeps to the Case lifecycle", () => {
  it("applicant, caseworker, process and agents change statuses only as the ontology allows", async () => {
    const store = new Store();
    const app = buildApp({ store, now: () => NOW });
    store.login("s-obermeier", "t");
    const office = (o: Record<string, unknown>) => app.inject({ ...o, headers: { "x-staff-token": "t" } } as never);
    const create = async (key: string, defects: Defect[]) => {
      const p = getPerson(key, NOW);
      const id = (await app.inject({ method: "POST", url: "/applications", payload: { student: p.student, stay: p.stay, language: "en" } })).json().id as string;
      for (const d of sampleDocuments(p, defects, "en")) {
        await app.inject({ method: "POST", url: `/applications/${id}/documents`, payload: { filename: d.filename, mimeType: "application/pdf", dataBase64: d.content.toString("base64") } });
      }
      return id;
    };
    const path = (id: string) => {
      const seen: string[] = [];
      return {
        seen,
        step: async (r: Promise<{ statusCode: number; body: string }>) => {
          const res = await r;
          expect(res.statusCode, `${seen.join(" → ")}: ${res.body}`).toBeLessThan(400);
          if (seen.at(-1) !== store.get(id)!.status) seen.push(store.get(id)!.status);
        },
      };
    };

    // Complete: the applicant submits (the process runs), a caseworker opens and approves.
    const lea = await create("lea", []);
    const a = path(lea);
    await a.step(app.inject({ method: "POST", url: `/applications/${lea}/submit` }));
    await a.step(office({ method: "POST", url: `/office/cases/${lea}/open` }));
    await a.step(office({ method: "POST", url: `/office/cases/${lea}/actions`, payload: { action: "approve", amount: 500, message: "ok" } }));
    expect(a.seen).toEqual(["submitted", "in_review", "approved"]);

    // With open points, delivered by the portal: a caseworker opens it, the agents ask the student, a caseworker rejects.
    const mira = await create("mira", ["parent_unsigned"]);
    store.put({ ...store.get(mira)!, status: "submitted", submittedAt: NOW.toISOString() });
    const b = path(mira);
    b.seen.push("submitted");
    await b.step(office({ method: "POST", url: `/office/cases/${mira}/open` }));
    await b.step(office({ method: "POST", url: "/admin/agents/run" }));
    await b.step(office({ method: "POST", url: `/office/cases/${mira}/actions`, payload: { action: "reject", message: "Incomplete." } }));
    expect(b.seen).toEqual(["submitted", "in_review", "info_requested", "rejected"]);
    expect(store.get(mira)!.agent?.runs.some((r) => r.agent === "correspondence")).toBe(true);

    expect(store.violations()).toEqual([]);
  });

  it("the seeded demo, with its cases, documents, results and decisions, matches the schema", () => {
    const store = new Store();
    seedDemoData(store, NOW);
    const g = buildGraph(store, { cases: true, now: NOW });
    expect(checkSchema(g, REPO)).toEqual({ unknownTypes: [], undeclared: [], tooMany: [] });
    const count = (type: string) => g.nodes.filter((n) => n.type === type).length;
    for (const type of ["case", "applicant", "parents", "document", "reading", "result", "decision"]) expect(count(type), type).toBeGreaterThan(0);
    expect(store.violations()).toEqual([]);
    // The context graph that is drawn stays the design-time one.
    expect(buildGraph(store).nodes.some((n) => n.type === "case")).toBe(false);
  });
});
