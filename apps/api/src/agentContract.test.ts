import type { Application } from "@digieurope/shared";
import { afterEach, describe, expect, it } from "vitest";
import { changedRefs, contractCoverage, maySend, mayWrite, ontologyExtract } from "./agentContract.js";
import { buildApp } from "./app.js";
import { AGENTS } from "./caseLayer.js";
import { parseOntology, readOntologyDir } from "./ontologyDoc.js";
import { getPerson, sampleDocuments, type Defect } from "./samples.js";
import { seedDemoData } from "./seed.js";
import { Store } from "./store.js";

const NOW = new Date("2026-11-16T10:00:00Z");
const REPO = readOntologyDir();

const doc = (rows: string, owner = "agent") => `# O

## Agent
- id: \`${owner}\`
- group: cases
- de: Agent

An agent.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Which agent |

**Contracts**

| Agent | Reads | Writes | Model | Hands over when |
|---|---|---|---|---|
${rows}
`;

afterEach(() => {
  delete process.env.OPENROUTER_API_KEY;
});

describe("agent contracts in the ontology", () => {
  it("reads one contract per agent, with entities and fields, and — for none", () => {
    const o = parseOntology(doc("| `intake` | `agent`, `agent.name` | — | yes | unreadable |"));
    expect(o.contracts).toEqual([{ agent: "intake", reads: ["agent", "agent.name"], writes: [], model: true, handsOver: "unreadable", confirmedBy: "", kind: "", layers: ["ontology"] }]);
  });

  it("names unknown items, fields, a bad model column, a repeated agent and a table in the wrong place", () => {
    expect(() => parseOntology(doc("| `intake` | `ghost` | — | yes | x |"))).toThrow(/Reads "ghost" is not an entity/);
    expect(() => parseOntology(doc("| `intake` | — | `agent.colour` | no | x |"))).toThrow(/Writes "agent.colour"/);
    expect(() => parseOntology(doc("| `intake` | — | — | maybe | x |"))).toThrow(/Model must be yes or no/);
    expect(() => parseOntology(doc("| `intake` | — | — | no | x |\n| `intake` | — | — | no | x |"))).toThrow(/two contracts/);
    expect(() => parseOntology(doc("| `intake` | — | — | no | x |", "robot"))).toThrow(/only the Agent entity/);
    // The kind has to fit: nobody confirms an autonomous agent; an assistant that changes something names who decides.
    expect(() => parseOntology(doc("| `intake` | — | — | no | x | — | robot |"))).toThrow(/Kind must be autonomous or assistant/);
    expect(() => parseOntology(doc("| `intake` | — | — | no | x | administrator | autonomous |"))).toThrow(/is autonomous, so nobody confirms/);
    expect(() => parseOntology(doc("| `intake` | — | `agent.name` | no | x | — | assistant |"))).toThrow(/the assistant `intake` writes agent.name, so "Confirmed by" must name who decides/);
    expect(parseOntology(doc("| `helper` | `agent` | — | yes | x | — | assistant |")).contracts![0]).toMatchObject({ kind: "assistant", confirmedBy: "" });
  });

  it("every agent in the code has a contract in the repo, and only they do", () => {
    expect(contractCoverage(AGENTS, REPO)).toEqual({ hasTable: true, missing: [], unknown: [], wrongKind: [] });
  });

  it("only what the contract lists may be written or sent; no contract means nothing", () => {
    expect(mayWrite("correspondence", ["mail", "case.status"], REPO).ok).toBe(true);
    expect(mayWrite("reader", ["document.kind", "reading"], REPO).ok).toBe(true);
    expect(mayWrite("allocation", ["decision"], REPO)).toMatchObject({ ok: false, refused: ["decision"] });
    expect(mayWrite("verification", ["applicant.lastName"], REPO).ok).toBe(false);
    // The rules and the amount use no model at all.
    expect(maySend("rules", ["case"], REPO)).toMatchObject({ ok: false, reason: expect.stringMatching(/use a language model/) });
    expect(maySend("verification", ["applicant.lastName", "reading.value"], REPO).ok).toBe(true);
    expect(maySend("verification", ["parents"], REPO)).toMatchObject({ ok: false, refused: ["parents"] });
    expect(mayWrite("reader", ["reading"], { types: [], relations: [] })).toMatchObject({ ok: false, reason: expect.stringMatching(/no contract/) });
  });

  it("names what changed in a case in the ontology's words", () => {
    const store = new Store();
    seedDemoData(store, NOW);
    const a = store.list().find((x) => x.documents.length > 0)!;
    const d = a.documents[0]!;
    const b: Application = {
      ...a,
      status: "info_requested",
      outbox: [...(a.outbox ?? []), { id: "m", to: "student", subject: "s", body: "b", at: "", aiDraft: false, nodeId: "agent:correspondence" }],
      student: { ...a.student, lastName: "Other" },
      documents: [{ ...d, kind: "other" as never, extraction: { ...d.extraction, fields: { ...d.extraction.fields, name: "X" } } }, ...a.documents.slice(1)],
      history: [], updatedAt: "later", officeMessage: "bookkeeping",
    };
    expect(changedRefs(a, b)).toEqual(["applicant.lastName", "case.status", "document.kind", "mail", "reading"]);
    expect(changedRefs(a, { ...a, decision: { outcome: "approved", monthlyAmount: 1, note: "n", decidedAt: "", decidedBy: "x" } })).toEqual(["decision"]);
  });
});

