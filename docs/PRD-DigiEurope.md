# Product Requirements Document: DigiEurope

## Product overview

DigiEurope tells students applying for Auslands-BAföG within minutes whether their application is complete, and lets an office build and test its own rules-based process so that complete cases reach the caseworker. The caseworker always makes the decision. This document turns the needs in the MRD into scope and acceptance criteria.

DigiEurope was built for the Product Management in Technology course at NOVA SBE. The demo uses a sample office ("Studierendenwerk Musterstadt") with sample cases and documents.

### MVP

The MVP is the smallest set that shows the full path from a student's upload to a caseworker's decision, and lets an office change the process itself. It starts with Auslands-BAföG because the process is rule-based, its data is available and the performance-price trade-off is favourable.

| **Area**        | **In the MVP**                                                                                                               | **Why**                                                                                                |
|-----------------|------------------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------|
| Student side    | Apply and upload documents; **Ready** or **Fix these items** with the official source; non-binding estimate; status tracking | This is the value in three seconds and answers the first and second market requirements                |
| Parent side     | Own upload link without an account                                                                                           | Addresses a typical gap, such as a missing parent signature or income document, without extra accounts |
| Caseworker side | Inbox of already-checked cases; fields read from documents; rule results; decision with explanation and audit record         | Interview with Nina H.: caseworkers need complete cases; the decision stays human                      |
| Rules           | Plain-language rules turned into fixed checks, versioned, approved by a second person                                        | Makes every check explainable and keeps rule changes controlled                                        |
| Process builder | Draw a process, test-run it on a sample case, publish                                                                        | Core differentiator: an office changes its process without an IT project                               |

### Not in the MVP

- **Oversight comparison across offices** (structure diff, settings matrix, harmony score). Valuable for the buyer, but it needs several offices to be meaningful. It is the first item after the MVP.

- **Question assistant and decision-letter check.** Useful for students, but not needed to prove the core path.

- **Context graph and always-on watcher, template proposals and extractor-owner workflow.** Prototype extras that add depth for process designers but not first-pilot value.

- **Other processes** such as domestic BAföG and Wohngeld.

- **Real integrations and real data.** Portal delivery, e-mail to parents, connectors to office systems and real personal data belong to the pilot.

The prototype contains more than the MVP. For Demo Day we show the MVP path live and mention the rest as the roadmap.

## User stories and acceptance criteria

Thirteen stories cover the five roles; eleven are in the MVP and two come next. Each criterion can be checked in the demo.

| **ID** | **Story**                                                                                                                                        | **Acceptance criteria**                                                                                                                                                                           | **Scope** |
|--------|--------------------------------------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|-----------|
| S-1    | As a student, I describe my stay so that the product knows which checks apply                                                                    | The form captures study or internship, country, dates and tuition fees; the case gets a reference number                                                                                          | MVP       |
| S-2    | As a student, I upload documents and see how each was read, so that I notice errors early                                                        | Each file is recognised or reported unreadable; fields read from it are shown; nothing is submitted without the student's action                                                                  | MVP       |
| S-3    | As a student, I see **Ready** or **Fix these items** within minutes, so that I can correct my file before submitting                             | Each open item is in plain language with the official source; the status is Ready only when no item is open; the same input always gives the same result                                          | MVP       |
| S-4    | As a student, I see a non-binding monthly estimate, so that I can plan my flat and flight                                                        | Worded as "likely" and never as a decision; the reasoning is visible; a range is shown                                                                                                            | MVP       |
| S-5    | As a student, I track my case and see why it was decided, so that I know where it stands                                                         | Status and history are visible; after a decision the explanation is shown; lookup works by reference and birth date                                                                               | MVP       |
| S-6    | As a parent, I upload my income documents through my own link, so that I need no account                                                         | The link opens only the parent upload; no other part of the application is visible                                                                                                                | MVP       |
| S-7    | As a caseworker, I get an inbox of cases that are already checked, so that I do not chase gaps                                                   | Each case shows its check result on arrival; cases arrive through the portal (sample portal in the demo)                                                                                          | MVP       |
| S-8    | As a caseworker, I see rule results with reasons and the fields read from documents, so that I can verify them                                   | Every rule shows its result, version and approver; every field links to its source document                                                                                                       | MVP       |
| S-9    | As a caseworker, I decide (request documents, approve or reject) with an explanation, so that the applicant understands the outcome              | The decision is always made by a person; the explanation is written or drafted and confirmed; a frozen technical record (calculation, rules with versions, legal basis) can be downloaded as JSON | MVP       |
| S-10   | As a process designer, I add or change a rule in a no-code editor, so that the office controls its own rules                                     | A change is saved as a new version; the live version keeps running; a second person must approve before it applies                                                                                | MVP       |
| S-11   | As a process designer, I draw a process, test-run it on a sample case and publish it, so that I need no IT project                               | The draft is validated; a test run shows each step's result; publishing records a version and a reason; the published process drives new applications                                             | MVP       |
| S-12   | As a process designer, I define required inputs per process with conditions (for example, internship only), so that the checklist fits each case | Inputs are marked required or optional with conditions; the student's checklist and Ready status follow them                                                                                      | Next      |
| S-13   | As an oversight user, I compare the same process across offices, so that I can see where to harmonise                                            | Structure differences, settings and metrics are shown read-only, with a harmony score against a reference model                                                                                   | Next      |

