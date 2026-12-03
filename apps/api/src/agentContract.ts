import type { AgentRun, Application } from "@digieurope/shared";
import { ontology, type AgentContract, type Ontology } from "./ontologyDoc.js";

/**
 * The agents' contracts (the **Contracts** table of the Agent entity in docs/ontology/), and the short part of the
 * ontology each model call is given.
 *
 * - Writes are enforced: after each step the agents compare the case before and after, name every changed item as an
 *   ontology reference (`document.kind`, `mail`, `case.status`, …) and keep the change only if the contract lists it.
 * - Reads limit what goes to a language model: a call names the items it sends, and the call is not made unless the
 *   contract lets the agent read all of them and use a model at all.
 * - The same references choose what the model is told about the office: the entities and fields it is sent, in the
 *   words of docs/ontology/, and nothing else.
 *
 * An agent without a contract may change nothing and call no model.
 */

/** The agents that work on cases: they carry out the process's steps, or prepare a decision (agents.ts). */
export const CASE_AGENTS: AgentRun["agent"][] = ["reader", "verification", "rules", "allocation", "supervisor", "correspondence"];
/**
 * Two kinds of agent (the `Kind` column of the ontology's **Contracts** table):
 * - autonomous: starts by itself (on a schedule, or when something arrives) and what it does takes effect, within its contract;
 * - assistant: starts when a person asks, and only proposes or answers; a person confirms anything it would change.
 */
export type AgentKind = "autonomous" | "assistant";
/** The autonomous agent outside cases: the watcher checks everything. */
export const OTHER_AUTONOMOUS = ["watcher"] as const;
export const ASSISTANTS = ["process_writer", "builder_assistant", "step_documenter", "student_assistant", "ontology_editor"] as const;
export type AssistantName = (typeof ASSISTANTS)[number];
export type CaseAgentName = AgentRun["agent"];
export type AgentName = CaseAgentName | (typeof OTHER_AUTONOMOUS)[number] | AssistantName;
/** Every agent in the code. Each needs a row in the ontology's **Contracts** table, with the same kind. */
export const ALL_AGENTS: AgentName[] = [...CASE_AGENTS, ...OTHER_AUTONOMOUS, ...ASSISTANTS];
export const isCaseAgent = (a: string) => (CASE_AGENTS as string[]).includes(a);
export const kindOf = (a: string): AgentKind => ((ASSISTANTS as readonly string[]).includes(a) ? "assistant" : "autonomous");

export function contractOf(agent: AgentName, o: Ontology = ontology().ontology): AgentContract | undefined {
  return o.contracts?.find((c) => c.agent === agent);
}

/** Whether a list of references covers one: `document` covers `document.kind`. */
export const covers = (list: string[], ref: string) => list.includes(ref) || list.includes(ref.split(".")[0]!);

export interface ContractCheck {
  ok: boolean;
  /** References the contract does not cover. */
  refused: string[];
  reason?: string;
}

const verdict = (agent: AgentName, refused: string[], what: string, c: AgentContract | undefined): ContractCheck =>
  refused.length
    ? { ok: false, refused, reason: c ? `The ontology does not let the ${agent} agent ${what} ${refused.join(", ")}.` : `The ontology has no contract for the ${agent} agent.` }
    : { ok: true, refused: [] };

export function mayWrite(agent: AgentName, refs: string[], o: Ontology = ontology().ontology): ContractCheck {
  const c = contractOf(agent, o);
  return verdict(agent, refs.filter((r) => !c || !covers(c.writes, r)), "write", c);
}

/** Whether the agent may send these items to a language model. */
export function maySend(agent: AgentName, refs: string[], o: Ontology = ontology().ontology): ContractCheck {
  const c = contractOf(agent, o);
  if (c && !c.model) return { ok: false, refused: ["language model"], reason: `The ontology does not let the ${agent} agent use a language model.` };
  return verdict(agent, refs.filter((r) => !c || !covers(c.reads, r)), "send a model", c);
}

// ---- What changed, in the ontology's words ---------------------------------------------------------------