describe("what a model is told", () => {
  it("only the entities and fields it is sent, in the ontology's words, with the agent's role", () => {
    const x = ontologyExtract("supervisor", ["case.reference", "case.stay", "case.proposal", "rule", "result", "applicant.firstName", "applicant.lastName"], REPO);
    expect(x).toMatch(/supervisor agent/);
    expect(x).toMatch(/A person takes over when: Before every decision/);
    expect(x).toMatch(/Case \(Antrag\): One request being handled/);
    expect(x).toMatch(/\(here: BAföG abroad\)/);
    expect(x).toMatch(/- reference \[text\]: For example BAF-2026-00042/);
    expect(x).toMatch(/Rule result \(Prüfergebnis\)/);
    expect(x).toMatch(/Rule result from rule Rule/);
    // Not sent, so not explained.
    expect(x).not.toMatch(/Parents|Decision \(|- status|birthDate|Connector/);
    expect(x.length).toBeLessThan(2500);
  });

  it("case.status is explained with its states", () => {
    expect(ontologyExtract("supervisor", ["case.status"], REPO)).toMatch(/status: one of draft \(The applicant is still filling it in\); submitted/);
  });
});

describe("the agents keep to their contracts", () => {
  async function run(cases: [string, Defect[]][], agentFetch?: typeof fetch) {
    const store = new Store();
    const app = buildApp({ store, now: () => NOW, agentFetch });
    store.login("s-obermeier", "t");
    for (const [key, defects] of cases) {
      const p = getPerson(key, NOW);
      const id = (await app.inject({ method: "POST", url: "/applications", payload: { student: p.student, stay: p.stay, language: "en" } })).json().id as string;
      for (const d of sampleDocuments(p, defects, "en")) {
        await app.inject({ method: "POST", url: `/applications/${id}/documents`, payload: { filename: d.filename, mimeType: "application/pdf", dataBase64: d.content.toString("base64") } });
      }
      store.put({ ...store.get(id)!, status: "submitted", submittedAt: NOW.toISOString() });
    }
    await app.inject({ method: "POST", url: "/admin/agents/run", headers: { "x-staff-token": "t" } });
    const ctx = (await app.inject({ method: "GET", url: "/office/context", headers: { "x-staff-token": "t" } })).json();
    return { store, ctx };
  }

  it("complete, incomplete and doubtful cases: every change the agents make is in their contracts", async () => {
    const { store, ctx } = await run([["lea", []], ["mira", ["parent_unsigned", "host_missing"]], ["paul", ["unclear_income"]]]);
    expect(store.list().map((a) => a.agent?.stage).sort()).toEqual(["needs_employee", "ready_for_approval", "waiting_student"]);
    expect(store.violations()).toEqual([]);
    expect(ctx.findings.filter((f: { kind: string }) => f.kind === "contract")).toEqual([]);
  });

  it("the briefing model gets the ontology extract for what it is sent, and nothing about the rest", async () => {
    process.env.OPENROUTER_API_KEY = "test";
    const systems: string[] = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      systems.push(JSON.parse(String(init?.body)).messages[0].content);
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"summary":"Check the income."}' } }] }), { status: 200 });
    };
    const { store } = await run([["paul", ["unclear_income"]]], fetchImpl);
    expect(store.list()[0]!.agent?.escalation?.llm).toBe(true);
    expect(systems).toHaveLength(1);
    expect(systems[0]).toMatch(/^You work as the supervisor agent/);
    expect(systems[0]).toMatch(/WHAT THE FACTS MEAN[\s\S]*Applicant \(Antragsteller:in\)[\s\S]*YOUR TASK:\nYou brief a caseworker/);
    expect(systems[0]).not.toMatch(/Parents \(Eltern\)|Decision \(Entscheidung\)/);
  });
});
