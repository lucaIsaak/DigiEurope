# The ontology

The **source of truth** for the context model: what exists, how it connects, how cases may change and what each agent
may do. The API reads it at start and again whenever a file changes. The Schema view is drawn from it, the watcher
checks the live data against it, and the agents are held to it.

- `core.md` is what every process has, in a public office or a company. It is the same for every customer.
- `packs/<name>.md` adds what one kind of service has: its own entities, and fields, relations and agent rights for
  the core's entities. An installation uses the packs listed in `ONTOLOGY_PACKS` (comma separated, in order;
  default `bafoeg-abroad`).
- `office.md` (optional, read last) is this organisation's own additions. The ontology editor (Context › Ontology) writes it; hand edits are fine.
- An organisation's own processes, rules, templates and staff are **data**, made in the editors, not part of these files.

Edit the prose freely. Keep the structure below, or the API reports an error on the Context page and keeps the last
valid version.

## How the files are read

- Each entity is a level-2 heading (`## Name`), followed by a list with `id`, `group` and `de` (German name).
- The paragraph after the list is the entity's description.
- `**Fields**` is followed by a table: `Field | Type | Description`.
- `**Relations**` is followed by a table: `Relation | Label (en / de) | To | Cardinality | Kind | Description`.
  - **Relation** is the id in backticks. The same id may be used between different pairs of entities.
  - **To** is the heading of another entity (or this one).
  - **Cardinality** reads `from → to`: how many of *this* entity one target has, then how many targets one of *this* has.
    Allowed values: `1`, `0..1`, `0..*`, `1..*`. Example: Process `has_step` Step is `1 → 1..*`: every step belongs to exactly one process, every process has at least one step.
  - **Kind** is `stated` (in the data), `derived` (inferred, for example the reporting line) or `shortcut` (follows from other relations; not drawn in the Schema view).
- `**States**` (optional) is followed by a table: `State | Label (en / de) | Description`. The state is the id in backticks.
- `**Transitions**` (only with states) is followed by a table: `From | To | By | Description`.
  - **From** and **To** are states of the same entity; **From** is `(new)` when the item is created in that state.
  - **By** lists who may make the change, separated by commas: `applicant`, `parent`, `caseworker`, `agent`, `process`, `portal`.
  - A change that is not listed is not allowed. Agents never make it: they hand the case to a person. When a person or the process makes it, the watcher reports it.
- `**Contracts**` (only under *Agent*) is followed by a table: `Agent | Reads | Writes | Model | Hands over when | Confirmed by | Kind`.
  - **Reads** and **Writes** list entity ids (all of it, `document`) or fields (`applicant.lastName`), separated by commas; `—` for none.
  - **Writes** is enforced: a change an agent makes to anything not listed is not kept, and the case goes to a person. A status change also needs the Case transitions.
  - **Reads** limits what an agent may send to a language model, and decides what the model is told about the office: the entities and fields it is sent, as described in this file.
  - **Model** is `yes` or `no`: whether the agent may use a language model at all.
  - **Confirmed by** (optional) names who decides on what an assistant proposes, for example `process designer`; `—` when it acts within its contract.
  - **Kind** is `autonomous` (starts by itself; what it does takes effect, within its contract; nobody confirms) or `assistant` (a person asks it; it only proposes or answers; if it would change anything, **Confirmed by** names who decides). A pack's row that only adds to an agent leaves it empty.
  - Every agent and assistant in the code needs a row. One without a row may change nothing and use no model.
- Groups: `organisation`, `process`, `rules`, `documents`, `systems`, `federal`, `cases`.
- `cases` holds what exists at run time: the cases and everything that hangs off them. These items are checked and counted, but not drawn in the context graph.
- A new entity or relation appears in the Schema view right away. It only gets items in the graph once the API knows how to read them from the data (`apps/api/src/ontology.ts`, `apps/api/src/caseLayer.ts`); until then it shows a count of 0.
- A pack can extend an entity of the core (or of an earlier pack) with a section that has `- extends: <id>` instead of
  `id`, `group` and `de`. Its fields, relations and **Contracts** rows are added to that entity. A contract row for an
  agent the core already has adds to what it reads and writes (and `Model: yes` allows a model). A pack cannot change
  states or transitions.
- Errors name the file and the line.
