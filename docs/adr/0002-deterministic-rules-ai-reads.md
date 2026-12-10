# 2. Deterministic rules, AI only reads and helps write

Status: accepted

Applications are checked by fixed executable rules that the office writes in plain language, tests against sample cases and approves. AI may read documents into fields, translate and help draft rules, but is never part of the check and never decides. This keeps results explainable and repeatable, keeps the decision with a caseworker, and lets the federal rule set be shared between offices.

Legal context: eligibility checks for student funding count as high-risk under the EU AI Act, and GDPR Article 22 forbids decisions made solely by a machine. This design is built for that case: the caseworker confirms every decision, every rule is versioned and logged, and AI only reads documents and drafts text. A legal review precedes any pilot. See the [MRD](../MRD-DigiEurope.md), constraints.
