import { afterEach, describe, expect, it } from "vitest";
import { useChangedOntology } from "./testOntology.js";

/**
 * Runs against a changed copy of the ontology: the correspondence agent may no longer send mail, and the supervisor
 * may no longer use a language model. The folder is chosen before any module reads it.
 */
useChangedOntology([
  { file: "core.md", from: "| `mail`, `case.status`, `case.agentStage` | no |", to: "| `case.status`, `case.agentStage` | no |" },
  { file: "core.md", from: "| `case.agentStage` | yes | Before every decision", to: "| `case.agentStage` | no | Before every decision" },
  // Assistants: the reader may not write values read, the process writer may not use a model, the student assistant may read nothing.
  { file: "core.md", from: "| `document.kind`, `document.readable`, `document.needsReview`, `document.engine`, `reading` | yes | A value is read", to: "| `document.kind`, `document.readable`, `document.needsReview`, `document.engine` | yes | A value is read" },
  { file: "core.md", from: "| `process`, `step` | yes | Always: it writes a draft", to: "| `process`, `step` | no | Always: it writes a draft" },
  { file: "core.md", from: "| `student_assistant` | `knowledge` |", to: "| `student_assistant` | — |" },
]);

const { buildApp } = await import("./app.js");
const { getPerson, sampleDocuments } = await import("./samples.js");
const { Store } = await import("./store.js");
const { readWithMethod } = await import("./extraction.js");
const { generateLive } = await import("./generator.js");
const { askLive, liveAvailable } = await import("./assistant.js");

const NOW = new Date("2026-11-16T10:00:00Z");

afterEach(() => {
  delete process.env.OPENROUTER_API_KEY;
});

async function setup(key: string, defects: Parameters<typeof sampleDocuments>[1], agentFetch?: typeof fetch) {
  const store = new Store();
  const app = buildApp({ store, now: () => NOW, agentFetch });
  store.login("s-obermeier", "t");
  const p = getPerson(key, NOW);
  const id = (await app.inject({ method: "POST", url: "/applications", payload: { student: p.student, stay: p.stay, language: "en" } })).json().id as string;
  for (const d of sampleDocuments(p, defects, "en")) {
    await app.inject({ method: "POST", url: `/applications/${id}/documents`, payload: { filename: d.filename, mimeType: "application/pdf", dataBase64: d.content.toString("base64") } });
  }
  store.put({ ...store.get(id)!, status: "submitted", submittedAt: NOW.toISOString() });
  await app.inject({ method: "POST", url: "/admin/agents/run", headers: { "x-staff-token": "t" } });
  const ctx = (await app.inject({ method: "GET", url: "/office/context", headers: { "x-staff-token": "t" } })).json();
  return { store, id, ctx };
}

describe("enforcing the agent contracts", () => {
  it("a step outside the agent's contract is undone and the process stops there for a person; the watcher reports it", async () => {
    const { store, id, ctx } = await setup("mira", ["parent_unsigned", "host_missing"]);
    const a = store.get(id)!;
    expect(a.outbox ?? []).toEqual([]);
    expect(a.status).toBe("submitted");
    expect(a.flow).toMatchObject({ failed: true, error: { nodeId: "ask", message: expect.stringMatching(/correspondence agent may not change mail .*A person takes over/) } });
    // What the agents did before is kept: the reader read, the rules agent checked.
    expect(a.agent?.runs.map((r) => [r.agent, r.nodeId])).toEqual(expect.arrayContaining([["reader", "read"], ["rules", "inputs"]]));
    expect(store.violations()).toMatchObject([{ kind: "contract", from: "correspondence", to: "mail" }]);
    const f = ctx.findings.find((x: { id: string }) => x.id === "contract-breach:correspondence:mail");
    expect(f.title.en).toBe("Agent “correspondence” stopped: mail is not in its contract");
  });

  it("an agent without a model in its contract does not call one, even with a key set", async () => {
    process.env.OPENROUTER_API_KEY = "test";
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"summary":"x"}' } }] }), { status: 200 });
    };
    const { store, id } = await setup("paul", ["unclear_income"], fetchImpl);
    expect(calls).toBe(0);
    const a = store.get(id)!;
    expect(a.agent?.escalation?.llm).toBe(false);
    expect(a.agent?.runs.some((r) => /No language model used: .*supervisor agent use a language model/.test(r.summary))).toBe(true);
  });

  it("assistants keep to theirs: no model where the contract says so, and the reason is given", async () => {
    process.env.OPENROUTER_API_KEY = "test";
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response("{}", { status: 200 });
    };
    const tax = sampleDocuments(getPerson("paul", new Date("2026-11-16T10:00:00Z"))).find((d) => d.kind === "parent_tax")!;
    const read = await readWithMethod(tax.content, "application/pdf", "ai", 0.8, fetchImpl);
    expect(read.extraction.note).toMatch(/AI reading not allowed: .*reader agent write reading\./);
    const gen = await generateLive("Start, then end.", fetchImpl);
    expect(gen).toMatchObject({ mode: "simulated", fellBack: expect.stringMatching(/process_writer agent use a language model/) });
    expect(liveAvailable()).toBe(false);
    expect((await askLive("Are tuition fees covered?", "en", fetchImpl)).mode).toBe("retrieval");
    expect(calls).toBe(0);
  });
});
