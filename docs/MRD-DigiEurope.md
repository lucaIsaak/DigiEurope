# Market Requirements Document: DigiEurope

## Summary

German offices that handle the same benefit each work differently, and applicants send incomplete files that offices only catch late. The market needs a way to check applications for completeness early, in each office's own process, without a separate IT project per office. We start with Auslands-BAföG, German state funding for study or internships abroad.

- **The need.** Students wait weeks, and in spring months, for a first "documents missing" letter and then get a few days to reply. Offices check every file by hand. The first point comes from the team's and friends' own experience of applying; Nina H., a BAföG caseworker, confirms the second.

- **Direction.** DigiEurope is a platform where each office builds its own rules-based process, with Auslands-BAföG as the first process. An earlier concept for newcomers registering their address (Anmeldung) is out of scope; the document on prototype iterations explains the change.

- **Business case.** Auslands-BAföG has 30,824 cases a year, about 92,472 caseworker hours (3 hours per case) and about €6.2M in cost. Saving one hour per case, a 33% reduction, is worth €2.1M a year, or about 20 full-time posts.

- **Evidence.** Two customer interviews: Michael B., a property administrator at the City of Freiburg, and Nina H., a BAföG caseworker. The student observations come from the team's and friends' own experience of applying.

## Evidence base

Our evidence rests on two customer interviews, the team's and friends' own experience of applying for Auslands-BAföG, and public data.

| **Source**                                                                           | **Status**                   | **What it shows**                                                                                                                                                                                                                                                                                                                                                                                                                               |
|--------------------------------------------------------------------------------------|------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Nina H., BAföG office caseworker                                                     | **Interview**                | Online applications are printed and filed in folders. Applicants upload wrong and surplus documents that the office must still store. Short opening hours because staff need the time for cases. The e-file is used only for browsing. She likes the demo and wants such software managed centrally and the same for all offices.                                                                                                               |
| Michael B., City of Freiburg, real estate administration (about 2,500 ground leases) | **Interview**                | Internal waiting time is the largest delay: every document is read by the Dezernat and scanned documents pass through many offices. Tasks of others land on him, with no clear ownership. Rules rarely change because the law would have to change. The Office for Digital Affairs recommends and the mayor decides on new tools. He likes the demo but asks how to incorporate it into government. His one wish is AI for administrative work. |
| Student experience with Auslands-BAföG                                               | Team and friends' experience | First "documents missing" message after weeks, a few days to reply, office hard to reach, flats and flights booked without knowing the amount.                                                                                                                                                                                                                                                                                                  |

Michael B.'s work is ground-lease administration, so his interview shows the municipal pattern (waiting between offices, unclear ownership, slow adoption). Nina H.'s interview shows the BAföG case.

## Problem

Auslands-BAföG applications are slow and uncertain because incomplete files reach offices that check everything by hand, and no two offices run the process the same way. The applicant-side observations come from the team's and friends' own experience of applying.

### The applicant side

- The first "documents missing" letter takes weeks, and months for students starting in spring.

- Students then get only a few days to reply, and the office is hard to reach while the case is open.

- They book flats and flights without knowing how much they will get.

- Applicants send incomplete files, such as a missing parent signature, no host-university confirmation or an unsigned internship contract. Nina H. confirms the pattern from the office side: applicants upload wrong documents and many that are not required, and the office must still store them.

### The office side

- Applications arrive online but are printed and filed in folders, and the electronic file is used only for browsing (Nina H.).

- Staff time goes into cases, so opening hours are short (Nina H.).

- Waiting between people and offices is the biggest delay, and ownership of tasks is unclear (Michael B.).

### Why a single product has not solved it

The pitch argues that the main problem is not missing software but a very diverse landscape of municipalities, where the same service runs differently from office to office. Public figures point the same way:

- A German Economic Institute study found that of 575 services due online by the end of 2022, only 166 were available everywhere in the country.

- A bidt institute study notes that online services largely still sit on top of analogue processes.

- Germany scored 78.1 in the 2026 EU Digital Decade citizen-services index, against an EU average of 84.6 (EU Digital Decade 2026 Germany report).

- The pitch adds staff shortages and tight public budgets, which limit what offices can build themselves.

The problem we are tackling is therefore twofold: faster and clearer applications for students, and a way for diverse offices to run a rules-based process without building software from scratch.

