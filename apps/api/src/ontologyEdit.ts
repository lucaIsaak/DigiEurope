import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Bilingual } from "@digieurope/shared";
import { maySend, mayWrite, ontologyExtract } from "./agentContract.js";
import { LLM_KEYS, chatJson } from "./llm.js";
import { GROUPS, OFFICE_LAYER, ONTOLOGY_DIR, OntologyError, ontologyTexts, parseOntologyFiles, readSections, type Card, type Ontology } from "./ontologyDoc.js";

/**
 * Editing the ontology from the editor (Context › Ontology): an administrator picks an element, says in their own words
 * what is wrong, a language model proposes changes, and the administrator accepts, rejects or refines them.
 *
 * - Changes are structured (`OntologyChange`), never free text, and are applied to the office's own file,
 *   docs/ontology/office.md, which is read after the core and the packs.
 * - The office adds: entities, fields, relations, notes. It changes and removes only what it added itself. A change to
 *   something of the core or a pack becomes a request to the product team: recorded, not applied.
 * - Every proposal is checked by the same parser as the files before it is shown. An invalid one is never offered.
 * - Statuses, transitions and agent contracts are not edited here (they need a second person; a later round).
 */

export type OntologyChange =
  | { op: "add_entity"; id: string; name: string; de: string; group: string; description: string }
  | { op: "add_field"; entity: string; name: string; type: string; description: string }
  | { op: "update_field"; entity: string; name: string; type?: string; description?: string }
  | { op: "remove_field"; entity: string; name: string }
  | { op: "add_relation"; from: string; kind: string; to: string; labelEn: string; labelDe: string; fromCard: Card; toCard: Card; description: string }
  | { op: "remove_relation"; from: string; kind: string; to: string }
  | { op: "update_description"; entity: string; description: string }
  | { op: "add_note"; entity: string; text: string }
  | { op: "remove_entity"; entity: string };

/** A change the office cannot make itself, because the item belongs to the core or a pack. */
export interface ChangeRequest {
  change: OntologyChange;
  layer: string;
  reason: Bilingual;
}

export interface Preview {
  /** The changes in words. */
  changes: Bilingual[];
  requests: (ChangeRequest & { text: Bilingual })[];
  /** Why the proposal cannot be applied. Empty when it can. */
  problems: string[];
  impact: Bilingual[];
  file: string;
}

export interface ProposalTurn {
  at: string;
  role: "admin" | "ai";
  by: string;
  text: string;
  changes?: OntologyChange[];
  preview?: Preview;
}

export interface OntologyProposal {
  id: string;
  /** The element the administrator picked, if any. */
  entity: string | null;
  status: "open" | "accepted" | "rejected";
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  turns: ProposalTurn[];
  decidedBy?: string;
  decidedAt?: string;
  /** What was written to the office file, and what went to the product team. */
  applied?: { changes: OntologyChange[]; requests: ChangeRequest[]; file: string };
}

const b = (de: string, en: string): Bilingual => ({ de, en });
const CARDS: Card[] = ["1", "0..1", "0..*", "1..*"];
export const OFFICE_FILE = `docs/ontology/${OFFICE_LAYER}.md`;

// ---- The office file as sections, and back ------------------------------------------------------------------

type Table = "fields" | "relations" | "states" | "transitions" | "contracts";
export interface Section {
  heading: string;
  id?: string;
  extends?: string;
  group?: string;
  de?: string;
  description: string;
  tables: Record<Table, string[][]>;
}

const TABLES: { key: Table; title: string; head: string[] }[] = [
  { key: "fields", title: "Fields", head: ["Field", "Type", "Description"] },
  { key: "relations", title: "Relations", head: ["Relation", "Label (en / de)", "To", "Cardinality", "Kind", "Description"] },
  { key: "states", title: "States", head: ["State", "Label (en / de)", "Description"] },
  { key: "transitions", title: "Transitions", head: ["From", "To", "By", "Description"] },
  { key: "contracts", title: "Contracts", head: ["Agent", "Reads", "Writes", "Model", "Hands over when"] },
];

