# Pack: BAföG abroad

Funding for a stay abroad under the Federal Training Assistance Act (BAföG), as a student services office
(Studierendenwerk) handles it. It adds what only this service has (the parents whose income counts, the stay abroad,
the federal process catalogue and reference model) and extends core entities with BAföG fields and agent rights.

---

## Parents
- id: `parents`
- group: cases
- de: Eltern

The applicant's parents. They upload income documents through their own link, without an account and without seeing the rest of the case.

**Fields**

| Field | Type | Description |
|---|---|---|
| status | not_requested / requested / received | Whether their documents were asked for and arrived |
| married | yes / no | Affects how income is counted |
| siblingsInEducation | number | Affects the allowances |
| email | text | Where the upload link goes |

## Catalogue entry
- id: `catalog`
- group: federal
- de: Katalogeintrag

An entry of the central process catalogue: domain › service › variant. It makes the same process comparable across offices.

**Fields**

| Field | Type | Description |
|---|---|---|
| id | text | For example bafoeg.abroad |
| title | de / en | Readable name |
| level | domain / service / variant | Place in the catalogue |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `part_of` | part of / gehört zu | Catalogue entry | 0..* → 0..1 | stated | Variant in service, service in domain |

## Other office
- id: `peer`
- group: federal
- de: Anderes Amt

Another student services office, compared by the oversight body.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Name of the office |
| city | text | City |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `implements` | implements / setzt um | Catalogue entry | 0..* → 0..* | stated | Processes it runs, by catalogue variant |

## Reference model
- id: `reference`
- group: federal
- de: Referenzmodell

The target process and settings the oversight body defines for a catalogue variant.

**Fields**

| Field | Type | Description |
|---|---|---|
| name | text | Name |
| process | process | The reference process |
| settings | settings | The reference settings |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `defines` | defines / legt fest | Catalogue entry | 0..1 → 1 | stated | The variant it is the reference for |

---

# Extensions of the core

## Case (BAföG abroad)
- extends: `case`

A BAföG case is funding for one stay abroad, and involves the applicant's parents.

**Fields**

| Field | Type | Description |
|---|---|---|
| stay | country, type, dates, fees | The stay abroad the funding is for |

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `involves` | involves / betrifft | Parents | 1 → 1 | stated | The applicant's parents, for the income check |

## Applicant (BAföG abroad)
- extends: `applicant`

The applicant is a student; the date of birth and the studies matter for eligibility.

**Fields**

| Field | Type | Description |
|---|---|---|
| birthDate | date | Date of birth |
| university | text | Home university |
| course | text | Course of study |

## Decision (BAföG abroad)
- extends: `decision`

A decision grants a monthly amount.

**Fields**

| Field | Type | Description |
|---|---|---|
| monthlyAmount | number | EUR a month |

## Template (BAföG abroad)
- extends: `template`

Many templates are official forms with a number.

**Fields**

| Field | Type | Description |
|---|---|---|
| formblatt | text | Official form number |

## Process (BAföG abroad)
- extends: `process`

Every BAföG process belongs to the federal process catalogue, so offices can be compared.

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `implements` | implements / setzt um | Catalogue entry | 0..* → 1 | stated | Every process belongs to exactly one catalogue variant |

## Person (BAföG abroad)
- extends: `person`

The oversight body maintains the reference model.

**Relations**

| Relation | Label (en / de) | To | Cardinality | Kind | Description |
|---|---|---|---|---|---|
| `maintains` | maintains / pflegt | Reference model | 0..* → 0..* | stated | The oversight body maintains the reference model |

## Agent (BAföG abroad)
- extends: `agent`

The allocation agent proposes the monthly amount from the stay and the parents' income. The rules read the parents' documents, and the supervisor names the stay in its briefing.

**Contracts**

| Agent | Reads | Writes | Model | Hands over when | Confirmed by | Kind |
|---|---|---|---|---|---|---|
| `allocation` | `case.stay`, `parents`, `reading` | `case.proposal` | no | Never: the amount is a proposal, a person decides | — | autonomous |
| `rules` | `parents` | — | no |  |  |
| `supervisor` | `case.stay` | — | no |  |  |