S-12 sits in the prototype today. We rate it Next because the first pilot office can start with one fixed set of required inputs.

## Experience design

The first screen must show its value in three seconds: *know within minutes whether your Auslands-BAföG application is complete*. Everything after it follows one rule, from *Don't Make Me Think*: no screen should need explaining.

### Hook loop

Auslands-BAföG is applied for rarely, so the loop runs inside one application, not as a daily habit. The loop repeats until the case is Ready.

| **Step**   | **Student**                                                                           | **Caseworker**                                                          |
|------------|---------------------------------------------------------------------------------------|-------------------------------------------------------------------------|
| Trigger    | The wish to go abroad and the worry that something is missing; later, a new open item | A new case arrives in the inbox                                         |
| Action     | Upload a document or fix a listed item                                                | Open the case                                                           |
| Reward     | An immediate **Ready** or **Fix these items** result, plus a likely monthly estimate  | A case that is already checked, with fields read and rule results shown |
| Investment | Invites parents, corrects files, watches status; returns for the next application     | Approves or refines rules, which improves later cases                   |

### UX principles

1.  **One column, one primary action per screen**, with large left-aligned type and a visible focus ring.

2.  **Plain language first.** Each open item says what to do and links to the official source.

3.  **Status shown consistently.** Colour is used for status only, and every status also has a word.

4.  **Estimates never look like decisions.** They are worded "likely", show their reasoning and carry a visible non-binding note.

5.  **The student side has no login.** A case is reached by reference and birth date, so there is no account to create.

6.  **German and English** with light and dark mode.

### Demo path

The five-minute demo follows the same two parts as the pitch:

1.  **The process builder.** Say that every office runs this process differently. Describe the process in plain words, draw or adjust it, test-run it on a sample case and publish it with a recorded reason.

2.  **The student view.** Upload sample documents with a typical mistake, such as a missing parent signature. Show Fix these items with the official source next to each item, upload the corrected version, then show Ready and the estimate. Switch to the caseworker inbox, where the case arrives checked and the caseworker only decides.

The demo must run live in the prototype, with no screenshots.

## Rules and AI boundaries

Checks are fixed code that gives the same result for the same input, and AI never sits in the checking path. AI only reads documents into fields and drafts text, and a person reviews both. The product recommends a decision with its reasoning; the caseworker decides.

