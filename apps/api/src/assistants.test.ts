import { afterEach, describe, expect, it } from "vitest";
import { ALL_AGENTS, ASSISTANTS, OTHER_AUTONOMOUS, contractCoverage, contractOf, ontologyExtract } from "./agentContract.js";
import { buildApp } from "./app.js";
import { askLive } from "./assistant.js";
import { buildGraph } from "./context.js";
import { aiExtract } from "./extraction.js";
import { generateLive } from "./generator.js";
import { readOntologyDir } from "./ontologyDoc.js";
import { getPerson, sampleDocuments } from "./samples.js";
import { checkSchema } from "./schema.js";
import { seedDemoData } from "./seed.js";
import { Store } from "./store.js";

const NOW = new Date("2026-11-16T10:00:00Z");
const REPO = readOntologyDir();

afterEach(() => {
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
});

/** A model that records where it was called and what it was told, and answers with `answer` in that provider's format. */
function model(answer: object) {
  const calls: { url: string; system: string }[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    const anthropic = String(url).includes("anthropic");
    calls.push({ url: String(url), system: anthropic ? body.system : body.messages[0].content });
    const text = JSON.stringify(answer);
    return new Response(JSON.stringify(anthropic ? { content: [{ type: "text", text }] } : { choices: [{ message: { content: text } }] }), { status: 200 });
  };
  return { calls, fetchImpl };
}

describe("every agent and assistant is in the ontology", () => {
  it("each has a contract of the right kind; assistants that change the setup name who confirms", () => {
    expect(contractCoverage(ALL_AGENTS, REPO)).toEqual({ hasTable: true, missing: [], unknown: [], wrongKind: [] });
    expect(ALL_AGENTS).toHaveLength(12);
    const kinds = (kind: string) => ALL_AGENTS.filter((a) => contractOf(a, REPO)!.kind === kind);
    expect(kinds("autonomous")).toEqual(["reader", "verification", "rules", "allocation", "supervisor", "correspondence", ...OTHER_AUTONOMOUS]);
    expect(kinds("assistant")).toEqual([...ASSISTANTS]);
    const confirm = Object.fromEntries(ASSISTANTS.map((a) => [a, contractOf(a, REPO)!.confirmedBy]));
    expect(confirm).toEqual({ process_writer: "process designer", builder_assistant: "process designer", step_documenter: "process designer", student_assistant: "", ontology_editor: "administrator" });
    // A kind in the file that differs from the code is reported.
    const swapped = { ...REPO, contracts: REPO.contracts!.map((c) => (c.agent === "reader" ? { ...c, kind: "assistant" as const } : c)) };
    expect(contractCoverage(ALL_AGENTS, swapped).wrongKind).toEqual([{ agent: "reader", file: "assistant", code: "autonomous" }]);
    // Fixed code says so: no model for the step documenter, the watcher, the rules and the amount.
    expect(["step_documenter", "watcher", "rules", "allocation"].filter((a) => contractOf(a as never, REPO)!.model)).toEqual([]);
    // The student assistant may send a model the curated entries, and nothing about anyone's case.
    expect(contractOf("student_assistant", REPO)!.reads).toEqual(["knowledge"]);
  });

  it("the graph has every agent, the knowledge entries with their sources, ontology changes and findings, all as the schema says", async () => {
    const store = new Store();
    seedDemoData(store, NOW);
    const findings = [{ id: "x", title: { de: "x", en: "x" }, severity: "problem", owner: { id: "s-obermeier" } }];
    const g = buildGraph(store, { cases: true, now: NOW, findings });
    expect(checkSchema(g, REPO)).toEqual({ unknownTypes: [], undeclared: [], tooMany: [] });
    const agents = g.nodes.filter((n) => n.type === "agent");
    expect(agents.map((n) => n.id.slice(6)).sort()).toEqual([...ALL_AGENTS].sort());
    expect(agents.find((n) => n.id === "agent:watcher")!.sub!.en).toBe("Autonomous agent");
    expect(agents.find((n) => n.id === "agent:reader")!.sub!.en).toBe("Autonomous agent");
    expect(agents.find((n) => n.id === "agent:ontology_editor")!.sub!.en).toBe("Assistant");
    expect(g.nodes.filter((n) => n.type === "knowledge").length).toBeGreaterThan(3);
    expect(g.edges.filter((e) => e.kind === "cites").length).toBe(g.nodes.filter((n) => n.type === "knowledge").length);
    expect(g.edges.filter((e) => e.kind === "raised_by" || e.kind === "owned_by").map((e) => e.target)).toEqual(["agent:watcher", "person:s-obermeier"]);

    // The agents are part of the setup that is drawn, linked to what they work on and the role that confirms them.
    const setup = buildGraph(store, { now: NOW });
    expect(checkSchema(setup, REPO)).toEqual({ unknownTypes: [], undeclared: [], tooMany: [] });
    expect(setup.nodes.filter((n) => n.type === "agent")).toHaveLength(12);
    const from = (a: string, kind: string) => setup.edges.filter((e) => e.source === `agent:${a}` && e.kind === kind).map((e) => e.target);
    expect(from("reader", "works_in")).toContain("process:bafoeg.abroad");
    expect(from("process_writer", "assists_with")).toContain("process:bafoeg.abroad");
    expect(from("rules", "applies").length).toBeGreaterThan(3);
    expect(from("reader", "extracts_from").length).toBeGreaterThan(3);
    expect(from("student_assistant", "answers_from")).toHaveLength(g.nodes.filter((n) => n.type === "knowledge").length);
    expect(from("watcher", "watches")).toEqual(["office"]);
    expect(from("ontology_editor", "confirmed_by")).toEqual(["role:admin"]);
    expect(from("process_writer", "confirmed_by")).toEqual(["role:designer"]);
    // Every agent is connected to something, so none floats alone in the picture.
    expect(ALL_AGENTS.filter((a) => !setup.edges.some((e) => e.source === `agent:${a}`))).toEqual([]);

    // The schema view counts the watcher's real findings.
    const app = buildApp({ store, now: () => NOW });
    store.login("s-obermeier", "t");
    const ctx = (await app.inject({ method: "GET", url: "/office/context", headers: { "x-staff-token": "t" } })).json();
    expect(ctx.schema.types.find((t: { type: string }) => t.type === "finding").count).toBe(ctx.findings.length);
    expect(ctx.findings.filter((f: { kind: string }) => ["schema", "contract"].includes(f.kind))).toEqual([]);
  });
});

