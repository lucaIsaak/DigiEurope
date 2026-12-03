# Ontology: core

What every process has, in a public office or a company: the organisation and its people, processes, rules,
templates and systems, and at run time the cases and what the agents do with them. Nothing here is specific to one
service. What is (BAföG abroad, an expense claim, an invoice) goes into a pack in `packs/`, which adds its own
entities and extends these. The format is described in `README.md`.

---

## Office
- id: `office`
- group: organisation
- de: Organisation

The organisation that runs processes and employs the staff: a public office or a company. One per installation.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Name of the office |
| languages | list | Languages the office answers in |
| slaDays | number | Target for the first reply, in days |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `runs` | runs / betreibt | Process | 0..1 → 0..* | stated | The office runs its published processes |

## Person
- id: `person`
- group: organisation
- de: Person

A member of staff, or the oversight body. People own, write and approve things; they never act anonymously.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Full name |
| title | text | Job title |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `heads` | heads / leitet | Office | 0..1 → 0..1 | stated | The administrator heads the office |
| `oversees` | oversees / beaufsichtigt | Office | 0..* → 0..* | stated | The oversight body looks at the office from outside |
| `reports_to` | reports to / berichtet an | Person | 0..* → 0..1 | derived | Reporting line; the data has no org chart, so everyone reports to the administrator |
| `deputizes_for` | deputizes for / vertritt | Person | 0..* → 0..* | stated | Who takes the cases of someone who is away (assignment table) |
| `has_role` | has role / hat Rolle | Role | 1..* → 0..* | stated | The permissions a person holds |
| `owns` | owns / verantwortet | Process | 0..1 → 0..* | stated | Responsible for a process |
| `owns` | owns / verantwortet | Template | 0..1 → 0..* | stated | The extractor owner is responsible for templates |
| `wrote` | wrote / hat geschrieben | Rule | 0..* → 0..* | stated | Author of a rule version |
| `approved` | approved / hat freigegeben | Rule | 0..* → 0..* | stated | Second person who approved a rule version |
| `wrote` | wrote / hat geschrieben | Message template | 0..* → 0..* | stated | Author of a message version |
| `approved` | approved / hat freigegeben | Message template | 0..* → 0..* | stated | Second person who approved a message version |
| `proposed` | proposed / hat vorgeschlagen | Template proposal | 1 → 0..* | stated | Who proposed a new template |
| `administers` | administers / verwaltet | Connector | 0..* → 0..* | stated | Administrators switch connections on and off |

## Role
- id: `role`
- group: organisation
- de: Rolle

A set of permissions: caseworker, process designer, administrator, extractor owner, oversight. The API enforces them.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Name of the role |

## Team
- id: `team`
- group: organisation
- de: Team

A group a process can route cases to, for example a regional or a specialist team.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Name of the team |

## Process
- id: `process`
- group: process
- de: Prozess

A process the organisation draws in the builder. It has a live version and possibly a draft.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Name of the process |
| version | number | Live version |
| state | live / draft / changed | Changed means live with a draft waiting |
| owner | text | Responsible person |
| changeNote | text | Why this version was published |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `has_step` | has step / hat Schritt | Step | 1 → 1..* | stated | The steps the process is drawn from |
| `asks` | asks / fragt | Field | 0..* → 0..* | stated | Questions the applicant answers |
| `requires` | requires / verlangt | Template | 0..* → 0..* | stated | Forms the applicant must upload |
| `uses_rule` | checks with rule / prüft mit Regel | Rule | 0..* → 0..* | shortcut | Through its "run rules" steps |
| `sends` | sends / sendet | Message template | 0..* → 0..* | shortcut | Through its message steps |
| `calls` | calls / ruft auf | Connector | 0..* → 0..* | shortcut | Through its connector steps |

## Step
- id: `step`
- group: process
- de: Schritt

