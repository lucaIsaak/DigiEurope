import { createHash } from "node:crypto";
import { estimate, type AgentRun, type AgentStage, type AgentState, type Application, type CheckReport } from "@digieurope/shared";
import { checksFor } from "./cases.js";
import { transitionAllowed } from "./lifecycle.js";
import { chatJson, llmAvailable } from "./llm.js";
import { changedRefs, maySend, mayWrite, ontologyExtract, type CaseAgentName } from "./agentContract.js";
import type { Store } from "./store.js";

/**
 * The agents work inside the office's process. The process is the plan and decides what happens next; each of its
 * steps is done by an agent, a person, a system or the process itself (`performerOf` in the shared package):
 *
 *   read documents        → reader agent
 *   check inputs / rules  → rules agent
 *   draft, ask, notify    → correspondence agent
 *   caseworker decides    → a person, after the supervisor prepared the case (this file)
 *
 * The engine hands every agent step to `agentStep` (below): a change outside the agent's contract in docs/ontology/
 * is undone and the process stops there for a person. Before a person decides, `prepareForDecision` runs the
 * verification, allocation and supervisor agents: names compared, an amount proposed, a briefing and the stage.
 * The agents never approve or reject: an employee does, in one click when the stage is `ready_for_approval`.
 *
 * The scheduler's `tick()` adds nothing of its own: it starts the process for open cases that have none yet, and
 * prepares again a case waiting for a person when something it rests on changed.
 */

export interface AgentRunnerCtx {
  store: Store;
  now: () => Date;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  /** Starts the office's live process for a case; null when there is none. */
  startProcess?: (app: Application) => Promise<Application | null>;
  /** Whether the process waits at a step where a person decides. */
  waitsForDecision?: (app: Application) => boolean;
}

const OPEN: Application["status"][] = ["submitted", "in_review", "info_requested"];
const MAX_RUNS = 40;

/** What the agents look at. If none of it changed since the last run, there is nothing to do. */
export function fingerprint(app: Application): string {
  const basis = {
    student: app.student,
    stay: app.stay,
    parents: { s: app.parents.status, m: app.parents.married, n: app.parents.siblingsInEducation },
    info: app.info ?? {},
    docs: app.documents.map((d) => [d.id, d.kind, d.extraction.readable, d.extraction.needsReview ?? false, JSON.stringify(d.extraction.fields)]),
    failed: app.flow?.failed ?? false,
  };
  return createHash("sha1").update(JSON.stringify(basis)).digest("hex").slice(0, 16);
}

const tokens = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/** Same person by spelling alone: same words in any order, or one name is the other plus middle names. */
export function sameName(a: string, b: string): boolean {
  const x = new Set(tokens(a));
  const y = new Set(tokens(b));
  if (x.size === 0 || y.size === 0) return false;
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  return [...small].every((t) => big.has(t));
}

export interface CaseOutcome {
  app: Application;
  stage: AgentStage;
}

const blankState = (fp: string, at: string): AgentState => ({ fingerprint: fp, stage: "needs_employee", lastRunAt: at, runs: [] });

/** Adds one agent's run to the case. */
export function recordRun(app: Application, run: AgentRun, patch: Partial<AgentState> = {}): Application {
  const prev = app.agent ?? blankState("", run.at);
  return { ...app, agent: { ...prev, ...patch, lastRunAt: run.at, runs: [...prev.runs, run].slice(-MAX_RUNS) } };
}

/**
 * After an agent did a process step: keeps the change if its contract allows every part of it, and records the run.
 * Otherwise the step is not kept (the engine undoes it and stops for a person) and the breach is recorded.
 */
export function agentStep(store: Store, agent: CaseAgentName, nodeId: string, before: Application, after: Application, summary: string, now: Date): { app: Application } | { refused: string } {
  const at = now.toISOString();
  const check = mayWrite(agent, changedRefs(before, after));
  if (!check.ok) {
    for (const ref of check.refused) store.noteViolation({ kind: "contract", entity: "agent", itemId: before.id, label: before.reference, from: agent, to: ref, by: "agent", at, reason: check.reason! });
    return { refused: `The ${agent} agent may not change ${check.refused.join(", ")} (its contract in docs/ontology/): the step was not carried out. A person takes over.` };
  }
  // A status change is the agent's only if the Case lifecycle gives it to `agent`.
  if (after.status !== before.status) {
    const t = transitionAllowed("case", before.status, after.status, "agent");
    if (!t.ok) return { refused: `The ${agent} agent may not change the status from ${before.status} to ${after.status} (${t.reason}): the step was not carried out. A person takes over.` };
  }
  const llm = agent === "reader" && after.documents.some((d, i) => d.extraction.engine === "ai" && before.documents[i]?.extraction.engine !== "ai");
  // Asking the applicant means the case now waits for them.
  const patch: Partial<AgentState> = agent === "correspondence" && after.status === "info_requested" && before.status !== "info_requested" ? { stage: "waiting_student", escalation: undefined } : {};
  return { app: recordRun(after, { at, agent, summary, llm, nodeId }, patch) };
}