describe("one connection for every model call", () => {
  const tax = () => sampleDocuments(getPerson("paul", NOW)).find((d) => d.kind === "parent_tax")!;
  const reading = { documentType: "parent_tax", fields: { tax_year: { value: "2025", confidence: 0.9, page: 1 } }, signatures: {} };

  it("OpenRouter when its key is set, Anthropic otherwise; each call carries the assistant's role from the ontology", async () => {
    process.env.OPENROUTER_API_KEY = "or";
    process.env.ANTHROPIC_API_KEY = "an";
    const m = model(reading);
    expect((await aiExtract(tax().content, "application/pdf", m.fetchImpl))?.kind).toBe("parent_tax");
    expect(m.calls[0]!.url).toMatch(/openrouter\.ai/);
    expect(m.calls[0]!.system).toMatch(/^You work as the reader agent of an organisation[^\n]*You prepare cases; a person decides\.[\s\S]*Uploaded document \(Hochgeladenes Dokument\)[\s\S]*YOUR TASK:\nYou read German administrative documents/);

    delete process.env.OPENROUTER_API_KEY;
    const a = model(reading);
    expect((await aiExtract(tax().content, "application/pdf", a.fetchImpl))?.kind).toBe("parent_tax");
    expect(a.calls[0]!.url).toMatch(/api\.anthropic\.com/);
  });

  it("the process writer and the student assistant go through it too, and say who decides", async () => {
    process.env.OPENROUTER_API_KEY = "or";
    const w = model({ steps: [{ id: "a", kind: "trigger" }, { id: "d", kind: "end" }], edges: [{ from: "a", to: "d" }], understood: [], unmapped: [] });
    expect((await generateLive("Start, then end.", w.fetchImpl)).mode).toBe("live");
    expect(w.calls[0]!.url).toMatch(/openrouter\.ai/);
    expect(w.calls[0]!.system).toMatch(/You work as the process writer[\s\S]*You propose; process designer decides\./);
    expect(w.calls[0]!.system).toMatch(/Step \(Schritt\)/);

    const s = model({ answer: "Up to 5,600 EUR.", entryIds: ["tuition"] });
    const r = await askLive("Are tuition fees covered?", "en", s.fetchImpl);
    expect(r).toMatchObject({ mode: "live", answer: "Up to 5,600 EUR." });
    expect(s.calls[0]!.system).toMatch(/Knowledge entry \(Wissenseintrag\)/);
    expect(s.calls[0]!.system).toMatch(/You only answer; you change nothing\./);
    expect(s.calls[0]!.system).not.toMatch(/Applicant|Case \(Antrag\)/);
  });

  it("the extract for an assistant explains only what it is sent", () => {
    const x = ontologyExtract("ontology_editor", ["ontology_proposal"], REPO);
    expect(x).toMatch(/You propose; administrator decides\./);
    expect(x).toMatch(/Ontology change \(Ontologie-Änderung\)/);
    expect(x).not.toMatch(/Applicant|Uploaded document/);
  });
});