| **Task**                                               | **Done by**                                                             | **Human involvement**                                           |
|--------------------------------------------------------|-------------------------------------------------------------------------|-----------------------------------------------------------------|
| Reading documents into fields                          | AI, when a key is set; otherwise a built-in reader for sample documents | Low-confidence fields are reviewed by a person                  |
| Checking completeness and eligibility                  | Fixed rules, approved by the office                                     | A second person approves every rule change                      |
| Drafting a request for missing items or an explanation | AI                                                                      | The caseworker confirms or rewrites it                          |
| Helping write a rule in plain language                 | AI                                                                      | The process designer reviews, tests and submits it for approval |
| Estimating the monthly amount                          | Calculator on statutory amounts                                         | Shown as non-binding; the caseworker decides                    |
| Deciding the case                                      | The caseworker                                                          | Always                                                          |

### Principles

1.  **No automated decisions.** The software checks completeness, shows an estimate and recommends; a person decides.

2.  **Deterministic checks.** The same input gives the same result every time.

3.  **Every claim has a source.** Rules and answers link to the law or official information they come from.

4.  **Plain language first.** Rules are written for people and then turned into executable checks.

5.  **Fix the form, not only the file.** The most useful output for an office is what keeps going wrong, so the form can change.

### Rule lifecycle

A rule is written in plain language, turned into a fixed check, tested against sample cases and approved by a second person before it applies. Each change creates a new version while the live version keeps running. Rules carry the name of their author and approver and a version history, which the audit record uses. Statutory amounts come from the law text; country surcharges and some deductions are illustrative and labelled so in the prototype.

## Technical approach and feasibility

The prototype is a TypeScript npm workspace with three parts that run with Node 22 or newer, with no database and no Docker. It is a complete demo; a pilot adds the real components listed below.

| **Part** | **What it is**                                                                           | **What it does**                                                                                       |
|----------|------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------|
| Web      | Next.js app, German and English, light and dark mode; React Flow for the process builder | Student pages, parent link, status, office area and process builder                                    |
| API      | Fastify server                                                                           | Reads documents, holds demo data, seeds about 40 sample cases, enforces staff roles                    |
| Shared   | Shared TypeScript package                                                                | Rules engine, estimate calculator, decision-letter analysis, knowledge base for the question assistant |

Live AI is optional. It runs when an API key is set, and everything works offline without one. Tests cover the rules, the estimate and the API flows.

### Demo scope

- **Built-in demo components.** Portal delivery, e-mail to parents and the connectors to office systems run as built-in components.

- **Sample documents.** Document reading covers the prototype's own sample PDFs; OCR is optional.

- **Demo sign-in.** Staff use demo accounts without a password, and the student side has no login.

- **Statutory amounts** are taken from the law text, while country surcharges and some deductions are illustrative.

### What a pilot needs

| **Need**                                                                          | **Why**                                                                       |
|-----------------------------------------------------------------------------------|-------------------------------------------------------------------------------|
| Extraction service with human review of low-confidence fields and an error target | Real documents are messy                                                      |
| Integration with the real portal, the e-file and the case software                | Offices keep their existing systems; their interfaces and data formats differ |
| Persistent database, EU hosting, encryption, retention rules and access control   | Real income and identity data                                                 |
| Single sign-on for staff                                                          | The administration's own identity system                                      |
| Legal review of AI Act classification and data protection                         | See the constraints in the MRD                                                |

Each of these is pilot work, and the pilot plan budgets for it.

## Metrics and tracking plan

The One Metric That Matters is the **national caseworker cost saved per year**: €2.1M for Auslands-BAföG at one hour saved per case. First-check completeness is the lead indicator, because every complete first check removes missing-document rounds and caseworker hours. Product decisions in the pilot are judged by whether first-check completeness rises and caseworker hours per case fall.