/**
 * Before a person decides: verification compares names, allocation proposes an amount, the supervisor sets the stage
 * and writes a briefing when a person is needed. Changes nothing but the agents' own state on the case.
 */
export async function prepareForDecision(ctx: AgentRunnerCtx, app: Application): Promise<Application> {
  const { store } = ctx;
  const now = ctx.now();
  const at = now.toISOString();
  const runs: AgentRun[] = [];
  const note = (agent: AgentRun["agent"], summary: string, llm = false) => runs.push({ at, agent, summary, llm });
  const reasons: string[] = [];
  const breach = (agent: CaseAgentName, refs: string[], reason: string) => {
    for (const ref of refs) store.noteViolation({ kind: "contract", entity: "agent", itemId: app.id, label: app.reference, from: agent, to: ref, by: "agent", at, reason });
  };

  /** A model call, if the contract allows it, with what the items sent mean according to the ontology. */
  const ask = async (agent: CaseAgentName, sends: string[], task: string, user: Parameters<typeof chatJson>[1], maxTokens?: number): Promise<unknown | null> => {
    const check = maySend(agent, sends);
    if (!check.ok) {
      note(agent, `No language model used: ${check.reason}`);
      breach(agent, check.refused, check.reason!);
      return null;
    }
    return chatJson(`${ontologyExtract(agent, sends)}\n\nYOUR TASK:\n${task}`, user, ctx.fetchImpl, maxTokens);
  };

  // Verification: does the name on each document belong to the applicant? Spelling first, the model only for real differences.
  const applicant = `${app.student.firstName} ${app.student.lastName}`;
  const differing = app.documents.filter((d) => d.extraction.readable && d.extraction.fields.name && !sameName(d.extraction.fields.name, applicant));
  let verifiedByModel = false;
  if (differing.length && llmAvailable()) {
    const pairs = differing.map((d, i) => ({ i, document: d.extraction.fields.name, applicant }));
    const answer = (await ask(
      "verification",
      ["applicant.firstName", "applicant.lastName", "reading.value"],
      'You compare person names from administrative documents. For each pair say whether they plausibly name the same person (spelling variants, transliteration, a nickname, a missing middle name). Different people or doubt: false. Reply with JSON only: {"results":[{"i":number,"same":boolean,"confidence":number 0..1}]}',
      JSON.stringify(pairs),
    )) as { results?: { i?: number; same?: boolean; confidence?: number }[] } | null;
    verifiedByModel = Boolean(answer);
    differing.forEach((d, i) => {
      const r = answer?.results?.find((x) => x.i === i);
      if (!(r?.same === true && Number(r.confidence) >= 0.8)) reasons.push(`The name on ${d.filename} ("${d.extraction.fields.name}") may not match the applicant "${applicant}".`);
    });
  } else {
    for (const d of differing) reasons.push(`The name on ${d.filename} ("${d.extraction.fields.name}") may not match the applicant "${applicant}".`);
  }
  note("verification", differing.length ? `${differing.length} name(s) differ from the applicant; ${reasons.length} could not be cleared` : "Names on all documents match the applicant", verifiedByModel);
  for (const d of app.documents.filter((x) => !x.extraction.readable)) reasons.push(`${d.filename} could not be read.`);
  for (const d of app.documents.filter((x) => x.extraction.needsReview)) reasons.push(`Fields of ${d.filename} were read with low confidence and need a person's check.`);

  // What the rules say, for the briefing: the process may lead to a decision with points still open.
  const report: CheckReport = checksFor(store, app, now);
  const blockers = report.findings.filter((f) => f.severity === "blocker");
  for (const b of blockers) reasons.push(`Open point: ${b.title.en}.`);

  // Allocation: the amount follows the country, the parents' income and the stay. A proposal, never a decision.
  const est = estimate(app, now);
  const mayPropose = mayWrite("allocation", ["case.proposal"]);
  const proposal = mayPropose.ok ? { monthly: est.monthly, low: est.low, high: est.high, months: est.months, oneOff: est.oneOff, provisional: est.provisional } : undefined;
  if (!mayPropose.ok) {
    reasons.push(`The allocation agent may not propose an amount: ${mayPropose.reason}`);
    breach("allocation", mayPropose.refused, mayPropose.reason!);
  }
  if (proposal) note("allocation", `Proposed ${est.monthly} EUR a month for ${est.months} month(s) (${est.low}–${est.high})${est.provisional ? ", provisional: parents' income unknown" : ""}`);

  // Supervisor: ready for one click, or a person has to look first. The stage is its to set.
  const mayStage = mayWrite("supervisor", ["case.agentStage"]);
  if (!mayStage.ok) {
    reasons.push(`The supervisor may not set the stage: ${mayStage.reason}`);
    breach("supervisor", mayStage.refused, mayStage.reason!);
  }
  const stage: AgentStage = reasons.length ? "needs_employee" : "ready_for_approval";
  let escalation: AgentState["escalation"];
  if (stage === "needs_employee") {
    const facts = { reference: app.reference, country: app.stay.country, blockers: blockers.map((b) => b.title.en), reasons, proposal };
    const answer = llmAvailable()
      ? ((await ask(
          "supervisor",
          ["case.reference", "case.stay", "case.proposal", "rule", "result", "applicant.firstName", "applicant.lastName", "document.filename", "reading.value"],
          'You brief a caseworker in at most 50 words: what is wrong with this application and what to check first. Use only the facts given. Reply with JSON only: {"summary": string}',
          JSON.stringify(facts),
          300,
        )) as { summary?: string } | null)
      : null;
    const summary = typeof answer?.summary === "string" && answer.summary.trim() ? answer.summary.trim() : reasons.join(" ");
    escalation = { reasons, summary, llm: Boolean(answer?.summary) };
    note("supervisor", `Needs an employee: ${reasons.length} point(s)`, escalation.llm);
  } else {
    note("supervisor", `Complete. Ready for one-click approval of ${proposal!.monthly} EUR a month`);
  }

  const agent: AgentState = { fingerprint: fingerprint(app), stage, lastRunAt: at, runs: [...(app.agent?.runs ?? []), ...runs].slice(-MAX_RUNS), proposal, escalation };
  return { ...app, agent, history: [...app.history, { at, kind: "note", text: `Agents: ${stage.replace(/_/g, " ")}` }], updatedAt: at };
}