## Customers and jobs to be done

The buyer is the office; the daily users are applicants and caseworkers. We start with the Auslands-BAföG applicant and caseworker, and sell to the office that runs the process.

| **Role**          | **Who**                                                                                      | **Job to be done**                                                                                                                                    | **Evidence**                                                              |
|-------------------|----------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------|
| Student applicant | A student applying for funding to study or intern abroad, often starting within a few months | When I apply, I want to know within minutes what is missing and what I will likely get, so I can fix it before submitting and plan my flat and flight | Team's and friends' experience                                            |
| Parent            | A parent who must provide income documents                                                   | When my child applies, I want one clear task with my own link, so I do not need an account or see the rest of the application                         | Team's and friends' experience                                            |
| Caseworker        | A BAföG caseworker who decides each case                                                     | When a case reaches me, I want it already checked and its fields read, so I spend my time on the decision                                             | Interview with Nina H.: wrong and surplus uploads, paper handling         |
| Process designer  | Office staff who own how the process runs, not IT specialists                                | When rules or forms change, I want to change the process myself and test it, so I do not need an IT project or a vendor                               | Pitch: every office should build its own process                          |
| Buyer             | A head of digitalisation or the Office for Digital Affairs, with the mayor deciding          | When I choose a tool, I want proven results and no lock-in, so I can justify the purchase                                                             | Interview with Michael B.: digital office recommends, mayor decides       |
| Oversight         | A federal or state body responsible for how the same service runs across offices             | When offices run the same service differently, I want to compare them, so I can see where to harmonise                                                | Pitch; Nina H.'s wish for central, uniform management points the same way |

### Primary customer

The primary customer is a BAföG office, represented in our research by Nina H. Its trigger is an application that arrives incomplete: the caseworker must request documents, wait for the reply and check again. Its constraints are the existing e-file and case software, short staffing and a slow decision path. Success to the office is fewer rounds of "documents missing", complete cases at first check and no need to replace systems it already has.

## Current alternatives and competition

Offices today combine paper, an e-file and legacy case software, and no alternative lets an office build and test its own rules-based process. That gap is where DigiEurope positions itself.

| **Alternative**                                                               | **How offices use it**                                                     | **Where it falls short**                                                                                | **Evidence**                     |
|-------------------------------------------------------------------------------|----------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------|----------------------------------|
| Paper folders plus e-file                                                     | Online applications are printed and filed; the e-file is used for browsing | Gaps are found late, and every file is checked by hand                                                  | Interview with Nina H.           |
| Document system and case software (for example Inaio and Colibri in Freiburg) | Store correspondence and create contracts                                  | A document can go to only one person at a time; scanned documents pass through many offices             | Interview with Michael B.        |
| Official online portal                                                        | Delivers the application to the office                                     | Delivers files as they are, without checking them                                                       | Team's and friends' experience   |
| General workflow tools (Power Automate, Make)                                 | Automate data transfer between systems                                     | Not built for applying the law to a case; not tailored to government steps or EU hosting and compliance | Competitive analysis (see pitch) |
| IT consultancies and custom builds per municipality (for example Accenture)   | A project and vendor for each office                                       | A separate IT project per office, which small offices cannot afford                                     | Competitive analysis (see pitch) |

### How DigiEurope differs

- It is tailored to government work: it applies rules to a case instead of moving data.

- Data stays in Europe and the product follows EU regulations.

- Each office keeps sovereignty over its own process and documentation, while a shared catalogue lets offices compare and, over time, standardise.

- The caseworker always decides: checks are fixed rules and AI only reads documents and drafts text.

Against Accenture, Power Automate and Make, DigiEurope is the only option that builds the law into the process: rules with versions and approvals are built in, caseworkers build the process themselves, and process templates are shared across offices.

## Market and business case

In the base case, saving one hour per case, a third of the three hours a case takes today, Auslands-BAföG alone saves about €2.1M a year, or 20 full-time posts, and the same approach extends to other benefits. The figures are team estimates built on public case counts; the base case saves 33%, with a range of 20 to 50%.

