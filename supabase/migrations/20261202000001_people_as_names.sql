-- The app records who wrote, approved, decided or confirmed something by display name, and some sample
-- approvers are units rather than staff members ("Fachbereich Ausland (Muster)"). Store these as text, so
-- the audit trail stays readable even after a staff member is renamed or removed.

alter table rule_versions             drop constraint if exists rule_versions_approved_by_fkey;
alter table message_template_versions drop constraint if exists message_template_versions_approved_by_fkey;
alter table decisions                 drop constraint if exists decisions_decided_by_fkey;
alter table template_proposals        drop constraint if exists template_proposals_proposed_by_fkey;
alter table template_proposals        drop constraint if exists template_proposals_decided_by_fkey;
alter table template_checks           drop constraint if exists template_checks_confirmed_by_fkey;

alter table rule_versions             alter column approved_by  type text using approved_by::text;
alter table message_template_versions alter column approved_by  type text using approved_by::text;
alter table decisions                 alter column decided_by   type text using decided_by::text;
alter table template_proposals        alter column proposed_by  type text using proposed_by::text;
alter table template_proposals        alter column decided_by   type text using decided_by::text;
alter table template_checks           alter column confirmed_by type text using confirmed_by::text;

-- Two-person rule: a staff member may not approve a version they wrote themselves.
create or replace function check_two_person() returns trigger language plpgsql as $$
begin
  if new.approved_by is not null and new.approved_by = new.author
     and exists (select 1 from staff s where s.name = new.approved_by) then
    raise exception 'Approver must be a different person than the author';
  end if;
  return new;
end $$;
