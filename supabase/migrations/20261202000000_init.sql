-- DigiEurope: first schema, mirroring the prototype's JSON store (apps/api/src/store.ts).
-- Not used by the demo yet. Principles:
--   * Every row belongs to an office: the oversight area compares offices, so the data is multi-office from the start.
--   * Columns for what is filtered, joined or constrained; jsonb for nested domain objects whose shape is owned by
--     packages/shared (student, stay, rule checks, process graphs, audit records). The TypeScript types stay the contract.
--   * Versioned things (rules, processes, message templates) are one row per version with a status, instead of
--     the store's { live, draft, history } objects. At most one live and one draft per item, enforced by indexes.
--   * The two-person rule (approver differs from author) is enforced in the database as well as in the API.
--   * Built-in rules, templates and the catalogue stay in code; only office-specific data lives here.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- enums

create type case_status      as enum ('draft', 'submitted', 'in_review', 'info_requested', 'approved', 'rejected');
create type version_status   as enum ('draft', 'live', 'superseded');
create type extraction_method as enum ('builtin', 'ai', 'ocr_rules', 'external');
create type proposal_status  as enum ('draft', 'submitted', 'accepted', 'rejected');

-- ---------------------------------------------------------------- offices and people

create table offices (
  id                  uuid primary key default gen_random_uuid(),
  slug                text not null unique,                      -- e.g. 'musterstadt'
  name                text not null,
  languages           text[] not null default '{de,en}',
  accepted_file_types text[] not null default '{application/pdf}',
  sla_days            int not null default 5 check (sla_days > 0),
  workflow            text[] not null default '{received,checked,in_review,decided}',
  default_method      extraction_method not null default 'builtin',
  assignment          jsonb,                                     -- OfficeAssignment: letter ranges and substitutes
  is_demo             boolean not null default false,            -- seeded comparison offices
  created_at          timestamptz not null default now()
);

create table staff (
  id                    uuid primary key default gen_random_uuid(),
  office_id             uuid references offices(id) on delete cascade,  -- null only for oversight accounts
  auth_user_id          uuid unique references auth.users(id) on delete set null, -- replaces the store's sessions
  legacy_id             text unique,                                     -- 's-kaya' etc., for migrating store.json
  name                  text not null,
  title                 text not null,
  is_admin              boolean not null default false,
  can_build             boolean not null default false,
  is_caseworker         boolean not null default false,
  can_approve_templates boolean not null default false,
  is_oversight          boolean not null default false,
  created_at            timestamptz not null default now(),
  check (is_oversight = (office_id is null))   -- oversight works in no office; everyone else in exactly one
);

-- ---------------------------------------------------------------- cases

create table reference_counters (
  office_id uuid not null references offices(id) on delete cascade,
  year      int  not null,
  seq       int  not null default 0,
  primary key (office_id, year)
);

-- Atomic replacement for Store.nextReference: next_reference(office, 'BAF', 2026) -> 'BAF-2026-00042'.
create function next_reference(p_office uuid, p_prefix text, p_year int) returns text
language sql as $$
  insert into reference_counters (office_id, year, seq) values (p_office, p_year, 1)
  on conflict (office_id, year) do update set seq = reference_counters.seq + 1
  returning p_prefix || '-' || p_year || '-' || lpad(seq::text, 5, '0');
$$;

create table applications (
  id                uuid primary key default gen_random_uuid(),
  office_id         uuid not null references offices(id) on delete cascade,
  reference         text not null,
  status            case_status not null default 'draft',
  language          text not null check (language in ('de', 'en')),
  source            text not null check (source in ('web', 'portal')),
  student           jsonb not null,   -- StudentInfo
  stay              jsonb not null,   -- StayInfo
  parents           jsonb not null,   -- ParentInfo
  info              jsonb not null default '{}',  -- answers to the process's custom questions
  student_last_name text generated always as (student->>'lastName') stored,  -- used by the assignment table
  assigned_to       uuid references staff(id) on delete set null,
  assigned_via      text check (assigned_via in ('range', 'substitute', 'fallback', 'manual')),
  assigned_at       timestamptz,
  assigned_team     text,
  first_findings    text[] not null default '{}',  -- feeds the office insights
  office_message    text,
  flow              jsonb,            -- FlowState: where the process is for this case
  agent             jsonb,            -- AgentState
  randoms           jsonb not null default '{}',
  created_at        timestamptz not null default now(),
  submitted_at      timestamptz,
  updated_at        timestamptz not null default now(),
  unique (office_id, reference)
);
create index applications_office_status on applications (office_id, status);
create index applications_assigned_to   on applications (assigned_to) where assigned_to is not null;
create unique index applications_reference_ci on applications (office_id, lower(reference));