export function parseOffice(text: string): Section[] {
  return readSections({ name: OFFICE_LAYER, text }, false)
    .filter((r) => r.id !== undefined || r.extends !== undefined)
    .map((r) => ({
      heading: r.heading,
      ...(r.id !== undefined ? { id: r.id } : {}),
      ...(r.extends !== undefined ? { extends: r.extends } : {}),
      ...(r.group ? { group: r.group } : {}),
      ...(r.de ? { de: r.de } : {}),
      description: r.description.join(" "),
      tables: Object.fromEntries(TABLES.map((t) => [t.key, r[t.key].map((x) => x.cells)])) as Record<Table, string[][]>,
    }));
}

const cell = (x: string) => x.replace(/\|/g, "/").replace(/\s*\n\s*/g, " ").trim();

export function renderOffice(sections: Section[]): string {
  const out = [
    "# Ontology: office",
    "",
    "What this organisation adds to the core and its packs. Written by the ontology editor (Context › Ontology): an",
    "administrator describes what is wrong, accepts a proposal, and the change is recorded with who asked and who accepted",
    "it. Hand edits are fine; keep the format described in README.md.",
    "",
    "---",
  ];
  for (const s of sections) {
    out.push("", `## ${cell(s.heading)}`);
    if (s.id !== undefined) out.push(`- id: \`${s.id}\``, `- group: ${s.group ?? ""}`, `- de: ${cell(s.de ?? s.heading)}`);
    else out.push(`- extends: \`${s.extends}\``);
    if (s.description.trim()) out.push("", s.description.trim());
    for (const t of TABLES) {
      const rows = s.tables[t.key];
      if (!rows.length) continue;
      out.push("", `**${t.title}**`, "", `| ${t.head.join(" | ")} |`, `|${t.head.map(() => "---").join("|")}|`);
      for (const r of rows) out.push(`| ${r.map(cell).join(" | ")} |`);
    }
  }
  return `${out.join("\n")}\n`;
}

// ---- Applying changes -------------------------------------------------------------------------------------

const untick = (x: string) => x.replace(/^`|`$/g, "").trim();
const layerName = (o: Ontology, layer: string) => (layer === "core" ? b("Kern", "the core") : { de: `Paket „${o.packs?.find((p) => p.name === layer)?.title ?? layer}“`, en: `the pack “${o.packs?.find((p) => p.name === layer)?.title ?? layer}”` });

export function describeChange(c: OntologyChange, o: Ontology): Bilingual {
  const t = (id: string) => o.types.find((x) => x.type === id)?.label ?? { de: id, en: id };
  switch (c.op) {
    case "add_entity":
      return b(`Neues Element „${c.de}“ (${c.id}, ${c.group}): ${c.description}`, `New element “${c.name}” (${c.id}, ${c.group}): ${c.description}`);
    case "add_field":
      return b(`Feld „${c.name}“ (${c.type}) zu ${t(c.entity).de}: ${c.description}`, `Add field “${c.name}” (${c.type}) to ${t(c.entity).en}: ${c.description}`);
    case "update_field":
      return b(`Feld „${c.name}“ von ${t(c.entity).de} ändern${c.type ? `: Typ ${c.type}` : ""}${c.description ? `; „${c.description}“` : ""}`, `Change field “${c.name}” of ${t(c.entity).en}${c.type ? `: type ${c.type}` : ""}${c.description ? `; “${c.description}”` : ""}`);
    case "remove_field":
      return b(`Feld „${c.name}“ von ${t(c.entity).de} entfernen`, `Remove field “${c.name}” from ${t(c.entity).en}`);
    case "add_relation":
      return b(`Beziehung ${t(c.from).de} –${c.labelDe}→ ${t(c.to).de} (${c.fromCard} → ${c.toCard}): ${c.description}`, `Relation ${t(c.from).en} –${c.labelEn}→ ${t(c.to).en} (${c.fromCard} → ${c.toCard}): ${c.description}`);
    case "remove_relation":
      return b(`Beziehung ${t(c.from).de} –${c.kind}→ ${t(c.to).de} entfernen`, `Remove relation ${t(c.from).en} –${c.kind}→ ${t(c.to).en}`);
    case "update_description":
      return b(`Beschreibung von ${t(c.entity).de}: „${c.description}“`, `Description of ${t(c.entity).en}: “${c.description}”`);
    case "add_note":
      return b(`Hinweis zu ${t(c.entity).de}: „${c.text}“`, `Note on ${t(c.entity).en}: “${c.text}”`);
    case "remove_entity":
      return b(`Element ${t(c.entity).de} entfernen`, `Remove element ${t(c.entity).en}`);
  }
}