| **Measure**                                   | **Definition**                                                                                          | **Events needed**                              |
|-----------------------------------------------|---------------------------------------------------------------------------------------------------------|------------------------------------------------|
| **Caseworker cost saved (OMTM)**              | Hours saved per case against the baseline, multiplied by cases per year and the hourly rate of €67      | case_opened, decision_made                     |
| **First-check completeness (lead indicator)** | Applications with no open item at the first check, divided by all applications that reach a first check | first_check_completed with result Ready or Fix |
| Missing-document rounds                       | Number of times an office requests documents per case                                                   | documents_requested                            |
| Days to decision                              | Decision date minus submission date                                                                     | application_submitted, decision_made           |
| Time to Ready                                 | Minutes from first upload to a Ready result                                                             | document_uploaded, status_ready                |
| Estimate accuracy                             | Share of decisions that fall within the estimate shown                                                  | estimate_shown, decision_made                  |
| Caseworker hours per case                     | Time spent per case compared with the baseline of 3 hours in the Auslands-BAföG business case           | case_opened, decision_made                     |

We report these for the demo data and, in the pilot, for a real office after measuring its baseline. In the demo data about one in three applications is complete at first check.

### Tracking rules

- **Events carry case and rule identifiers, never personal data** such as names, income or document contents.

- **Rule and process events** (rule_version_approved, process_published) are recorded to explain changes in the metrics.

- **The metric is read per rule version**, so an office can see whether a rule or form change helped.

Vanity numbers such as visits, downloads or accounts created are not tracked as goals.

## Roadmap

The order follows risk: first prove the path from upload to decision with one office, then widen to more benefits, more services and finally Europe. Each stage starts only when the criterion for it is met.

| **Stage**                      | **Goal and scope**                                                                                                                                                                                                                                                                                                                                                          | **Starts when**                                                                           | **Why this order**                                                                                                                     |
|--------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------|
| **Now: Auslands-BAföG**        | Prove first-check completeness and cost saved. The prototype covers student check and estimate, parent link, status, caseworker inbox and decision, versioned rules with second-person approval and the process builder with test run. The pilot adds real extraction with human review, portal and case-software integration, EU hosting, single sign-on and legal review. | Prototype built; the pilot starts when a BAföG office agrees and its baseline is measured | Rule-based, fragmented and rich in labelled data: the clearest first case, and the fastest way to test the value with users and buyers |
| **Next: BAföG and Wohngeld**   | The same platform for 570,000 BAföG and 1.3M Wohngeld cases: process catalogue, required inputs per process and oversight comparison across offices                                                                                                                                                                                                                         | The pilot shows a clear gain in first-check completeness                                  | Comparing offices needs more than one office                                                                                           |
| **Then: more German services** | Every office builds its own process; shared data enables standardisation and insights that recommend form changes                                                                                                                                                                                                                                                           | Several offices run processes on the platform                                             | Shared data makes standardisation across offices possible                                                                              |
| **Vision: all of Europe**      | Public offices across Europe on one platform, with EU data residency and compliance                                                                                                                                                                                                                                                                                         | Offices across Germany run on the platform                                                | Cross-border use follows a national rollout                                                                                            |

### Decisions the roadmap depends on

- **Who owns the shared federal rule set.** Without an owner, rule reforms cannot be applied consistently across offices.

- **How central the product is.** Nina H. points to central, uniform management, which affects how much each office can change.

- **The route to purchase.** Michael B. described a recommendation from the Office for Digital Affairs and then a decision by the mayor.

Cross-border use across Europe is the long-term vision from the pitch. It follows once offices across Germany run on the platform.

## Questions for the pilot

Six questions guide the pilot.

- **Central versus local.** What exactly does Nina H. mean by central management: one product, one rule set or one operator? The product answers with shared federal rules, a central process catalogue and local settings, and the pilot confirms that this fits.

- **Baseline.** What is first-check completeness in a real BAföG office today? The pilot measures it before the product goes live.

- **Business case.** Does the saving of one hour per case, a third of the three hours per case, hold in a real office? The pilot measures caseworker hours per case against the baseline.

- **AI Act.** Eligibility checking for student funding counts as high-risk. A legal review precedes the pilot, and the product is built for that case: the caseworker always decides, every rule is versioned and logged, and AI only reads documents and drafts text.

- **Shared rules.** Who owns the shared federal rule set and approves reform updates?

- **E-file timeline.** What changes at Nina H.'s office with the electronic file in 2028, and does it affect integration?