const APPLICANT_FIELDS = ["firstName", "lastName", "birthDate", "email", "university", "course"];
/** Bookkeeping that is not part of the model: the log, the timestamp, the agents' own state (checked separately) and the request text that goes with a request. */
const BOOKKEEPING = new Set(["history", "updatedAt", "agent", "officeMessage"]);
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Every item that differs between two versions of a case, as ontology references. */
export function changedRefs(before: Application, after: Application): string[] {
  const out = new Set<string>();
  const keys = new Set([...Object.keys(before), ...Object.keys(after)] as (keyof Application)[]);
  for (const k of keys) {
    if (BOOKKEEPING.has(k) || eq(before[k], after[k])) continue;
    if (k === "status") out.add("case.status");
    else if (k === "outbox") out.add("mail");
    else if (k === "decision") out.add("decision");
    else if (k === "parents") out.add("parents");
    else if (k === "stay") out.add("case.stay");
    else if (k === "student") {
      for (const f of new Set([...Object.keys(before.student), ...Object.keys(after.student)])) {
        if (!eq((before.student as unknown as Record<string, unknown>)[f], (after.student as unknown as Record<string, unknown>)[f])) out.add(APPLICANT_FIELDS.includes(f) ? `applicant.${f}` : "applicant");
      }
    } else if (k === "documents") {
      const old = new Map(before.documents.map((d) => [d.id, d]));
      if (before.documents.length !== after.documents.length || after.documents.some((d) => !old.has(d.id))) out.add("document");
      for (const d of after.documents) {
        const o = old.get(d.id);
        if (!o) continue;
        if (o.kind !== d.kind) out.add("document.kind");
        if (o.filename !== d.filename) out.add("document.filename");
        if (o.extraction.readable !== d.extraction.readable) out.add("document.readable");
        if (Boolean(o.extraction.needsReview) !== Boolean(d.extraction.needsReview)) out.add("document.needsReview");
        if (o.extraction.engine !== d.extraction.engine) out.add("document.engine");
        const { readable: _r, needsReview: _n, engine: _e, ...restOld } = o.extraction;
        const { readable: _r2, needsReview: _n2, engine: _e2, ...restNew } = d.extraction;
        if (!eq(restOld, restNew)) out.add("reading");
      }
    } else out.add(`case.${k}`);
  }
  return [...out].sort();
}

// ---- The part of the ontology a model call is given ------------------------------------------------------

const firstSentence = (s: string) => (/^(.+?[.!?])(\s|$)/.exec(s)?.[1] ?? s).trim();

/**
 * The entities and fields named by `refs`, with the relations among them, in the ontology's own words, and the
 * agent's role. Short on purpose: the model learns what the facts it is given mean, not the whole office.
 */
export function ontologyExtract(agent: AgentName, refs: string[], o: Ontology = ontology().ontology): string {
  const wanted = new Map<string, Set<string> | "all">();
  for (const r of refs) {
    const [entity, field] = r.split(".") as [string, string | undefined];
    const cur = wanted.get(entity);
    if (cur === "all") continue;
    if (!field) wanted.set(entity, "all");
    else wanted.set(entity, new Set([...(cur ?? []), field]));
  }
  const types = o.types.filter((t) => wanted.has(t.type));
  const lines: string[] = [];
  for (const t of types) {
    const w = wanted.get(t.type)!;
    lines.push(`${t.label.en} (${t.label.de}): ${firstSentence(t.description)}`);
    for (const a of t.attributes.filter((x) => w === "all" || w.has(x.name))) {
      if (a.type === "state" && t.states) lines.push(`  - ${a.name}: one of ${t.states.map((s) => `${s.id} (${s.description})`).join("; ")}`);
      else lines.push(`  - ${a.name}${a.type ? ` [${a.type}]` : ""}: ${a.description}`);
    }
  }
  const ids = new Set(types.map((t) => t.type));
  const label = (id: string) => o.types.find((t) => t.type === id)?.label.en ?? id;
  const rels = o.relations.filter((r) => !r.shortcut && r.from !== r.to && ids.has(r.from) && ids.has(r.to));
  if (rels.length) {
    lines.push("Relations:");
    for (const r of rels) lines.push(`  - ${label(r.from)} ${r.label.en} ${label(r.to)}: ${r.description}`);
  }
  const c = contractOf(agent, o);
  const where = `an organisation that digitalises its processes${o.packs?.length ? ` (here: ${o.packs.map((p) => p.title).join(", ")})` : ""}`;
  const role = [
    isCaseAgent(agent) ? `You work as the ${agent} agent of ${where}.` : `You work as the ${agent.replace(/_/g, " ")} of ${where}.`,
    isCaseAgent(agent)
      ? "You prepare cases; a person decides."
      : kindOf(agent) === "autonomous"
        ? "You act on your own, only within your contract."
        : c?.confirmedBy
          ? `You propose; ${c.confirmedBy} decides.`
          : "You only answer; you change nothing.",
    "Use only the facts given, never guess, and say so when you are unsure.",
    c?.handsOver ? `A person takes over when: ${c.handsOver.replace(/[^.!?]$/, "$&.")}` : "",
  ].filter(Boolean);
  return `${role.join(" ")}\n\nWHAT THE FACTS MEAN (from the office's ontology):\n${lines.join("\n")}`;
}

/** The contracts the agents in the code have and miss, and whose kind differs from the code's, for the watcher. */
export function contractCoverage(agents: AgentName[], o: Ontology = ontology().ontology): { missing: AgentName[]; unknown: string[]; hasTable: boolean; wrongKind: { agent: AgentName; file: string; code: AgentKind }[] } {
  const listed = (o.contracts ?? []).map((c) => c.agent);
  const wrongKind = agents.flatMap((a) => {
    const c = o.contracts?.find((x) => x.agent === a);
    return c && c.kind !== kindOf(a) ? [{ agent: a, file: c.kind || "none", code: kindOf(a) }] : [];
  });
  return { hasTable: Boolean(o.contracts), missing: agents.filter((a) => !listed.includes(a)), unknown: listed.filter((a) => !(agents as string[]).includes(a)), wrongKind };
}
