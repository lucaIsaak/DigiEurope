import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGraph } from "./context.js";
import { ontologyFiles, parseOntologyFiles, readOntologyDir } from "./ontologyDoc.js";
import { checkSchema } from "./schema.js";
import { seedDemoData } from "./seed.js";
import { Store } from "./store.js";

const NOW = new Date("2026-11-16T10:00:00Z");
const [coreFile, packFile] = ontologyFiles();
const coreText = readFileSync(coreFile!.path, "utf8");
const CORE = parseOntologyFiles([{ name: "core", text: coreText }]);
const REPO = readOntologyDir();

const core = `# Ontology: core

## Case
- id: \`case\`
- group: cases
- de: Antrag

A case.

**Fields**

| Field | Type | Description |
|---|---|---|
| reference | text | Reference |

**States**

| State | Label (en / de) | Description |
|---|---|---|
| \`open\` | open / offen | x |
| \`done\` | done / fertig | x |

## Agent
- id: \`agent\`
- group: cases
- de: Agent

An agent.

**Contracts**

| Agent | Reads | Writes | Model | Hands over when |
|---|---|---|---|---|
| \`intake\` | \`case.reference\` | — | no | Always |
`;

const pack = (body: string) => `# Pack: Expense claims

## Receipt
- id: \`receipt\`
- group: cases
- de: Beleg

A receipt.

${body}
`;

const merge = (body: string) => parseOntologyFiles([{ name: "core", text: core }, { name: "expenses", text: pack(body) }]);

describe("core and packs", () => {
  it("a pack adds its own entities and extends the core's: fields, relations and agent rights, each marked with its file", () => {
    const o = merge(`## Case (expenses)
- extends: \`case\`

An expense claim.

**Fields**

| Field | Type | Description |
|---|---|---|
| amount | number | Total |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| \`has_receipt\` | has receipt / hat Beleg | Receipt | 1 → 1..* | stated | The receipts |

## Agent (expenses)
- extends: \`agent\`

**Contracts**

| Agent | Reads | Writes | Model | Hands over when |
|---|---|---|---|---|
| \`intake\` | \`receipt\` | \`case.amount\` | yes | A receipt is unreadable |
| \`approver\` | \`case\` | — | no | Never |
`);
    const c = o.types.find((t) => t.type === "case")!;
    expect(c.layer).toBe("core");
    expect(c.attributes).toEqual([
      { name: "reference", type: "text", description: "Reference" },
      { name: "amount", type: "number", description: "Total", layer: "expenses" },
    ]);
    expect(o.types.find((t) => t.type === "receipt")!.layer).toBe("expenses");
    expect(o.relations).toMatchObject([{ kind: "has_receipt", from: "case", to: "receipt", layer: "expenses" }]);
    expect(o.contracts).toEqual([
      { agent: "intake", reads: ["case.reference", "receipt"], writes: ["case.amount"], model: true, handsOver: "Always A receipt is unreadable", confirmedBy: "", kind: "", layers: ["core", "expenses"] },
      { agent: "approver", reads: ["case"], writes: [], model: false, handsOver: "Never", confirmedBy: "", kind: "", layers: ["expenses"] },
    ]);
    expect(o.packs).toEqual([{ name: "expenses", title: "Expense claims" }]);
  });

  it("names the file and line of a mistake in a pack, and what a pack may not do", () => {
    expect(() => merge("## X\n- extends: `invoice`\n")).toThrow(/expenses line 10: "X" extends "invoice", which is not an entity/);
    expect(() => merge("## X\n- extends: `case`\n\n**Fields**\n\n| Field | Type | Description |\n|---|---|---|\n| reference | text | again |\n")).toThrow(/already has the field "reference"/);
    expect(() => merge("## X\n- extends: `case`\n\n**States**\n\n| State | Label (en / de) | Description |\n|---|---|---|\n| `paid` | paid / bezahlt | x |\n")).toThrow(/cannot change the states or transitions of Case/);
    expect(() => merge("## X\n- id: `x`\n- extends: `case`\n")).toThrow(/both an id and extends/);
  });
});

describe("the core in the repo", () => {
  it("stands on its own and says nothing specific to BAföG", () => {
    expect(CORE.types.map((t) => t.type)).not.toEqual(expect.arrayContaining(["parents"]));
    for (const id of ["parents", "catalog", "peer", "reference"]) expect(CORE.types.some((t) => t.type === id), id).toBe(false);
    const body = coreText.slice(coreText.indexOf("---"));
    expect(body).not.toMatch(/BAföG(?! abroad\))|Formblatt|Studierendenwerk|student services|parents|stay abroad|monthly/i);
    expect(CORE.contracts!.map((c) => c.agent)).toEqual(["verification", "rules", "supervisor", "correspondence", "reader", "process_writer", "builder_assistant", "step_documenter", "student_assistant", "ontology_editor", "watcher"]);
  });

  it("with the BAföG pack it is everything the code produces; the core alone shows what the code still has of BAföG", () => {
    expect(packFile!.name).toBe("bafoeg-abroad");
    expect(REPO.packs).toEqual([{ name: "bafoeg-abroad", title: "BAföG abroad" }]);
    const store = new Store();
    seedDemoData(store, NOW);
    const g = buildGraph(store, { cases: true, now: NOW });
    expect(checkSchema(g, REPO)).toEqual({ unknownTypes: [], undeclared: [], tooMany: [] });
    // Step 2 (generic case data) makes this list shorter: these come from BAföG-shaped code, not from the core.
    const alone = checkSchema(g, CORE);
    expect(alone.unknownTypes.map((u) => u.type).sort()).toEqual(["catalog", "parents", "peer", "reference"]);
  });
});