One box in a process: check rules, read documents, caseworker decides, call a system, send a message, and so on.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Name shown in the builder |
| kind | step kind | What the step does |
| purpose | text | Why the step is there |
| config | settings | Settings of the step |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `next` | then / danach | Step | 0..* → 0..* | stated | The order of steps |
| `uses_rule` | checks with rule / prüft mit Regel | Rule | 0..* → 0..* | stated | Rules a "run rules" step applies |
| `sends` | sends / sendet | Message template | 0..* → 0..1 | stated | The message a step sends |
| `calls` | calls / ruft auf | Connector | 0..* → 0..1 | stated | The system a connector step calls |
| `invokes` | invokes / führt aus | Action | 0..* → 0..1 | stated | The action it runs on that system |
| `routes_to` | routes to / leitet an | Team | 0..* → 0..1 | stated | Team a routing step hands the case to |
| `provides` | provides / liefert | Data item | 0..* → 0..* | stated | Data the step produces, for example the decision |

## Message template
- id: `message`
- group: process
- de: Nachrichtenvorlage

A text sent to the people a case concerns, written once and approved by a second person, used by many steps.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Name of the template |
| version | number | Approved version |
| subject | de / en | Subject line |
| body | de / en | Text with placeholders |
| state | live / draft | Whether a change waits for approval |

## Rule
- id: `rule`
- group: rules
- de: Regel

A check on a case. Some rules come from law or policy, others are local. Every change needs a second person.

**Fields**

| Field | Type | Description |
|---|---|---|
| id | text | Stable id, for example R-HOST-CONFIRM |
| title | de / en | Readable name |
| version | number | Live version |
| scope | text | Where the rule comes from, for example federal (law) or office (local) |
| severity | blocker / warning | Whether it stops the application |
| state | live / draft / paused | Lifecycle |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `based_on` | based on / beruht auf | Source | 0..* → 0..1 | stated | The law, guideline or policy the rule rests on |
| `reads` | reads / liest | Field | 0..* → 0..* | stated | Fields the rule's conditions look at |
| `reads` | reads / liest | Template | 0..* → 0..* | stated | "Was this form uploaded?" |

## Source
- id: `source`
- group: rules
- de: Grundlage

A law, a guideline or an internal policy that rules rest on.

**Fields**

| Field | Type | Description |
|---|---|---|
| label | text | For example a paragraph of a law or a section of a policy |
| url | link | Where to read it |

## Template
- id: `template`
- group: documents
- de: Vorlage

A form or document type the organisation can read, such as an invoice, a certificate or an official form. A process may only require confirmed templates.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | de / en | Name of the template |
| title | text | Title as printed; the reader recognises the form by it |
| providedBy | applicant / third party / … | Who supplies the document |
| confirmed | yes / no | Tested with a sample and confirmed |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `has_field` | has field / hat Feld | Field | 0..1 → 0..* | stated | Fields and signatures read from the document |

## Field
- id: `field`
- group: documents
- de: Feld

A single piece of information: a field or signature on a template, a fact of the case, or a question of a process.

**Fields**

| Field | Type | Description |
|---|---|---|
| key | text | Technical name |
| label | text | Readable name |
| type | text / number / date / yesno | Kind of value |
| required | yes / no | Must be filled |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `provides` | provides / liefert | Data item | 0..* → 0..* | stated | A field that supplies data a connector needs |

## Data item
- id: `data`
- group: documents
- de: Datenpunkt

Data a connector action needs, and where it can come from: the system, the case, a decision, or collected from the applicant. Used for lineage.

**Fields**

| Field | Type | Description |
|---|---|---|
| id | text | For example bank.iban |
| label | de / en | Readable name |
| source | system / application / decision / collected | Where it comes from |

## Template proposal
- id: `proposal`
- group: documents
- de: Vorlagenvorschlag

A new template a process designer proposes; the extractor owner accepts or rejects it.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Proposed name |
| status | draft / submitted / … | Where the proposal stands |
| proposedAt | date | When it was proposed |

## Connector
- id: `connector`
- group: systems
- de: Verbindung

The connection to another system: case software, archive, ERP, payment, portal.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | de / en | Name of the system |
| enabled | yes / no | Switched on |
| mode | sandbox / live | Test or real system |
| lastTest | date, ok | Last connection test |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `offers` | offers / bietet | Action | 1 → 1..* | stated | What the system can do |

## Action
- id: `action`
- group: systems
- de: Aktion

One thing a connector can do, for example "create payment order". Its data contract says what it needs.

**Fields**

| Field | Type | Description |
|---|---|---|
| id | text | For example create_payment_order |
| label | de / en | Readable name |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `needs` | needs / braucht | Data item | 0..* → 0..* | stated | The data contract of the action |

