import { DEFAULT_CATEGORY, type AgentRun, type Bilingual } from "@digieurope/shared";
import { checksFor } from "./cases.js";
import type { ContextEdgeKind, ContextNode } from "./context.js";
import type { Store } from "./store.js";

/**
 * The run-time side of the ontology (group `cases` in docs/ontology/): cases and what hangs off them, linked to the
 * design-time graph (processes, rules, templates, fields, people). It is checked against the ontology and counted in
 * the schema view, but not drawn in the context graph: there would be thousands of items.
 */

type EdgeFn = (source: string, target: string, kind: ContextEdgeKind) => void;

const b = (de: string, en: string): Bilingual => ({ de, en });
const same = (x: string): Bilingual => ({ de: x, en: x });

export const AGENTS: AgentRun["agent"][] = ["intake", "verification", "rules", "allocation", "supervisor", "correspondence"];

export function addCaseLayer(store: Store, nodes: Map<string, ContextNode>, edge: EdgeFn, now: Date) {
  const add = (n: ContextNode) => {
    if (!nodes.has(n.id)) nodes.set(n.id, n);
  };
  const staffByName = new Map(store.staff().map((m) => [m.name, m.id]));
  for (const a of AGENTS) add({ id: `agent:${a}`, type: "agent", label: same(a), sub: b("Agent", "Agent") });

  for (const app of store.list()) {
    const cid = `case:${app.id}`;
    add({ id: cid, type: "case", label: same(app.reference), sub: same(app.status), state: app.status });
    add({ id: `applicant:${app.id}`, type: "applicant", label: same(`${app.student.firstName} ${app.student.lastName}`), sub: b("Antragsteller:in", "Applicant") });
    add({ id: `parents:${app.id}`, type: "parents", label: b("Eltern", "Parents"), sub: same(app.parents.status) });
    edge(cid, `applicant:${app.id}`, "filed_by");
    edge(cid, `parents:${app.id}`, "involves");
    if (app.flow) edge(cid, `process:${DEFAULT_CATEGORY}`, "follows");
    if (app.assignedTo) edge(cid, `person:${app.assignedTo.id}`, "assigned_to");
    if (app.assignedTeam) edge(cid, `team:${app.assignedTeam}`, "routed_to");
    for (const ref of Object.keys(app.info ?? {})) edge(cid, `field:info.${ref}`, "answers");

    // Documents, and every value read from them with the field it fills: where the data an agent uses comes from.
    for (const d of app.documents) {
      const did = `document:${d.id}`;
      add({ id: did, type: "document", label: same(d.filename), sub: same(d.kind), state: d.extraction.needsReview ? "review" : d.extraction.readable ? "read" : "unreadable" });
      edge(cid, did, "has_document");
      edge(did, `template:${d.kind}`, "instance_of");
      for (const key of Object.keys(d.extraction.fields)) {
        const rid = `reading:${d.id}:${key}`;
        add({ id: rid, type: "reading", label: same(key), sub: same(d.filename) });
        edge(did, rid, "has_value");
        edge(rid, `field:docs.${d.kind}.fields.${key}`, "of_field");
      }
    }

    // Rule results: frozen in the audit record once decided, otherwise as the rules see the case now.
    if (app.status !== "draft") {
      const results = app.decision?.audit
        ? app.decision.audit.rules.filter((r) => r.result !== "n/a").map((r) => r.id)
        : (() => {
            const report = checksFor(store, app, now);
            return [...report.findings.map((f) => f.ruleId), ...report.passed.map((p) => p.ruleId)];
          })();
      for (const ruleId of new Set(results)) {
        const rid = `result:${app.id}:${ruleId}`;
        add({ id: rid, type: "result", label: same(ruleId), sub: same(app.reference) });
        edge(cid, rid, "has_result");
        edge(rid, `rule:${ruleId}`, "from_rule");
      }
    }

    if (app.decision) {
      const did = `decision:${app.id}`;
      add({ id: did, type: "decision", label: same(app.decision.outcome), sub: same(app.reference) });
      edge(cid, did, "has_decision");
      const who = staffByName.get(app.decision.decidedBy);
      if (who) edge(did, `person:${who}`, "decided_by");
      for (const r of app.decision.audit?.rules ?? []) edge(did, `rule:${r.id}`, "rests_on");
    }

    for (const m of app.outbox ?? []) {
      const mid = `mail:${m.id}`;
      add({ id: mid, type: "mail", label: same(m.subject), sub: same(m.to) });
      edge(cid, mid, "received");
      edge(mid, m.nodeId.startsWith("agent:") ? m.nodeId : `step:${DEFAULT_CATEGORY}:${m.nodeId}`, "sent_by");
    }

    (app.agent?.runs ?? []).forEach((r, i) => {
      const rid = `agent_run:${app.id}:${i}`;
      add({ id: rid, type: "agent_run", label: same(r.summary), sub: same(r.agent) });
      edge(cid, rid, "has_run");
      edge(rid, `agent:${r.agent}`, "run_by");
    });
  }
}