| **Market**                  | **Cases a year** | **Caseworker hours today** | **Cost today** | **Saved at 20%** | **Saved at 33% (base)** | **Saved at 50%** |
|-----------------------------|------------------|----------------------------|----------------|------------------|-------------------------|------------------|
| Auslands-BAföG (beachhead)  | 30,824           | 92,472 h (59 FTE)          | €6.2M          | €1.2M            | €2.1M (20 FTE)          | €3.1M            |
| All domestic BAföG          | 570,000          | 539,000 h (345 FTE)        | €36.1M         | €7.2M            | €12.0M (115 FTE)        | €18.1M           |
| Wohngeld (expansion, rough) | 1.3M             | 1.93M h (1,235 FTE)        | €129M          | €26M             | €43M (412 FTE)          | €65M             |

The three rows are internally consistent: each assumes €67 per caseworker hour and about 1,562 hours per full-time post, and each saving is the share applied to cost today. For Auslands-BAföG the 33% base case equals one hour saved out of three hours per case.

### What this means for the market

- **Beachhead.** Auslands-BAföG is the smallest of the three but the most work per case, at about 3 hours against 0.95 for all domestic BAföG in these figures.

- **Expansion.** The process catalogue is designed to carry the same approach to domestic BAföG and later to Wohngeld, whose figures are rough estimates.

- **Buyer logic.** The team's feedback was to frame the case around how government saves cost. The business case is the €2.1M a year saved in caseworker time, and the licence stays below the savings.

The office that runs the process pays from its administration budget. Michael B. described the path as a recommendation from the Office for Digital Affairs followed by a mayor's decision, so we address both the digital office and the decision-maker.

**Business model.** Offices pay a yearly licence per process, which covers EU hosting, rule updates and support, plus a one-off onboarding fee for mapping the first process. State bodies can buy for all their offices at once. Price points are set and validated in the pilot.

## Market requirements

The market needs ten things from a product in this space, and four constraints it must respect. Requirements describe needs, not features; the PRD turns them into scope.

| **ID** | **Market requirement**                                                                                           | **Priority** | **Basis**                                                                                                                       |
|--------|------------------------------------------------------------------------------------------------------------------|--------------|---------------------------------------------------------------------------------------------------------------------------------|
| MR-1   | Applicants learn within minutes what is missing, in plain language with the official source for each item        | Must         | Team's and friends' experience; Nina H. confirms wrong and surplus uploads                                                      |
| MR-2   | Applicants see a non-binding estimate worded as "likely" and can track their case status                         | Must         | Team's and friends' experience: students book flats and flights without knowing the amount and want to know where a case stands |
| MR-3   | Parents can provide their documents without an account and without seeing the rest of the application            | Should       | Team's and friends' experience: missing parent documents are a typical gap                                                      |
| MR-4   | Caseworkers receive complete, checked cases with fields read from documents, and always make the decision        | Must         | Interview with Nina H.                                                                                                          |
| MR-5   | Every decision has an explanation for the applicant and a technical record for audits                            | Must         | Required for explainability                                                                                                     |
| MR-6   | Offices own their rules: written in plain language, versioned, tested and approved by a second person before use | Must         | Pitch; Michael B. notes rules rarely change because the law would have to change, so versioned rules matter when reforms come   |
| MR-7   | Offices can build and test their own process without an IT project or a vendor                                   | Must         | Pitch (core differentiator)                                                                                                     |
| MR-8   | The product works alongside existing e-file, case software and the official portal                               | Must         | Interviews with Michael B. and Nina H. describe existing systems that stay in place                                             |
| MR-9   | Offices can compare the same process and reuse a shared rule set, with central management                        | Should       | Nina H. wants central, uniform management; pitch oversight idea                                                                 |
| MR-10  | Offices see which missing items recur, so they can improve the application form                                  | Should       | Pitch                                                                                                                           |

### Constraints

- **No automated decisions.** A caseworker confirms every decision, so nothing is decided solely by a machine (GDPR Article 22).

- **AI Act classification.** Eligibility checks for student funding count as high-risk AI under the EU AI Act, because the high-risk list includes AI used by public authorities to evaluate eligibility for essential public benefits. The product is built for that case: the caseworker always decides, every rule is versioned and logged, and AI only reads documents and drafts text. A legal review precedes the pilot.

- **Data protection and hosting.** Real income and identity data needs a legal basis, retention rules, encryption and access control, and hosting in the EU. These are part of the pilot; the demo holds only sample data.