/**
 * Applies changes to the office's sections. Problems are mistakes in the proposal; requests are changes to the core or
 * a pack, which the office cannot make. Neither is applied.
 */
export function applyChanges(changes: OntologyChange[], o: Ontology, current: Section[]): { sections: Section[]; applied: OntologyChange[]; requests: ChangeRequest[]; problems: string[] } {
  const sections: Section[] = structuredClone(current);
  const applied: OntologyChange[] = [];
  const requests: ChangeRequest[] = [];
  const problems: string[] = [];
  const type = (id: string) => o.types.find((t) => t.type === id) ?? (sections.some((s) => s.id === id) ? { type: id, label: { en: sections.find((s) => s.id === id)!.heading, de: sections.find((s) => s.id === id)!.de ?? id }, layer: OFFICE_LAYER, attributes: [] as { name: string; layer?: string }[] } : undefined);
  const empty = (): Record<Table, string[][]> => ({ fields: [], relations: [], states: [], transitions: [], contracts: [] });
  /** The office's section for an entity: its own, or an extension (created on first use). */
  const target = (id: string): Section => {
    const own = sections.find((s) => s.id === id) ?? sections.find((s) => s.extends === id);
    if (own) return own;
    const s: Section = { heading: `${type(id)?.label.en ?? id} (office)`, extends: id, description: "", tables: empty() };
    sections.push(s);
    return s;
  };
  const request = (c: OntologyChange, layer: string) => requests.push({ change: c, layer, reason: (() => { const l = layerName(o, layer); return b(`Gehört zu ${l.de}: geht als Anfrage an das Produktteam.`, `Belongs to ${l.en}: sent to the product team as a request.`); })() });
  const fieldLayer = (entity: string, name: string) => {
    const t = type(entity);
    const a = t?.attributes.find((x) => x.name === name);
    if (sections.find((s) => (s.id === entity || s.extends === entity) && s.tables.fields.some((r) => r[0] === name))) return OFFICE_LAYER;
    return a ? a.layer ?? t!.layer ?? "core" : undefined;
  };
  const rowOf = (entity: string, name: string) => {
    for (const s of sections.filter((x) => x.id === entity || x.extends === entity)) {
      const i = s.tables.fields.findIndex((r) => r[0] === name);
      if (i !== -1) return { s, i };
    }
    return null;
  };

  for (const c of changes) {
    const before = problems.length;
    switch (c.op) {
      case "add_entity": {
        if (!/^[a-z][a-z0-9_]*$/.test(c.id)) problems.push(`"${c.id}" is not a valid id (lower case letters, digits and _)`);
        else if (type(c.id)) problems.push(`An element with the id "${c.id}" exists already`);
        if (!GROUPS.includes(c.group as never)) problems.push(`Group "${c.group}" must be one of ${GROUPS.join(", ")}`);
        if (problems.length === before) sections.push({ heading: c.name, id: c.id, group: c.group, de: c.de || c.name, description: c.description, tables: empty() });
        break;
      }
      case "add_field": {
        const t = type(c.entity);
        if (!t) problems.push(`"${c.entity}" is not an element`);
        else if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(c.name)) problems.push(`"${c.name}" is not a valid field name`);
        else if (fieldLayer(c.entity, c.name)) problems.push(`${t.label.en} already has the field "${c.name}"`);
        else target(c.entity).tables.fields.push([c.name, c.type || "text", c.description]);
        break;
      }
      case "update_field":
      case "remove_field": {
        const layer = fieldLayer(c.entity, c.name);
        if (!layer) problems.push(`"${c.entity}" has no field "${c.name}"`);
        else if (layer !== OFFICE_LAYER) request(c, layer);
        else {
          const at = rowOf(c.entity, c.name)!;
          if (c.op === "remove_field") at.s.tables.fields.splice(at.i, 1);
          else {
            const r = at.s.tables.fields[at.i]!;
            at.s.tables.fields[at.i] = [r[0]!, c.type ?? r[1] ?? "", c.description ?? r[2] ?? ""];
          }
        }
        break;
      }
      case "add_relation": {
        const from = type(c.from);
        const to = type(c.to);
        if (!from) problems.push(`"${c.from}" is not an element`);
        if (!to) problems.push(`"${c.to}" is not an element`);
        if (!/^[a-z][a-z0-9_]*$/.test(c.kind)) problems.push(`"${c.kind}" is not a valid relation id (like has_receipt)`);
        if (!CARDS.includes(c.fromCard) || !CARDS.includes(c.toCard)) problems.push(`Cardinality must use ${CARDS.join(", ")}`);
        if (o.relations.some((r) => r.kind === c.kind && r.from === c.from && r.to === c.to)) problems.push(`The relation ${c.from} –${c.kind}→ ${c.to} exists already`);
        if (problems.length === before) target(c.from).tables.relations.push([`\`${c.kind}\``, `${c.labelEn} / ${c.labelDe}`, to!.label.en, `${c.fromCard} → ${c.toCard}`, "stated", c.description]);
        break;
      }
      case "remove_relation": {
        const r = o.relations.find((x) => x.kind === c.kind && x.from === c.from && x.to === c.to);
        if (!r) { problems.push(`There is no relation ${c.from} –${c.kind}→ ${c.to}`); break; }
        if ((r.layer ?? "core") !== OFFICE_LAYER) { request(c, r.layer ?? "core"); break; }
        const toLabel = type(c.to)?.label.en.toLowerCase();
        for (const s of sections.filter((x) => x.id === c.from || x.extends === c.from)) {
          s.tables.relations = s.tables.relations.filter((row) => !(untick(row[0] ?? "") === c.kind && [toLabel, c.to].includes(String(row[2]).toLowerCase())));
        }
        break;
      }
      case "update_description": {
        const t = type(c.entity);
        if (!t) problems.push(`"${c.entity}" is not an element`);
        else if ((t.layer ?? "core") !== OFFICE_LAYER) request(c, t.layer ?? "core");
        else sections.find((s) => s.id === c.entity)!.description = c.description;
        break;
      }
      case "add_note": {
        if (!type(c.entity)) { problems.push(`"${c.entity}" is not an element`); break; }
        const s = target(c.entity);
        s.description = [s.description, c.text].filter((x) => x.trim()).join(" ");
        break;
      }
      case "remove_entity": {
        const t = type(c.entity);
        if (!t) { problems.push(`"${c.entity}" is not an element`); break; }
        if ((t.layer ?? "core") !== OFFICE_LAYER) { request(c, t.layer ?? "core"); break; }
        const label = t.label.en.toLowerCase();
        for (let i = sections.length - 1; i >= 0; i--) if (sections[i]!.id === c.entity || sections[i]!.extends === c.entity) sections.splice(i, 1);
        // The office's own relations to it go with it.
        for (const s of sections) s.tables.relations = s.tables.relations.filter((row) => ![label, c.entity].includes(String(row[2]).toLowerCase()));
        break;
      }
    }
    if (problems.length === before && !requests.some((r) => r.change === c)) applied.push(c);
  }
  // Extensions left without anything in them are dropped.
  const kept = sections.filter((s) => s.id !== undefined || s.description.trim() || TABLES.some((t) => s.tables[t.key].length));
  return { sections: kept, applied, requests, problems };
}

