import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { Store } from "./store.js";
import { checkSupabase, supabase } from "./supabase.js";

/**
 * `npm run db:seed -w @digieurope/api`: copies the demo's JSON store into Supabase.
 *
 * The JSON store stays the source of truth. Each run replaces this office's data in Supabase with what is
 * in store.json, so it can be run again whenever the demo data changed. Staff rows are updated in place,
 * never deleted, so links to login accounts (staff.auth_user_id) survive a reseed.
 * Not copied: staff sessions (logins move to Supabase Auth) and the demo clock.
 */
const OFFICE_SLUG = "musterstadt";

const status = await checkSupabase();
if (status.state !== "connected" || !status.schema) {
  console.error(`Supabase not ready: ${JSON.stringify(status)}`);
  process.exit(1);
}
const db = supabase()!;
const store = new Store(resolve(process.env.DATA_DIR ?? "data"));
if (store.isNew) {
  console.error("No store.json found: start the demo once so it seeds its data, then run this again.");
  process.exit(1);
}

/** Runs a query and stops on the first error, naming the step. */
async function run<T>(step: string, q: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) {
    console.error(`${step}: ${error.message}`);
    process.exit(1);
  }
  return data;
}

/** Inserts in chunks, so large tables stay under the request size limit. */
async function insert(table: string, rows: object[]) {
  for (let i = 0; i < rows.length; i += 500) await run(`insert ${table}`, db.from(table).insert(rows.slice(i, i + 500)));
  console.log(`  ${table}: ${rows.length}`);
}

// ---- office
const config = store.config();
const [office] = (await run(
  "office",
  db
    .from("offices")
    .upsert(
      {
        slug: OFFICE_SLUG,
        name: config.name,
        languages: config.languages,
        accepted_file_types: config.acceptedFileTypes,
        sla_days: config.slaDays,
        workflow: config.workflow,
        default_method: config.defaultMethod,
        assignment: store.assignment(),
      },
      { onConflict: "slug" },
    )
    .select("id"),
))!;
const officeId: string = office.id;
console.log(`Office ${config.name} (${officeId})`);

// ---- clear this office's data (staff excepted). Cases cascade to their events, messages, decisions and documents.
for (const table of ["applications", "rules", "process_versions", "message_template_versions", "template_proposals", "document_templates", "template_checks", "template_events", "document_kind_settings", "connections", "reference_counters"])
  await run(`clear ${table}`, db.from(table).delete().eq("office_id", officeId));

// ---- staff: upsert by the demo id, so their uuids stay the same between runs
const staffRows = (await run(
  "staff",
  db
    .from("staff")
    .upsert(
      store.staff().map((m) => ({
        legacy_id: m.id,
        office_id: m.isOversight ? null : officeId,
        name: m.name,
        title: m.title,
        is_admin: m.isAdmin,
        can_build: m.canBuild,
        is_caseworker: !!m.isCaseworker,
        can_approve_templates: !!m.canApproveTemplates,
        is_oversight: !!m.isOversight,
      })),
      { onConflict: "legacy_id" },
    )
    .select("id, legacy_id"),
))!;
const staffId = new Map(staffRows.map((s: { id: string; legacy_id: string }) => [s.legacy_id, s.id]));
console.log(`  staff: ${staffRows.length}`);

// ---- cases
const apps = store.list();
await insert(
  "applications",
  apps.map((a) => ({
    id: a.id,
    office_id: officeId,
    reference: a.reference,
    status: a.status,
    language: a.language,
    source: a.source,
    student: a.student,
    stay: a.stay,
    parents: a.parents,
    info: a.info ?? {},
    assigned_to: a.assignedTo ? (staffId.get(a.assignedTo.id) ?? null) : null,
    assigned_via: a.assignedTo?.via ?? null,
    assigned_at: a.assignedTo?.at ?? null,
    assigned_team: a.assignedTeam ?? null,
    first_findings: a.firstFindings ?? [],
    office_message: a.officeMessage ?? null,
    flow: a.flow ?? null,
    agent: a.agent ?? null,
    randoms: a.randoms ?? {},
    created_at: a.createdAt,
    submitted_at: a.submittedAt ?? null,
    updated_at: a.updatedAt,
  })),
);
await insert("case_events", apps.flatMap((a) => a.history.map((h) => ({ application_id: a.id, at: h.at, kind: h.kind, text: h.text ?? null }))));
await insert(
  "case_messages",
  apps.flatMap((a) => (a.outbox ?? []).map((m) => ({ id: m.id, application_id: a.id, recipient: m.to, subject: m.subject, body: m.body, ai_draft: m.aiDraft, node_id: m.nodeId, at: m.at }))),
);
await insert(
  "case_integration_calls",
  apps.flatMap((a) => (a.integrations ?? []).map((c) => ({ application_id: a.id, node_id: c.nodeId, system: c.system, action: c.action, request: c.request, response: c.response, at: c.at }))),
);
await insert(
  "decisions",
  apps.flatMap((a) =>
    a.decision
      ? [{ application_id: a.id, outcome: a.decision.outcome, monthly_amount: a.decision.monthlyAmount, note: a.decision.note, decided_by: a.decision.decidedBy, decided_at: a.decision.decidedAt, audit: a.decision.audit ?? null }]
      : [],
  ),
);
await insert(
  "parent_tokens",
  apps.flatMap((a) => {
    const token = store.parentTokenFor(a.id);
    return token ? [{ token_hash: createHash("sha256").update(token).digest("hex"), application_id: a.id }] : [];
  }),
);