# Cases: what exists at run time

## Case
- id: `case`
- group: cases
- de: Antrag

One request being handled (an application, a claim, an order), from the first draft to the decision. The process, the agents and the caseworker all work on it. Its status may only change as the transitions below allow.

**Fields**

| Field | Type | Description |
|---|---|---|
| reference | text | For example BAF-2026-00042 |
| status | state | See **States** |
| language | de / en | Language the applicant writes in |
| source | web / portal | Where it came from |
| submittedAt | date | When it was first submitted |
| agentStage | waiting_student (waiting for the applicant) / ready_for_approval / needs_employee | Who has to act next, according to the agents |
| proposal | number | Value the agents propose, for example an amount; a person decides |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `filed_by` | filed by / gestellt von | Applicant | 1 → 1 | stated | The person or organisation the case is for |
| `follows` | follows / folgt | Process | 0..* → 0..1 | stated | The process that handles the case |
| `assigned_to` | assigned to / zugewiesen an | Person | 0..* → 0..1 | stated | The responsible caseworker |
| `routed_to` | routed to / geleitet an | Team | 0..* → 0..1 | stated | The team a routing step handed it to |
| `answers` | answers / beantwortet | Field | 0..* → 0..* | stated | Answers to the process's own questions |
| `has_document` | has document / hat Dokument | Uploaded document | 1 → 0..* | stated | The files that came with it |
| `has_result` | has result / hat Ergebnis | Rule result | 1 → 0..* | stated | How each rule judged it |
| `has_decision` | has decision / hat Entscheidung | Decision | 1 → 0..1 | stated | The final decision, once a person made it |
| `received` | received / erhielt | Sent message | 1 → 0..* | stated | Messages sent about it |
| `has_run` | worked on in / bearbeitet in | Agent run | 1 → 0..* | stated | What the agents did with it |

**States**

| State | Label (en / de) | Description |
|---|---|---|
| `draft` | draft / Entwurf | The applicant is still filling it in |
| `submitted` | submitted / eingereicht | Sent to the office; nobody has opened it yet, or the applicant answered a request |
| `in_review` | in review / in Prüfung | A caseworker opened it |
| `info_requested` | information requested / Nachforderung | The office waits for the applicant |
| `approved` | approved / bewilligt | Decided: funding granted. Final |
| `rejected` | rejected / abgelehnt | Decided: no funding. Final |

**Transitions**

| From | To | By | Description |
|---|---|---|---|
| `(new)` | `draft` | applicant | Started on the website |
| `(new)` | `submitted` | portal | Delivered complete by a portal or another system |
| `draft` | `submitted` | applicant | The applicant submits |
| `info_requested` | `submitted` | applicant, agent | The applicant sent what was missing, or the agents found the case complete again |
| `submitted` | `in_review` | caseworker | A caseworker opens the case |
| `submitted` | `info_requested` | caseworker, agent, process | Something is missing |
| `in_review` | `info_requested` | caseworker, agent, process | Something is missing |
| `submitted` | `approved` | caseworker | Only a person decides |
| `in_review` | `approved` | caseworker | Only a person decides |
| `info_requested` | `approved` | caseworker | Only a person decides |
| `submitted` | `rejected` | caseworker | Only a person decides |
| `in_review` | `rejected` | caseworker | Only a person decides |
| `info_requested` | `rejected` | caseworker | Only a person decides |

## Applicant
- id: `applicant`
- group: cases
- de: Antragsteller:in

The person or organisation the case is for. Personal data: agents use the name to match documents to the person, and nothing more.

**Fields**

| Field | Type | Description |
|---|---|---|
| firstName | text | First name |
| lastName | text | Family name, or the name of the organisation |
| email | text | Where messages go |

## Uploaded document
- id: `document`
- group: cases
- de: Hochgeladenes Dokument

One file that came with a case, read with the reader configured for its template. Not to be confused with the *Template*, which describes the form.

**Fields**