/** The ontology the files would give with this office file, or the parser's problems. */
export function validateOffice(text: string, dir = ONTOLOGY_DIR): { ontology?: Ontology; problems: string[] } {
  try {
    return { ontology: parseOntologyFiles(ontologyTexts(dir, { [OFFICE_LAYER]: text })), problems: [] };
  } catch (e) {
    return { problems: e instanceof OntologyError ? e.problems : [e instanceof Error ? e.message : String(e)] };
  }
}

/** The office file as it is now (empty when the office has not changed anything yet). */
export function currentOffice(dir = ONTOLOGY_DIR): Section[] {
  const f = ontologyTexts(dir).find((x) => x.name === OFFICE_LAYER);
  return f ? parseOffice(f.text) : [];
}

export function writeOffice(sections: Section[], dir = ONTOLOGY_DIR) {
  writeFileSync(join(dir, `${OFFICE_LAYER}.md`), renderOffice(sections));
}

/** Applies changes on paper: what they would do, and whether they can be applied. */
export function preview(changes: OntologyChange[], o: Ontology, counts: Map<string, number>, dir = ONTOLOGY_DIR): Preview & { sections: Section[]; applied: OntologyChange[] } {
  const r = applyChanges(changes, o, currentOffice(dir));
  const check = r.problems.length ? { problems: [] } : validateOffice(renderOffice(r.sections), dir);
  const impact: Bilingual[] = [];
  for (const c of r.applied) {
    const entity = "entity" in c ? c.entity : c.op === "add_relation" ? c.from : c.op === "add_entity" ? c.id : null;
    const n = entity ? counts.get(entity) ?? 0 : 0;
    const label = o.types.find((t) => t.type === entity)?.label ?? { de: entity ?? "", en: entity ?? "" };
    if (c.op === "add_field" && n) impact.push(b(`${n} vorhandene ${label.de}-Einträge haben dafür noch keinen Wert.`, `${n} existing ${label.en} item(s) have no value for it yet.`));
    if ((c.op === "remove_field" || c.op === "remove_entity") && n) impact.push(b(`${n} vorhandene ${label.de}-Einträge sind betroffen.`, `${n} existing ${label.en} item(s) are affected.`));
    if (c.op === "add_entity") impact.push(b("Das Element erscheint sofort im Schema, mit 0 Einträgen, bis die Software es aus den Daten liest.", "The element appears in the schema right away, with 0 items until the software reads it from the data."));
  }
  if (r.applied.some((c) => c.op === "add_field" || c.op === "add_note")) impact.push(b("Agenten, denen diese Daten geschickt werden, bekommen die neue Beschreibung mit.", "Agents that are sent this data get the new description with it."));
  return {
    sections: r.sections,
    applied: r.applied,
    changes: changes.map((c) => describeChange(c, o)),
    requests: r.requests.map((x) => ({ ...x, text: describeChange(x.change, o) })),
    problems: [...r.problems, ...check.problems],
    impact,
    file: OFFICE_FILE,
  };
}