/** Runs the preparation outside a process run (by the scheduler). Null when a person acted in the meantime. */
async function prepareAgain(ctx: AgentRunnerCtx, app: Application): Promise<Application | null> {
  const startFp = fingerprint(app);
  const work = await prepareForDecision(ctx, app);
  const fresh = ctx.store.get(app.id);
  if (!fresh || fresh.decision || fingerprint(fresh) !== startFp) return null;
  return ctx.store.put(work);
}

export interface TickResult {
  ranAt: string;
  considered: number;
  processed: number;
  unchanged: number;
  stale: number;
  errors: number;
  stages: Record<AgentStage, number>;
  busy?: boolean;
}

/** The agents' scheduler body. One tick at a time: a slow tick makes the next one skip rather than overlap. */
export function createAgentRunner(ctx: AgentRunnerCtx) {
  let busy = false;
  return {
    get busy() {
      return busy;
    },
    async tick(): Promise<TickResult> {
      const empty: TickResult = { ranAt: ctx.now().toISOString(), considered: 0, processed: 0, unchanged: 0, stale: 0, errors: 0, stages: { waiting_student: 0, ready_for_approval: 0, needs_employee: 0 } };
      if (busy) return { ...empty, busy: true };
      busy = true;
      try {
        const result = empty;
        for (const a of ctx.store.list().filter((x) => OPEN.includes(x.status) && !x.decision)) {
          result.considered += 1;
          try {
            // A case that came in before the process existed (or was imported): the process takes it from the start.
            // Not one that "Receive application" already handled and is holding for the applicant: that would ask them again.
            if (!a.flow && !a.runs?.length && ctx.startProcess) {
              const out = await ctx.startProcess(a);
              if (out) {
                result.processed += 1;
                if (out.agent) result.stages[out.agent.stage] += 1;
                continue;
              }
            }
            const atDecision = ctx.waitsForDecision ? ctx.waitsForDecision(a) : !a.flow;
            if (!atDecision || a.agent?.fingerprint === fingerprint(a)) {
              result.unchanged += 1;
              if (a.agent) result.stages[a.agent.stage] += 1;
              continue;
            }
            const out = await prepareAgain(ctx, a);
            if (out) {
              result.processed += 1;
              result.stages[out.agent!.stage] += 1;
            } else result.stale += 1;
          } catch {
            result.errors += 1;
          }
        }
        return result;
      } finally {
        busy = false;
      }
    },
  };
}

/** The employee's view: cases the agents hand over, grouped by what is needed. */
export function agentQueue(store: Store) {
  const row = (a: Application) => ({
    id: a.id,
    reference: a.reference,
    student: `${a.student.firstName} ${a.student.lastName}`,
    country: a.stay.country,
    stage: a.agent!.stage,
    lastRunAt: a.agent!.lastRunAt,
    proposal: a.agent!.proposal ?? null,
    escalation: a.agent!.escalation ?? null,
    lastSteps: a.agent!.runs.slice(-6),
  });
  const cases = store.list().filter((a) => a.agent && OPEN.includes(a.status) && !a.decision);
  return {
    llm: llmAvailable(),
    counts: {
      needs_employee: cases.filter((a) => a.agent!.stage === "needs_employee").length,
      ready_for_approval: cases.filter((a) => a.agent!.stage === "ready_for_approval").length,
      waiting_student: cases.filter((a) => a.agent!.stage === "waiting_student").length,
    },
    cases: cases.map(row).sort((x, y) => (x.stage === "needs_employee" ? 0 : x.stage === "ready_for_approval" ? 1 : 2) - (y.stage === "needs_employee" ? 0 : y.stage === "ready_for_approval" ? 1 : 2) || y.lastRunAt.localeCompare(x.lastRunAt)),
  };
}
