import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Bilingual } from "@digieurope/shared";

/**
 * Reads the ontology (docs/ontology/: core.md and the active packs), the source of truth of the context model, into
 * entity types, relations, lifecycles and agent contracts. The format is described in docs/ontology/README.md.
 * Errors name the file and line, so the person editing it can fix them.
 */

export type Card = "1" | "0..1" | "0..*" | "1..*";
export const GROUPS = ["organisation", "process", "rules", "documents", "systems", "federal", "cases"] as const;
/** Who can change the state of something: the "By" column of a transitions table. */
export const ACTORS = ["applicant", "parent", "caseworker", "agent", "process", "portal"] as const;
export type Actor = (typeof ACTORS)[number];
/** The "From" of a transition that creates the item. */
export const NEW = "(new)";
export type Group = (typeof GROUPS)[number];

export interface EntityType {
  type: string;
  label: Bilingual;
  group: Group;
  description: string;
  /** The file that declares it: `core`, or a pack. */
  layer?: string;
  /** `layer` is set on fields a pack adds to an entity of another file. */
  attributes: { name: string; type: string; description: string; layer?: string }[];
  /** The states the item can be in, if its lifecycle is declared. */
  states?: { id: string; label: Bilingual; description: string }[];
  /** The allowed changes of state and who may make them. `from` is null for creation. */
  transitions?: Transition[];
}

export interface Transition {
  from: string | null;
  to: string;
  by: Actor[];
  description: string;
}

export interface Relation {
  kind: string;
  label: Bilingual;
  from: string;
  to: string;
  /** How many "from" items one "to" item has, and how many "to" items one "from" item has. */
  fromCard: Card;
  toCard: Card;
  description: string;
  /** Follows from other relations; not drawn in the schema view. */
  shortcut?: boolean;
  /** Inferred, not stated in the data. */
  derived?: boolean;
  /** The file that declares it. */
  layer?: string;
}

/**
 * What one agent may do (the **Contracts** table of the Agent entity). A reference is an entity id (all of it) or
 * `entity.field`. Writes are enforced in the agents' code; reads limit what goes to a language model, and they are what
 * the model is told about the office (see agentContract.ts).
 */
export interface AgentContract {
  agent: string;
  reads: string[];
  writes: string[];
  model: boolean;
  handsOver: string;
  /** Who confirms what it produces, for an assistant that only proposes (for example "process designer"). Empty: it acts within its contract. */
  confirmedBy: string;
  /** autonomous: starts by itself and acts within its contract. assistant: a person asks it, and it only proposes or answers. Empty if not given. */
  kind: "autonomous" | "assistant" | "";
  /** The files the contract comes from: the core, and the packs that add to it. */
  layers: string[];
}

export interface Ontology {
  types: EntityType[];
  relations: Relation[];
  /** Missing when the file has no **Contracts** table. */
  contracts?: AgentContract[];
  /** The packs merged into the core, with the title of each (`# Pack: <title>`): what kind of work this installation does. */
  packs?: { name: string; title: string }[];
}

export class OntologyError extends Error {
  constructor(readonly problems: string[]) {
    super(`The ontology has ${problems.length} problem(s): ${problems.slice(0, 3).join("; ")}${problems.length > 3 ? " …" : ""}`);
  }
}

const CARDS: Card[] = ["1", "0..1", "0..*", "1..*"];
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const isTable = (line: string) => line.trim().startsWith("|");
const isSeparator = (line: string) => /^\|?\s*:?-{3,}/.test(line.trim());
const unticked = (x: string) => x.replace(/^`|`$/g, "").trim();

type Rows = { cells: string[]; at: string; layer: string }[];
/** One `##` section of a file, as written. */
export interface Raw {
  heading: string;
  at: string;
  layer: string;
  id?: string;
  extends?: string;
  group?: string;
  de?: string;
  description: string[];
  fields: Rows;
  relations: Rows;
  states: Rows;
  transitions: Rows;
  contracts: Rows;
}

/** One file of the ontology: the core, or a pack. `name` appears in error messages and as the layer of what it declares. */
export interface OntologyFile {
  name: string;
  text: string;
}