// ---- The model's proposal ---------------------------------------------------------------------------------

const str = (x: unknown) => (typeof x === "string" ? x.trim() : "");
const card = (x: unknown): Card => (CARDS.includes(x as Card) ? (x as Card) : ("bad" as Card));

/** A change from the model's JSON, or null if it is not one of the operations. */
export function normalizeChange(x: unknown): OntologyChange | null {
  const v = (x ?? {}) as Record<string, unknown>;
  switch (v.op) {
    case "add_entity":
      return { op: "add_entity", id: str(v.id), name: str(v.name), de: str(v.de) || str(v.name), group: str(v.group), description: str(v.description) };
    case "add_field":
      return { op: "add_field", entity: str(v.entity), name: str(v.name), type: str(v.type) || "text", description: str(v.description) };
    case "update_field":
      return { op: "update_field", entity: str(v.entity), name: str(v.name), ...(str(v.type) ? { type: str(v.type) } : {}), ...(str(v.description) ? { description: str(v.description) } : {}) };
    case "remove_field":
      return { op: "remove_field", entity: str(v.entity), name: str(v.name) };
    case "add_relation":
      return { op: "add_relation", from: str(v.from), kind: str(v.kind), to: str(v.to), labelEn: str(v.labelEn) || str(v.kind).replace(/_/g, " "), labelDe: str(v.labelDe) || str(v.labelEn) || str(v.kind), fromCard: card(v.fromCard), toCard: card(v.toCard), description: str(v.description) };
    case "remove_relation":
      return { op: "remove_relation", from: str(v.from), kind: str(v.kind), to: str(v.to) };
    case "update_description":
      return { op: "update_description", entity: str(v.entity), description: str(v.description) };
    case "add_note":
      return { op: "add_note", entity: str(v.entity), text: str(v.text) };
    case "remove_entity":
      return { op: "remove_entity", entity: str(v.entity) };
    default:
      return null;
  }
}

