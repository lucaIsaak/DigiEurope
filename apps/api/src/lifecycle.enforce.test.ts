import { describe, expect, it } from "vitest";
import { useChangedOntology } from "./testOntology.js";

/**
 * Runs against a changed copy of the ontology: the agents may no longer ask for documents, and a caseworker may no
 * longer open a case. The folder is chosen before any module reads it.
 */
useChangedOntology([
  { file: "core.md", from: "| `submitted` | `info_requested` | caseworker, agent, process |", to: "| `submitted` | `info_requested` | caseworker, process |" },
  { file: "core.md", from: "| `submitted` | `in_review` | caseworker |", to: "| `submitted` | `in_review` | process |" },
]);

const { buildApp } = await import("./app.js");
const { getPerson, sampleDocuments } = await import("./samples.js");
const { Store } = await import("./store.js");

const NOW = new Date("2026-11-16T10:00:00Z");

function setup() {
  const store = new Store();
  const app = buildApp({ store, now: () => NOW });
  store.login("s-obermeier", "t");
  const office = (o: Record<string, unknown>) => app.inject({ ...o, headers: { "x-staff-token": "t" } } as never);
  return { store, app, office };
}

async function portalCase(s: ReturnType<typeof setup>) {
  const p = getPerson("mira", NOW);
  const id = (await s.app.inject({ method: "POST", url: "/applications", payload: { student: p.student, stay: p.stay, language: "en" } })).json().id as string;
  for (const d of sampleDocuments(p, ["parent_unsigned", "host_missing"], "en")) {
    await s.app.inject({ method: "POST", url: `/applications/${id}/documents`, payload: { filename: d.filename, mimeType: "application/pdf", dataBase64: d.content.toString("base64") } });
  }
  s.store.put({ ...s.store.get(id)!, status: "submitted", submittedAt: NOW.toISOString() });
  return id;
}

describe("enforcing the Case lifecycle", () => {
  it("an agent does not make a status change the ontology does not give it: the step is undone and a person takes over", async () => {
    const s = setup();
    const id = await portalCase(s);
    await s.office({ method: "POST", url: "/admin/agents/run" });
    const a = s.store.get(id)!;
    expect(a.status).toBe("submitted");
    expect(a.outbox ?? []).toEqual([]);
    expect(a.flow).toMatchObject({ failed: true, error: { message: expect.stringMatching(/correspondence agent may not change the status from submitted to info_requested/) } });
    expect(s.store.violations()).toEqual([]);
  });

  it("a person is not stopped, but the change is recorded and the watcher reports it", async () => {
    const s = setup();
    const id = await portalCase(s);
    expect((await s.office({ method: "POST", url: `/office/cases/${id}/open` })).statusCode).toBe(200);
    expect(s.store.get(id)!.status).toBe("in_review");
    expect(s.store.violations()).toMatchObject([{ from: "submitted", to: "in_review", by: "caseworker" }]);
    const ctx = (await s.office({ method: "GET", url: "/office/context" })).json();
    const f = ctx.findings.find((x: { kind: string }) => x.kind === "lifecycle");
    expect(f.title.en).toBe("Status change outside the ontology: submitted → in_review by caseworker");
    expect(f.severity).toBe("problem");
  });
});