// Reference counters: the highest number used per year, so new references continue after the demo's.
const counters = new Map<number, number>();
for (const a of apps) {
  const m = /-(\d{4})-(\d+)$/.exec(a.reference);
  if (m) counters.set(Number(m[1]), Math.max(counters.get(Number(m[1])) ?? 0, Number(m[2])));
}
await insert("reference_counters", [...counters].map(([year, seq]) => ({ office_id: officeId, year, seq })));

// ---- documents: files into the private bucket, details into the table
const docs = apps.flatMap((a) => a.documents.map((d) => ({ app: a, doc: d })));
const docRows = [];
let missing = 0;
for (const { app, doc } of docs) {
  const file = store.readDocument(doc.id);
  if (!file) {
    missing++;
    continue;
  }
  const path = `${officeId}/${app.id}/${doc.id}`;
  await run(`upload ${doc.filename}`, db.storage.from("documents").upload(path, file.content, { contentType: doc.mimeType, upsert: true }));
  docRows.push({ id: doc.id, application_id: app.id, kind: doc.kind, filename: doc.filename, mime_type: doc.mimeType, size: doc.size, storage_path: path, uploaded_by: doc.uploadedBy, uploaded_at: doc.uploadedAt, extraction: doc.extraction });
}
await insert("documents", docRows);
if (missing) console.log(`  (${missing} documents skipped: file not found in uploads)`);

// ---- rules and their versions
const rules = store.rules();
await insert(
  "rules",
  Object.entries(rules).map(([id, r]) => ({ office_id: officeId, rule_id: id, scope: (r.live ?? r.draft)?.rule.scope ?? "office", paused: r.paused })),
);
await insert(
  "rule_versions",
  Object.entries(rules).flatMap(([id, r]) =>
    (
      [
        ...r.history.map((v) => ["superseded", v] as const),
        ...(r.live ? [["live", r.live] as const] : []),
        ...(r.draft ? [["draft", r.draft] as const] : []),
      ]
    ).map(([status, v]) => ({ office_id: officeId, rule_id: id, version: v.rule.version, status, definition: v.rule, author: v.author, created_at: v.createdAt, approved_by: v.approvedBy ?? null, approved_at: v.approvedAt ?? null })),
  ),
);

// ---- processes, one per catalogue category
await insert(
  "process_versions",
  Object.entries(store.processes()).flatMap(([category, p]) =>
    (
      [
        ...p.history.map((d) => ["superseded", d] as const),
        ...(p.live ? [["live", p.live] as const] : []),
        ...(p.draft ? [["draft", p.draft] as const] : []),
      ]
    ).map(([status, d]) => ({ office_id: officeId, category, version: d.version, status, definition: d, change_note: d.changeNote ?? null, updated_by: d.updatedBy, updated_at: d.updatedAt })),
  ),
);

// ---- message templates
await insert(
  "message_template_versions",
  Object.entries(store.messages()).flatMap(([id, m]) =>
    (
      [
        ...m.history.map((v) => ["superseded", v] as const),
        ...(m.live ? [["live", m.live] as const] : []),
        ...(m.draft ? [["draft", m.draft] as const] : []),
      ]
    ).map(([status, v]) => ({ office_id: officeId, template_id: id, version: v.tpl.version, status, definition: v.tpl, author: v.author, created_at: v.createdAt, approved_by: v.approvedBy ?? null, approved_at: v.approvedAt ?? null })),
  ),
);

// ---- templates, proposals and how documents are read
await insert("document_templates", store.templates().map((t) => ({ id: t.id, office_id: officeId, definition: t })));
await insert(
  "template_proposals",
  store.proposals().map((p) => {
    const { id: _id, status, proposedBy, proposedAt, sampleFilename, decidedBy, decidedAt, decisionNote, templateId, ...definition } = p;
    return { office_id: officeId, status, definition, sample_filename: sampleFilename ?? null, proposed_by: proposedBy, proposed_at: proposedAt, decided_by: decidedBy ?? null, decided_at: decidedAt ?? null, decision_note: decisionNote ?? null, template_id: templateId ?? null };
  }),
);
await insert("template_checks", Object.entries(config.templateChecks).map(([id, c]) => ({ office_id: officeId, template_id: id, confirmed_by: c.confirmedBy, confirmed_at: c.confirmedAt })));
await insert("template_events", config.templateLog.map((e) => ({ office_id: officeId, template_id: e.templateId, by: e.by, text: e.text, at: e.at })));
const kinds = new Set([...Object.keys(config.extraction), ...Object.keys(config.expectedInputs)]);
await insert(
  "document_kind_settings",
  [...kinds].map((kind) => {
    const ex = config.extraction[kind];
    const inp = config.expectedInputs[kind];
    return { office_id: officeId, document_kind: kind, method: ex?.method ?? null, min_confidence: ex?.minConfidence ?? null, expected_fields: inp?.fields ?? null, inputs_confirmed_at: inp?.confirmedAt ?? null };
  }),
);

// ---- connected systems
await insert(
  "connections",
  Object.values(store.connections()).map((c) => ({ office_id: officeId, system: c.system, enabled: c.enabled, mode: c.mode, last_test_at: c.lastTest?.at ?? null, last_test_by: c.lastTest?.by ?? null, last_test_ok: c.lastTest?.ok ?? null })),
);

console.log("Done.");