| Field | Type | Description |
|---|---|---|
| kind | text | The template it was recognised as |
| filename | text | Name of the file |
| uploadedBy | applicant / third party / portal | Who supplied it |
| readable | yes / no | Whether the reader could read it |
| engine | builtin / ai / … | Which reader read it |
| needsReview | yes / no | A value was read with low confidence; a person checks it |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `instance_of` | is a / ist ein | Template | 0..* → 0..1 | stated | The form it was recognised as |
| `has_value` | has value / hat Wert | Value read | 1 → 0..* | stated | Values read from it |

## Value read
- id: `reading`
- group: cases
- de: Gelesener Wert

One value read from an uploaded document. Every value a rule or an agent uses can be traced back to the file, the reader and its confidence.

**Fields**

| Field | Type | Description |
|---|---|---|
| key | text | Field of the template |
| value | text | What was read |
| confidence | number 0..1 | How sure the reader was |
| page | number | Page it was read from |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `of_field` | fills / füllt | Field | 0..* → 0..1 | stated | The template field it fills |

## Rule result
- id: `result`
- group: cases
- de: Prüfergebnis

How one rule judged one case. Fixed code, no model. Frozen in the audit record when the case is decided.

**Fields**

| Field | Type | Description |
|---|---|---|
| outcome | pass / fail | The result |
| severity | blocker / warning | From the rule |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `from_rule` | from rule / aus Regel | Rule | 0..* → 1 | stated | The rule that produced it |

## Decision
- id: `decision`
- group: cases
- de: Entscheidung

The approval or rejection of a case. Only a person makes it; agents propose, never decide. It carries the explanation for the applicant and a frozen audit record.

**Fields**

| Field | Type | Description |
|---|---|---|
| outcome | approved / rejected | The decision |
| note | text | The explanation the applicant receives; never empty |
| decidedAt | date | When it was made |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `decided_by` | decided by / entschieden von | Person | 0..* → 1 | stated | The caseworker who decided |
| `rests_on` | rests on / beruht auf | Rule | 0..* → 0..* | stated | The rule versions in the audit record |

## Sent message
- id: `mail`
- group: cases
- de: Gesendete Nachricht

A message sent about a case, by a process step or by the correspondence agent.

**Fields**

| Field | Type | Description |
|---|---|---|
| to | applicant / third party / office | Recipient |
| subject | text | Subject line |
| aiDraft | yes / no | The text was drafted by a model |
| at | date | When it was sent |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `sent_by` | sent by / gesendet von | Step | 0..* → 0..1 | stated | The process step that sent it |
| `sent_by` | sent by / gesendet von | Agent | 0..* → 0..1 | stated | The agent that sent it |

## Agent
- id: `agent`
- group: cases
- de: Agent

One of the always-on agents: intake, verification, rules, supervisor, correspondence, and those a pack adds (allocation in BAföG abroad). They prepare cases; they never approve or reject. In the Case transitions they appear as `agent`.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Which agent |

**Contracts**

| Agent | Reads | Writes | Model | Hands over when |
|---|---|---|---|---|
| `intake` | `document`, `reading`, `template`, `field` | `document.kind`, `document.readable`, `document.needsReview`, `document.engine`, `reading` | yes | A document stays unreadable after the model tried |
| `verification` | `applicant.firstName`, `applicant.lastName`, `document.filename`, `document.needsReview`, `reading.value` | — | yes | A name on a document may belong to someone else, or a value was read with low confidence |
| `rules` | `case`, `applicant`, `document`, `reading`, `rule` | — | no | Never: it only reports how each rule judges the case |
| `supervisor` | `case.reference`, `case.status`, `case.proposal`, `rule`, `result`, `applicant.firstName`, `applicant.lastName`, `document.filename`, `reading.value` | `case.agentStage`, `case.status` | yes | Any point the other agents could not clear, or a status change the Case transitions do not give to `agent` |
| `correspondence` | `case.reference`, `case.language`, `applicant.firstName`, `result` | `mail`, `case.status` | no | Never: it asks the applicant once for exactly what is missing |

## Agent run
- id: `agent_run`
- group: cases
- de: Agentenlauf

One thing an agent did with a case, with whether a language model was involved.

**Fields**

| Field | Type | Description |
|---|---|---|
| at | date | When |
| summary | text | What it did |
| llm | yes / no | A language model was used |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `run_by` | run by / ausgeführt von | Agent | 0..* → 1 | stated | The agent |