-- Application.history
create table case_events (
  id             bigint generated always as identity primary key,
  application_id uuid not null references applications(id) on delete cascade,
  at             timestamptz not null default now(),
  kind           text not null,   -- HistoryEntry.kind
  text           text
);
create index case_events_application on case_events (application_id, at);

-- Application.outbox
create table case_messages (
  id             uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications(id) on delete cascade,
  recipient      text not null check (recipient in ('student', 'parents', 'office')),
  subject        text not null,
  body           text not null,
  ai_draft       boolean not null default false,
  node_id        text not null,
  at             timestamptz not null default now()
);
create index case_messages_application on case_messages (application_id, at);

-- Application.integrations: calls to connected systems made by the process
create table case_integration_calls (
  id             bigint generated always as identity primary key,
  application_id uuid not null references applications(id) on delete cascade,
  node_id        text not null,
  system         text not null,
  action         text not null,
  request        jsonb not null,
  response       jsonb not null,
  at             timestamptz not null default now()
);
create index case_integration_calls_application on case_integration_calls (application_id, at);

-- Application.decision. The audit record is frozen at decision time and never updated afterwards.
create table decisions (
  application_id uuid primary key references applications(id) on delete cascade,
  outcome        text not null check (outcome in ('approved', 'rejected')),
  monthly_amount numeric(10, 2) not null,
  note           text not null check (length(trim(note)) > 0),  -- no decision without an explanation
  decided_by     uuid not null references staff(id),
  decided_at     timestamptz not null default now(),
  audit          jsonb                                         -- AuditRecord
);

-- Uploaded files: metadata here, bytes in the private storage bucket 'documents'
create table documents (
  id             uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications(id) on delete cascade,
  kind           text not null,     -- DocumentKind: core kinds or 'tpl-…' from accepted proposals
  filename       text not null,
  mime_type      text not null,
  size           bigint not null check (size >= 0),
  storage_path   text not null unique,   -- '<office_id>/<application_id>/<document id>'
  uploaded_by    text not null check (uploaded_by in ('student', 'parent', 'portal')),
  uploaded_at    timestamptz not null default now(),
  extraction     jsonb not null,    -- Extraction: fields, signatures, confidence, engine
  needs_review   boolean generated always as (coalesce((extraction->>'needsReview')::boolean, false)) stored
);
create index documents_application on documents (application_id);

-- Links for parents to upload without an account. Only a hash is stored, so a leaked table leaks no links.
create table parent_tokens (
  token_hash     text primary key,  -- sha256 of the token
  application_id uuid not null unique references applications(id) on delete cascade,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz
);

-- ---------------------------------------------------------------- versioned office content

-- One row per office and rule id; carries what is not versioned.
create table rules (
  office_id uuid not null references offices(id) on delete cascade,
  rule_id   text not null,
  scope     text not null check (scope in ('federal', 'office')),
  paused    boolean not null default false,
  primary key (office_id, rule_id)
);

create table rule_versions (
  id          uuid primary key default gen_random_uuid(),
  office_id   uuid not null,
  rule_id     text not null,
  version     int  not null,
  status      version_status not null,
  definition  jsonb not null,   -- Rule: plain text, check, tests, fix
  author      text not null,    -- free text: may be 'KI-Assistent (angefragt von …)'
  created_at  timestamptz not null default now(),
  approved_by uuid references staff(id),
  approved_at timestamptz,
  foreign key (office_id, rule_id) references rules(office_id, rule_id) on delete cascade,
  unique (office_id, rule_id, version),
  check (status = 'draft' or approved_by is not null)
);
create unique index rule_versions_one_live  on rule_versions (office_id, rule_id) where status = 'live';
create unique index rule_versions_one_draft on rule_versions (office_id, rule_id) where status = 'draft';

create table process_versions (
  id          uuid primary key default gen_random_uuid(),
  office_id   uuid not null references offices(id) on delete cascade,
  category    text not null,    -- catalogue id, e.g. 'bafoeg.abroad'
  version     int  not null,
  status      version_status not null,
  definition  jsonb not null,   -- ProcessDef: nodes, edges, inputs, tests
  change_note text,
  updated_by  text not null,
  updated_at  timestamptz not null default now(),
  unique (office_id, category, version)
);
create unique index process_versions_one_live  on process_versions (office_id, category) where status = 'live';
create unique index process_versions_one_draft on process_versions (office_id, category) where status = 'draft';

