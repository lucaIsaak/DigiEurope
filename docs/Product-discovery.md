# Product discovery: faster, clearer Auslands-BAföG

Class prototype for Product Management at NOVA SBE. Everything here is a hypothesis or a design decision, not a finding about a real authority. The full requirements are in the [MRD](MRD-DigiEurope.md) (market) and the [PRD](PRD-DigiEurope.md) (scope and acceptance criteria); this page is the short version.

## 1. The problem in 60 seconds

Students who want to study or do an internship abroad apply for **Auslands-BAföG**, German state funding for stays abroad. The application is slow and uncertain for the student:

- The first "documents missing" message arrives after **weeks**, for students starting in spring sometimes after **months**.
- They then get only a **few days** to respond.
- The office is **hard to reach** while the case is open.
- Students have to **book flats and flights without knowing** how much they will get.

The causes sit on both sides. Applicants submit incomplete or wrong documents (a missing parent signature, no confirmation from the host university, an unsigned internship contract). The office checks every file by hand and finds the gaps late. On top of that, no two offices run the process the same way, so a single product has not solved it.

## 2. Evidence

The evidence is thin and we say so: two customer interviews, the team's and friends' own experience of applying, and public data.

| Source | Status | What it shows | What it means for the product |
|---|---|---|---|
| Nina H., BAföG caseworker | Interview | Online applications are printed and filed; applicants upload wrong and surplus documents; the e-file is only used for browsing; she wants such software managed centrally and the same for all offices | Caseworkers need complete, checked cases; the central-versus-local question is open (section 7) |
| Michael B., City of Freiburg, real estate administration | Interview | Waiting between offices is the largest delay; unclear task ownership; the Office for Digital Affairs recommends and the mayor decides on new tools | Sell to the digital office and the decision-maker, not only to staff. His work is ground leases, so he shows the municipal pattern, not BAföG |
| Student experience with Auslands-BAföG | Team and friends' experience (not interviews) | First "documents missing" message after weeks, a few days to reply, office hard to reach, flats and flights booked without knowing the amount | Tell the student what is missing **within minutes**; show a **non-binding estimate**; a status page |

## 3. The concept

A platform where each office builds its own rules-based process, with Auslands-BAföG as the first process. Two sides on one platform.

**Student side**

1. Start an application, describe the stay, upload documents. Parents upload their income documents through their own link, without an account.
2. Within minutes: **"Ready"** or **"Fix these items"**, each item in plain language with the official source.
3. A **non-binding monthly estimate**, always worded as "likely", with the reasoning and a range, never as a decision.
4. **Status tracking** by reference and birth date. There is no student login.
5. Prototype extras: a **question assistant** that cites its sources, and a **check of the last decision letter**.

**Office side**

- **Rules** are written once in plain language, turned into fixed executable checks, tested against sample cases and **approved by a second person** before use. Each change is a new version while the live version keeps running. Rules are shared across offices (BAföG is federal law); each office only sets local things.
- Applications arrive through an **integration with the official online portal** (simulated in the prototype).
- The **caseworker always makes the final decision**. AI only reads documents into fields and drafts text, and a person reviews both.
- A **process builder**: draw a process, test-run it on a sample case, publish it with a recorded reason.
- A **dashboard** turns frequently missing documents into recommendations to improve the application form.

## 4. Principles

1. **No automated decisions.** The software checks completeness with approved rules, shows an estimate and recommends. A person decides (GDPR Article 22).
2. **Deterministic checks.** Same input, same result, every time. AI is not in the checking path.
3. **Every claim has a source.** Rules and answers link to the law or the official information they come from.
4. **Plain language first.** Rules are written for people, then compiled.
5. **Fix the form, not only the file.** The most useful output for the office is what keeps going wrong, so the form can be changed.

## 5. Who benefits