- **Language and access.** German and English, plain language, mobile friendly and accessible (BITV 2.0).

## Success criteria

The One Metric That Matters is the **national caseworker cost saved per year**: €2.1M for Auslands-BAföG at one hour saved per case. It is driven by complete applications at the first check and fewer "documents missing" rounds, which cut days to decision and caseworker hours.

It is actionable rather than a vanity number. Downloads or sign-ups would say nothing about whether offices save time. First-check completeness is the lead indicator: in the demo data about one in three applications is complete at first check, and the pilot measures the real baseline.

| **Measure**                                   | **Type**                | **How it is measured**                                                              | **Target**                                                 |
|-----------------------------------------------|-------------------------|-------------------------------------------------------------------------------------|------------------------------------------------------------|
| Caseworker cost saved per year                | One metric that matters | Hours saved per case against the baseline, times cases per year, times €67 per hour | €2.1M a year for Auslands-BAföG at one hour saved per case |
| Share of applications complete at first check | Lead indicator          | Applications with no missing item at the first check, divided by all applications   | Set with the pilot office after measuring its baseline     |
| "Documents missing" rounds per case           | Process                 | Count of request letters per case                                                   | Set with the pilot office                                  |
| Days from submission to decision              | Outcome                 | Date of decision minus date of submission                                           | Set with the pilot office                                  |
| Estimate within range                         | Trust                   | Share of students whose later decision falls within the shown estimate              | Set with the pilot office                                  |
| Caseworker hours per case                     | Business                | Time recorded per case against today's 3 hours in the Auslands-BAföG business case  | One hour saved per case (33%)                              |

Targets for the supporting measures are set with the pilot office after its baseline is measured.

## Risks and assumptions

The biggest risk is slow adoption, not technology. The design question our interviews raise is the tension between central and local: Nina H. wants one central standard, while our core feature lets every office build its own process.

### The central-versus-local tension

Nina H., who likes the demo, believes such software should be managed centrally and be the same for all offices. The pitch makes a complementary bet: municipalities are very diverse, so each office should build its own process. The product combines both: shared federal rules (BAföG is federal law), a central process catalogue and a harmony score against a reference model, with only local settings, forms and workflow left to the office. The pilot confirms with Nina H.'s office whether she means one central product, one central rule set or one central operator.

### Risks

| **Risk**                          | **Why it matters**                                                                                                            | **Mitigation or next step**                                                                                                     |
|-----------------------------------|-------------------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------------------|
| Slow, top-down adoption           | The digital office recommends and the mayor decides; Michael B. likes the demo but asks how to incorporate it into government | Pitch the digital office and the decision-maker, not only staff; design the pilot for that path                                 |
| Long public procurement           | Tenders can take months before any contract                                                                                   | Start with a small, time-limited pilot, then use the result for the tender                                                      |
| Existing systems stay             | Inaio, Colibri and the E-Akte are already in place                                                                            | Sit on top of current systems instead of replacing them                                                                         |
| Legal and AI rules                | Benefit eligibility counts as high-risk AI under the EU AI Act; GDPR applies                                                  | The caseworker always decides; every rule is versioned and logged; EU hosting; legal review before the pilot                    |
| Staff resistance and paper habits | Nina H. said she likes paperwork, and the e-file is used only for browsing                                                    | Champions inside the office; staff build their own process; show that pre-checked cases save time                               |
| Rule changes after reforms        | BAföG amounts change with reforms                                                                                             | Rules carry a version and an approval, so the office can see and re-approve changes; the shared federal rule set needs an owner |
| Estimate read as a promise        | Students may plan flights and flats on it                                                                                     | Word it as "likely", show the reasoning and a range                                                                             |
| Messy real documents              | The prototype reads only its own sample documents                                                                             | A real system needs an extraction service, human review of low-confidence fields and an error target                            |

### Assumptions to test

1.  **Most first-check gaps are visible in the uploads.** Test with a set of sample documents containing the typical errors and check that the rules catch them.

2.  **Caseworkers will use pre-checked cases if they fit existing software.** Test with caseworkers in the pilot.

3.  **Offices will pay for measurable results.** Test in the pilot: how was your last digital service bought, how long did it take and who paid?

4.  **A shared rule set with local variants satisfies the wish for central management.** Test with Nina H.'s office and one more office.