const OPERATIONS = `{"op":"add_entity","id":"snake_case","name":"English name","de":"German name","group":"${GROUPS.join("|")}","description":"one or two sentences"}
{"op":"add_field","entity":"<id>","name":"camelCase","type":"text|number|date|yesno|… or a / list of values","description":"…"}
{"op":"update_field","entity":"<id>","name":"<field>","type":"optional","description":"optional"}
{"op":"remove_field","entity":"<id>","name":"<field>"}
{"op":"add_relation","from":"<id>","kind":"snake_case","to":"<id>","labelEn":"…","labelDe":"…","fromCard":"1|0..1|0..*|1..*","toCard":"1|0..1|0..*|1..*","description":"…"}
{"op":"remove_relation","from":"<id>","kind":"<kind>","to":"<id>"}
{"op":"update_description","entity":"<id>","description":"the new description"}
{"op":"add_note","entity":"<id>","text":"how this organisation differs, or a clarification"}
{"op":"remove_entity","entity":"<id>"}`;

export const PROPOSER_PROMPT = `You help an administrator keep the ontology of their organisation correct. The ontology says what exists (elements with fields), how things connect (relations with cardinality) and how it may change. Software agents work from it, so it must be precise.
The administrator picked an element and says in their own words what is wrong: missing, outdated, wrong or unclear.
Propose the smallest set of changes that fixes it, using only these operations (one JSON object each):
${OPERATIONS}
Rules:
- Use ids and field names as in the ontology given. New ids: lower case with _; new field names: camelCase.
- Cardinality "fromCard → toCard": fromCard is how many "from" items one "to" item has; toCard is how many "to" items one "from" item has.
- Each element and field says which layer it comes from. "office" is this organisation's own and can be changed or removed. "core" and packs belong to the product: you may still propose a change to them, it is then sent to the product team as a request. To say how this organisation differs, prefer add_note or add_field.
- Statuses, transitions and agent rights are not changed here. If that is what the administrator wants, say so in the reply and propose nothing.
- If the request is unclear, ask one short question in the reply and propose nothing.
- Write the reply in the administrator's language, in one to three plain sentences.
Reply with JSON only: {"reply": string, "changes": [ … ]}`;