| Who | Gain |
|---|---|
| Students | Know what is missing in minutes, plan housing and flights, less chasing |
| Parents | One clear task with their own link, no account, nothing else of the application visible |
| Caseworkers | Complete files, extracted fields, rule results with reasons, time for the actual decision |
| Process designers | Change rules and process without an IT project |
| The office (buyer) | Fewer rounds of "documents missing", measurable first-check completeness, form improvements |
| Oversight | Compare the same process across offices (after the MVP) |

## 6. Business case and success measures

Auslands-BAföG has 30,824 cases a year and about 3 caseworker hours per case: about 92,472 hours and €6.2M a year at €67 per hour. Saving one hour per case (33%, range 20 to 50%) is worth **€2.1M a year, about 20 full-time posts**. These are team estimates built on public case counts. The same approach extends to domestic BAföG (570,000 cases) and Wohngeld (1.3M cases, rough). Offices would pay a yearly licence per process plus a one-off onboarding fee; prices are set in the pilot.

**One metric that matters: national caseworker cost saved per year.** The lead indicator is **first-check completeness** (applications with no open item at the first check, divided by all applications that reach it; about one in three in the demo data). Supporting measures, with targets set with the pilot office after measuring its baseline:

- Missing-document rounds per case.
- Days from submission to decision.
- Time to Ready (minutes from first upload).
- Estimate accuracy (share of decisions within the estimate shown).
- Caseworker hours per case against today's 3 hours.

Events carry case and rule identifiers, never personal data. The metric is read per rule version. Visits, downloads and sign-ups are not goals.

## 7. Risks and open questions

- **Central versus local.** Nina H. wants one central standard; our core feature lets each office build its own process. The product answers with shared federal rules, a central process catalogue, a harmony score against a reference model and only local settings, forms and workflow per office. The pilot checks what she means: one product, one rule set or one operator.
- **Slow, top-down adoption and long procurement.** The digital office recommends and the mayor decides. Start with a small, time-limited pilot and use its result for the tender.
- **Existing systems stay** (Inaio, Colibri, E-Akte). The product sits on top of them instead of replacing them.
- **Legal.** Eligibility checks for student funding count as high-risk under the EU AI Act. The caseworker always decides, every rule is versioned and logged, and AI only reads documents and drafts text. A legal review precedes the pilot.
- **Rules drift.** BAföG amounts change with reforms. Rules carry a version and an approval, so the office can see and re-approve changes. Who owns the shared federal rule set is an organisational question.
- **Estimate misread as a promise.** Mitigated by wording, by the reasoning and by the range.
- **Reading documents.** Real documents are messy. The prototype reads only its own sample documents. A real system needs an extraction service, human review of low-confidence fields and an error target.
- **Data protection.** Real personal and income data needs a legal basis, retention rules, encryption, access control and EU hosting. The prototype uses none and holds only sample data.
- **Staff resistance and paper habits.** Champions inside the office; staff build their own process.

Assumptions to test in the pilot: most first-check gaps are visible in the uploads; caseworkers use pre-checked cases if they fit existing software; offices pay for measurable results; a shared rule set with local variants satisfies the wish for central management.

## 8. MVP, roadmap and what the prototype shows

**MVP** (the path from upload to decision, plus process change): student check and estimate, parent link, status, caseworker inbox and decision with explanation and audit record, versioned rules with second-person approval, and the process builder with test run and publish.

**Not in the MVP, but in the prototype:** oversight comparison across offices (first item after the MVP), question assistant and decision-letter check, context graph and always-on watcher, template proposals and the extractor-owner workflow, and per-process required inputs with conditions (the pilot office can start with one fixed set). Other processes, real integrations and real data belong to the pilot.

**Roadmap.** Now: Auslands-BAföG, then a pilot once an office agrees and its baseline is measured. Next: BAföG and Wohngeld, when the pilot shows a clear gain in first-check completeness. Then: more German services. Vision: all of Europe, once offices across Germany run on the platform.

See the [demo script](demo-script.md). Everything is fictional: "Studierendenwerk Musterstadt", the people, the documents and the statistics. No real authority branding is used.