/** Reads the sections of one file. */
export function readSections(file: OntologyFile, single: boolean): Raw[] {
  const raws: Raw[] = [];
  let cur: Raw | null = null;
  let table: "fields" | "relations" | "states" | "transitions" | "contracts" | null = null;
  let headerSeen = false;
  const at = (n: number) => (single ? `line ${n}` : `${file.name} line ${n}`);
  file.text.split(/\r?\n/).forEach((line, i) => {
    const n = i + 1;
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h && !line.startsWith("###")) {
      cur = { heading: h[1]!, at: at(n), layer: file.name, description: [], fields: [], relations: [], states: [], transitions: [], contracts: [] };
      raws.push(cur);
      table = null;
      return;
    }
    if (!cur) return;
    const c: Raw = cur;
    const meta = /^-\s*(id|group|de|extends)\s*:\s*(.+?)\s*$/.exec(line);
    if (meta && !table && c.description.length === 0) {
      const v = unticked(meta[2]!);
      if (meta[1] === "id") c.id = v;
      else if (meta[1] === "extends") c.extends = v;
      else if (meta[1] === "group") c.group = v;
      else c.de = v;
      return;
    }
    const t = /^\*\*(Fields|Relations|States|Transitions|Contracts)\*\*/.exec(line.trim());
    if (t) { table = t[1]!.toLowerCase() as NonNullable<typeof table>; headerSeen = false; return; }
    if (table && isTable(line)) {
      if (isSeparator(line)) return;
      if (!headerSeen) { headerSeen = true; return; }
      c[table].push({ cells: cells(line), at: at(n), layer: file.name });
      return;
    }
    if (table && line.trim() === "") return;
    if (!table && (c.id || c.extends) && line.trim() && !line.startsWith("-")) c.description.push(line.trim());
  });
  return raws;
}

/** One file on its own (the error messages then name only the line). */
export function parseOntology(text: string): Ontology {
  return build(readSections({ name: "ontology", text }, true));
}

/**
 * The core and the packs, merged in order. A pack declares entities of its own and can extend those of the core
 * (or of an earlier pack) with a section that has `- extends: <id>` instead of an id: its fields, relations and
 * agent contract rows are added. It cannot change states or transitions.
 */