create table message_template_versions (
  id          uuid primary key default gen_random_uuid(),
  office_id   uuid not null references offices(id) on delete cascade,
  template_id text not null,
  version     int  not null,
  status      version_status not null,
  definition  jsonb not null,   -- MessageTemplate: bilingual subject and body
  author      text not null,
  created_at  timestamptz not null default now(),
  approved_by uuid references staff(id),
  approved_at timestamptz,
  unique (office_id, template_id, version),
  check (status = 'draft' or approved_by is not null)
);
create unique index message_versions_one_live  on message_template_versions (office_id, template_id) where status = 'live';
create unique index message_versions_one_draft on message_template_versions (office_id, template_id) where status = 'draft';

-- Two-person rule: whoever approves a version did not write it.
create function check_two_person() returns trigger language plpgsql as $$
begin
  if new.approved_by is not null and exists (
    select 1 from staff s where s.id = new.approved_by and s.name = new.author
  ) then
    raise exception 'Approver must be a different person than the author';
  end if;
  return new;
end $$;
create trigger rule_versions_two_person    before insert or update on rule_versions             for each row execute function check_two_person();
create trigger message_versions_two_person before insert or update on message_template_versions for each row execute function check_two_person();

-- ---------------------------------------------------------------- templates and reading documents

-- Templates accepted from proposals. Built-in templates stay in packages/shared.
create table document_templates (
  id          text primary key,            -- 'tpl-…'
  office_id   uuid not null references offices(id) on delete cascade,
  definition  jsonb not null,              -- DocumentTemplate
  created_at  timestamptz not null default now()
);

create table template_proposals (
  id            uuid primary key default gen_random_uuid(),
  office_id     uuid not null references offices(id) on delete cascade,
  status        proposal_status not null default 'draft',
  definition    jsonb not null,             -- name, title, purpose, fields, signatures
  sample_filename text,
  proposed_by   uuid not null references staff(id),
  proposed_at   timestamptz not null default now(),
  decided_by    uuid references staff(id),
  decided_at    timestamptz,
  decision_note text,
  template_id   text references document_templates(id)
);

-- OfficeConfig.templateChecks: only confirmed templates can be required by a process
create table template_checks (
  office_id    uuid not null references offices(id) on delete cascade,
  template_id  text not null,               -- built-in id or 'tpl-…'
  confirmed_by uuid not null references staff(id),
  confirmed_at timestamptz not null default now(),
  primary key (office_id, template_id)
);

-- OfficeConfig.templateLog
create table template_events (
  id          bigint generated always as identity primary key,
  office_id   uuid not null references offices(id) on delete cascade,
  template_id text not null,
  by          text not null,
  text        text not null,
  at          timestamptz not null default now()
);

-- OfficeConfig.extraction and OfficeConfig.expectedInputs, per document kind
create table document_kind_settings (
  office_id       uuid not null references offices(id) on delete cascade,
  document_kind   text not null,
  method          extraction_method,
  min_confidence  numeric(3, 2) check (min_confidence between 0 and 1),
  expected_fields text[],
  inputs_confirmed_at timestamptz,
  primary key (office_id, document_kind)
);

-- ---------------------------------------------------------------- connected systems

create table connections (
  office_id    uuid not null references offices(id) on delete cascade,
  system       text not null,     -- CONNECTORS id
  enabled      boolean not null default true,
  mode         text not null default 'sandbox' check (mode in ('sandbox', 'live')),
  last_test_at timestamptz,
  last_test_by text,
  last_test_ok boolean,
  primary key (office_id, system)
);

-- ---------------------------------------------------------------- housekeeping

create function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger applications_touch before update on applications for each row execute function touch_updated_at();

-- Row level security on everything. The API connects with the service role key, which bypasses RLS,
-- so no policies are needed yet. Without policies, the anon and authenticated keys see nothing.
-- Add policies (office_id = the caller's office) before anything talks to the database from the browser.
do $$
declare t text;
begin
  foreach t in array array[
    'offices', 'staff', 'reference_counters', 'applications', 'case_events', 'case_messages', 'case_integration_calls',
    'decisions', 'documents', 'parent_tokens', 'rules', 'rule_versions', 'process_versions', 'message_template_versions',
    'document_templates', 'template_proposals', 'template_checks', 'template_events', 'document_kind_settings', 'connections'
  ] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Private bucket for uploaded documents
insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
on conflict (id) do nothing;
