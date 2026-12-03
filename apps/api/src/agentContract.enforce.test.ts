import { afterEach, describe, expect, it } from "vitest";
import { useChangedOntology } from "./testOntology.js";

/**
 * Runs against a changed copy of the ontology: the correspondence agent may no longer send mail, and the supervisor
 * may no longer use a language model. The folder is chosen before any module reads it.
 */
useChangedOntology([
  { file: "core.md", from: "| `correspondence` | `case.reference`, `case.language`, `applicant.firstName`, `result` | `mail`, `case.status` | no |", to: "| `correspondence` | `case.reference`, `case.language`, `applicant.firstName`, `result` | `case.status` | no |" },
  { file: "core.md", from: "| `case.agentStage`, `case.status` | yes |", to: "| `case.agentStage`, `case.status` | no |" },
]);

const { buildApp } = await import("./app.js");
const { getPerson, sampleDocuments } = await import("./samples.js");
const { Store } = await import("./store.js");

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
  it("a change outside the contract is not kept: no mail, no status change, the case goes to a person, the watcher reports it", async () => {
    const { store, id, ctx } = await setup("mira", ["parent_unsigned", "host_missing"]);
    const a = store.get(id)!;
    expect(a.outbox ?? []).toEqual([]);
    expect(a.status).toBe("submitted");
    expect(a.agent?.stage).toBe("needs_employee");
    expect(a.agent?.escalation?.reasons.join(" ")).toMatch(/correspondence agent's change was not kept: .* write mail/);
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
});