/** What the model is shown: every element in one line, the picked one and its neighbours in full. */
export function ontologyContext(o: Ontology, entity: string | null): string {
  const near = new Set<string>(entity ? [entity, ...o.relations.filter((r) => r.from === entity || r.to === entity).flatMap((r) => [r.from, r.to])] : []);
  const lines = ["ELEMENTS (id | name | group | layer: description):"];
  for (const t of o.types) lines.push(`- ${t.type} | ${t.label.en} | ${t.group} | ${t.layer ?? "core"}: ${t.description.split(/(?<=[.!?])\s/)[0] ?? ""}`);
  for (const id of near) {
    const t = o.types.find((x) => x.type === id);
    if (!t) continue;
    lines.push("", `${id === entity ? "PICKED" : "NEXT TO IT"}: ${t.type} (${t.label.en} / ${t.label.de}), layer ${t.layer ?? "core"}`, `  description: ${t.description}`);
    for (const a of t.attributes) lines.push(`  field ${a.name} [${a.type}] (${a.layer ?? t.layer ?? "core"}): ${a.description}`);
    for (const r of o.relations.filter((x) => x.from === t.type)) lines.push(`  relation ${r.from} –${r.kind}→ ${r.to} [${r.fromCard} → ${r.toCard}] (${r.layer ?? "core"}): ${r.description}`);
    if (t.states) lines.push(`  states: ${t.states.map((s) => s.id).join(", ")} (not edited here)`);
  }
  return lines.join("\n");
}

function conversation(turns: ProposalTurn[]): string {
  return turns
    .map((t) => (t.role === "admin" ? `ADMINISTRATOR: ${t.text}` : `YOU: ${t.text}${t.changes?.length ? `\nYOU PROPOSED: ${JSON.stringify(t.changes)}` : ""}${t.preview?.problems.length ? `\nTHAT COULD NOT BE APPLIED: ${t.preview.problems.join("; ")}` : ""}`))
    .join("\n\n");
}

/**
 * Asks the model for a proposal. A proposal with problems goes back to the model once, with the problems, before it is
 * shown. Without a model, or when it does not answer, the turn says so and proposes nothing.
 */
export async function propose(o: Ontology, entity: string | null, turns: ProposalTurn[], counts: Map<string, number>, opts: { fetchImpl?: typeof fetch; available: boolean; now: Date }): Promise<ProposalTurn> {
  const at = opts.now.toISOString();
  if (!opts.available) {
    return { at, role: "ai", by: "AI", text: `No language model is configured (${LLM_KEYS}), so no change can be proposed. ${OFFICE_FILE} can be edited by hand.` };
  }
  // Its contract (Agent › Contracts, `ontology_editor`): it is given the ontology's own description and the proposal, no case data.
  const allowed = maySend("ontology_editor", ["ontology_proposal"]);
  const writes = mayWrite("ontology_editor", ["ontology_proposal"]);
  if (!allowed.ok || !writes.ok) return { at, role: "ai", by: "AI", text: `The ontology editor may not do this: ${allowed.reason ?? writes.reason}` };
  const system = `${ontologyExtract("ontology_editor", ["ontology_proposal"], o)}\n\nYOUR TASK:\n${PROPOSER_PROMPT}`;
  let history = turns;
  for (let attempt = 0; attempt < 2; attempt++) {
    const answer = (await chatJson(system, `${ontologyContext(o, entity)}\n\nCONVERSATION:\n${conversation(history)}`, opts.fetchImpl, 1500, "strong")) as { reply?: unknown; changes?: unknown } | null;
    if (!answer) return { at, role: "ai", by: "AI", text: "The language model did not answer. Try again, or say it differently." };
    const raw = Array.isArray(answer.changes) ? answer.changes : [];
    const changes = raw.map(normalizeChange).filter((c): c is OntologyChange => c !== null);
    const dropped = raw.length - changes.length;
    const reply = str(answer.reply) || (changes.length ? "Here is a proposal." : "I have no change to propose.");
    if (!changes.length) return { at, role: "ai", by: "AI", text: reply };
    const p = preview(changes, o, counts);
    const { sections: _s, applied: _a, ...shown } = p;
    const turn: ProposalTurn = { at, role: "ai", by: "AI", text: dropped ? `${reply} (${dropped} change(s) of an unknown kind were left out.)` : reply, changes, preview: shown };
    if (!p.problems.length || attempt === 1) return turn;
    history = [...history, turn];
  }
  throw new Error("unreachable");
}