export function parseOntologyFiles(files: OntologyFile[]): Ontology {
  const o = build(files.flatMap((f) => readSections(f, false)));
  const packs = files.slice(1).filter((f) => f.name !== OFFICE_LAYER).map((f) => ({ name: f.name, title: /^#\s+Pack:\s*(.+?)\s*$/m.exec(f.text)?.[1] ?? f.name }));
  return packs.length ? { ...o, packs } : o;
}

function build(raws: Raw[]): Ontology {
  const problems: string[] = [];
  // Sections without an id or extends are prose (like "How this file is read"); everything else is an entity or an extension.
  const entities = raws.filter((r) => r.id !== undefined);
  for (const x of raws.filter((r) => r.extends !== undefined)) {
    const target = entities.find((r) => r.id === x.extends);
    if (x.id !== undefined) { problems.push(`${x.at}: "${x.heading}" has both an id and extends; use one`); continue; }
    if (!target) { problems.push(`${x.at}: "${x.heading}" extends "${x.extends}", which is not an entity declared before it`); continue; }
    if (x.states.length || x.transitions.length) problems.push(`${x.at}: "${x.heading}" cannot change the states or transitions of ${target.heading}`);
    for (const f of x.fields) {
      if (target.fields.some((g) => g.cells[0] === f.cells[0])) problems.push(`${f.at}: ${target.heading} already has the field "${f.cells[0]}"`);
      else target.fields.push(f);
    }
    target.relations.push(...x.relations);
    target.contracts.push(...x.contracts);
    // The prose of an extension adds to the description, so a pack or the office can say what is different there.
    target.description.push(...x.description);
  }

  const byName = new Map<string, Raw>();
  for (const r of entities) {
    if (!/^[a-z][a-z0-9_]*$/.test(r.id!)) problems.push(`${r.at}: "${r.heading}" has an invalid id "${r.id}" (lower case letters, digits and _)`);
    if (!r.group || !GROUPS.includes(r.group as Group)) problems.push(`${r.at}: "${r.heading}" needs a group, one of ${GROUPS.join(", ")}`);
    if (!r.de) problems.push(`${r.at}: "${r.heading}" needs a German name (- de: …)`);
    if (entities.filter((x) => x.id === r.id).length > 1) problems.push(`${r.at}: the id "${r.id}" is used twice`);
    byName.set(r.heading.toLowerCase(), r);
    byName.set(r.id!.toLowerCase(), r);
  }

  const types: EntityType[] = entities.map((r) => ({
    type: r.id!,
    label: { en: r.heading, de: r.de ?? r.heading },
    group: (GROUPS.includes(r.group as Group) ? r.group : "organisation") as Group,
    description: r.description.join(" "),
    layer: r.layer,
    attributes: r.fields.map((f) => {
      if (!f.cells[0]) problems.push(`${f.at}: a field needs a name`);
      return { name: f.cells[0] ?? "", type: (f.cells[1] ?? "").replace(/\s*\/\s*/g, " | "), description: f.cells[2] ?? "", ...(f.layer !== r.layer ? { layer: f.layer } : {}) };
    }),
    ...lifecycle(r, problems),
  }));

  const relations: Relation[] = [];
  for (const r of entities) {
    for (const row of r.relations) {
      const [rel, label, to, card, kind, description] = row.cells;
      const where = `${row.at} ("${r.heading}")`;
      const id = unticked(rel ?? "");
      if (!/^[a-z][a-z0-9_]*$/.test(id)) { problems.push(`${where}: relation "${rel}" needs an id like \`has_step\``); continue; }
      const target = byName.get(String(to ?? "").toLowerCase());
      if (!target) { problems.push(`${where}: "${to}" is not an entity in this file`); continue; }
      const m = /^\s*(\S+)\s*(?:→|->)\s*(\S+)\s*$/.exec(card ?? "");
      if (!m || !CARDS.includes(m[1] as Card) || !CARDS.includes(m[2] as Card)) { problems.push(`${where}: cardinality "${card}" must look like "0..1 → 0..*" (values ${CARDS.join(", ")})`); continue; }
      const k = (kind ?? "stated").toLowerCase();
      if (!["stated", "derived", "shortcut"].includes(k)) problems.push(`${where}: kind "${kind}" must be stated, derived or shortcut`);
      const [en, de] = String(label ?? id).split(/\s+\/\s+/);
      if (relations.some((x) => x.kind === id && x.from === r.id && x.to === target.id)) problems.push(`${where}: \`${id}\` to ${target.heading} is listed twice`);
      relations.push({
        kind: id, label: { en: en || id, de: de || en || id }, from: r.id!, to: target.id!, fromCard: m[1] as Card, toCard: m[2] as Card, description: description ?? "", layer: row.layer,
        ...(k === "shortcut" ? { shortcut: true } : {}), ...(k === "derived" ? { derived: true } : {}),
      });
    }
  }
  const contracts = agentContracts(entities, types, problems);
  if (!types.length) problems.push("no entities found (each needs a ## heading and a - id: line)");
  if (problems.length) throw new OntologyError(problems);
  return { types, relations, ...(contracts ? { contracts } : {}) };
}

/** States and transitions of one entity, checked against each other. */
function lifecycle(r: Raw, problems: string[]): Pick<EntityType, "states" | "transitions"> {
  if (!r.states.length && !r.transitions.length) return {};
  if (!r.states.length) {
    problems.push(`${r.at}: "${r.heading}" has transitions but no **States** table`);
    return {};
  }
  const states: NonNullable<EntityType["states"]> = [];
  for (const row of r.states) {
    const id = unticked(row.cells[0] ?? "");
    if (!/^[a-z][a-z0-9_]*$/.test(id)) { problems.push(`${row.at} ("${r.heading}"): state "${row.cells[0]}" needs an id like \`in_review\``); continue; }
    if (states.some((x) => x.id === id)) problems.push(`${row.at} ("${r.heading}"): state \`${id}\` is listed twice`);
    const [en, de] = String(row.cells[1] ?? id).split(/\s+\/\s+/);
    states.push({ id, label: { en: en || id, de: de || en || id }, description: row.cells[2] ?? "" });
  }
  const known = new Set(states.map((x) => x.id));
  const transitions: Transition[] = [];
  for (const row of r.transitions) {
    const where = `${row.at} ("${r.heading}")`;
    const from = unticked(row.cells[0] ?? "");
    const to = unticked(row.cells[1] ?? "");
    if (from !== NEW && !known.has(from)) { problems.push(`${where}: "${from}" is not a state of ${r.heading} (or ${NEW} for creation)`); continue; }
    if (!known.has(to)) { problems.push(`${where}: "${to}" is not a state of ${r.heading}`); continue; }
    if (from === to) { problems.push(`${where}: a transition must change the state`); continue; }
    const by = String(row.cells[2] ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    const unknown = by.filter((x) => !ACTORS.includes(x as Actor));
    if (!by.length || unknown.length) { problems.push(`${where}: "By" must list one or more of ${ACTORS.join(", ")}${unknown.length ? ` (not ${unknown.join(", ")})` : ""}`); continue; }
    const f = from === NEW ? null : from;
    if (transitions.some((x) => x.from === f && x.to === to)) problems.push(`${where}: ${from} → ${to} is listed twice; put all actors in one row`);
    transitions.push({ from: f, to, by: by as Actor[], description: row.cells[3] ?? "" });
  }
  return { states, transitions };
}

/**
 * The **Contracts** tables: one row per agent, every reference checked against the entities and their fields.
 * A pack may add to an agent's contract (more it reads or writes, a model); the same file may not list an agent twice.
 */
function agentContracts(entities: Raw[], types: EntityType[], problems: string[]): AgentContract[] | undefined {
  const owners = entities.filter((r) => r.contracts.length);
  if (!owners.length) return undefined;
  for (const r of owners) if (r.id !== "agent") problems.push(`${r.at}: only the Agent entity (id \`agent\`) has a **Contracts** table, not "${r.heading}"`);
  const refOk = (ref: string) => {
    const [entity, field, more] = ref.split(".");
    const t = types.find((x) => x.type === entity);
    if (!t || more !== undefined) return false;
    return field === undefined || t.attributes.some((a) => a.name === field);
  };
  const out: AgentContract[] = [];
  const seen = new Set<string>();
  for (const row of owners.flatMap((r) => r.contracts)) {
    const where = `${row.at} (Contracts)`;
    const [agent, reads, writes, model, handsOver, confirmedBy, kindCell] = row.cells.map((c) => c ?? "");
    const kind = String(kindCell ?? "").trim().toLowerCase();
    if (kind && kind !== "autonomous" && kind !== "assistant") problems.push(`${where}: Kind must be autonomous or assistant`);
    const id = unticked(agent ?? "");
    if (!/^[a-z][a-z0-9_]*$/.test(id)) { problems.push(`${where}: agent "${agent}" needs an id like \`reader\``); continue; }
    if (seen.has(`${row.layer}:${id}`)) problems.push(`${where}: \`${id}\` has two contracts; put everything in one row`);
    seen.add(`${row.layer}:${id}`);
    const list = (x: string | undefined, col: string) => {
      const refs = String(x ?? "").split(",").map((v) => unticked(v.trim())).filter((v) => v && v !== "—" && v !== "-");
      for (const ref of refs) if (!refOk(ref)) problems.push(`${where}: ${col} "${ref}" is not an entity or a field of one (like \`document\` or \`applicant.lastName\`)`);
      return refs;
    };
    const m = String(model ?? "").trim().toLowerCase();
    if (m !== "yes" && m !== "no") problems.push(`${where}: Model must be yes or no`);
    const next: AgentContract = { agent: id, reads: list(reads, "Reads"), writes: list(writes, "Writes"), model: m === "yes", handsOver: String(handsOver ?? "").trim(), confirmedBy: unticked(String(confirmedBy ?? "")).replace(/^[—-]$/, ""), kind: kind === "autonomous" || kind === "assistant" ? kind : "", layers: [row.layer] };
    const prev = out.find((c) => c.agent === id);
    if (!prev) out.push(next);
    else {
      // A pack adds to the contract of an earlier layer.
      prev.reads = [...new Set([...prev.reads, ...next.reads])];
      prev.writes = [...new Set([...prev.writes, ...next.writes])];
      prev.model ||= next.model;
      prev.handsOver = [prev.handsOver, next.handsOver].filter(Boolean).join(" ");
      prev.confirmedBy ||= next.confirmedBy;
      prev.kind ||= next.kind;
      prev.layers = [...new Set([...prev.layers, row.layer])];
    }
  }
  // The kind has to fit the rest of the row.
  for (const c of out) {
    if (c.kind === "autonomous" && c.confirmedBy) problems.push(`Contracts: \`${c.agent}\` is autonomous, so nobody confirms its work; clear "Confirmed by" or make it an assistant`);
    if (c.kind === "assistant" && c.writes.length && !c.confirmedBy) problems.push(`Contracts: the assistant \`${c.agent}\` writes ${c.writes.join(", ")}, so "Confirmed by" must name who decides`);
  }
  return out;
}

// ---- Loading, with the last valid version kept when an edit breaks a file -------------------------------

/** The folder with `core.md` and `packs/`. */
export const ONTOLOGY_DIR = process.env.ONTOLOGY_DIR ?? fileURLToPath(new URL("../../../docs/ontology/", import.meta.url));
/** The packs this installation uses, in order. Each is `packs/<name>.md`. */
export const ontologyPacks = (): string[] => (process.env.ONTOLOGY_PACKS ?? "bafoeg-abroad").split(",").map((x) => x.trim()).filter(Boolean);
/** The layer an organisation's administrators change through the editor (ontologyEdit.ts). Read last, if it exists. */
export const OFFICE_LAYER = "office";
/** The files read, core first and the office's own last. The office file is optional. */
export const ontologyFiles = (dir = ONTOLOGY_DIR): { name: string; path: string; optional?: boolean }[] => [
  { name: "core", path: join(dir, "core.md") },
  ...ontologyPacks().map((p) => ({ name: p, path: join(dir, "packs", `${p}.md`) })),
  { name: OFFICE_LAYER, path: join(dir, `${OFFICE_LAYER}.md`), optional: true },
];
/** The files of a folder with their text; a missing optional file is left out. `replace` swaps in a text by layer name. */
export function ontologyTexts(dir = ONTOLOGY_DIR, replace: Record<string, string> = {}): OntologyFile[] {
  return ontologyFiles(dir)
    .filter((f) => !f.optional || f.name in replace || existsSync(f.path))
    .map((f) => ({ name: f.name, text: replace[f.name] ?? readFileSync(f.path, "utf8") }));
}
/** For messages: where the ontology lives, relative to the repository. */
export const ONTOLOGY_LABEL = "docs/ontology/";

let current: Ontology = { types: [], relations: [] };
let error: string[] | null = null;
let loadedAt: string | null = null;
let stamp = "";

/** Reads the files again. Returns whether something changed (a new valid version, or a new error). */
/** Reads and merges the core and the active packs of a folder. Throws OntologyError. */
export function readOntologyDir(dir = ONTOLOGY_DIR): Ontology {
  return parseOntologyFiles(ontologyTexts(dir));
}

export function reloadOntology(dir = ONTOLOGY_DIR): boolean {
  try {
    const parsed = readOntologyDir(dir);
    const changed = JSON.stringify(parsed) !== JSON.stringify(current) || error !== null;
    current = parsed;
    error = null;
    loadedAt = new Date().toISOString();
    return changed;
  } catch (e) {
    const next = e instanceof OntologyError ? e.problems : [e instanceof Error ? e.message : String(e)];
    const changed = JSON.stringify(next) !== JSON.stringify(error);
    error = next;
    return changed;
  }
}

/** The current ontology. Reads the files again when one changed on disk, so edits show up without a restart. */
export function ontology(): { ontology: Ontology; error: string[] | null; loadedAt: string | null; file: string; files: string[]; changed: boolean } {
  let changed = false;
  const files = ontologyFiles();
  const now = files.map((f) => {
    try {
      return `${f.name}:${statSync(f.path).mtimeMs}`;
    } catch {
      return `${f.name}:missing`;
    }
  }).join("|");
  if (now !== stamp) {
    const first = stamp === "";
    stamp = now;
    changed = reloadOntology() && !first;
  }
  return { ontology: current, error, loadedAt, file: ONTOLOGY_LABEL, files: files.filter((f) => !f.optional || existsSync(f.path)).map((f) => f.name), changed };
}
