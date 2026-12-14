-- Read-only evidence after staging; never enrolls a depot.
-- In an isolated, approved session set depotflow.packing_preflight_business
-- to the exact proposed UUID. No UUID or reference is emitted. If staged
-- tables are absent the query must fail, not guess prerequisites.
begin isolation level repeatable read read only;
set local lock_timeout='1s';
set local statement_timeout='3s';
set local search_path=pg_catalog;

with param as (
  select case when current_setting('depotflow.packing_preflight_business',true) collate "C"
   ~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
   then current_setting('depotflow.packing_preflight_business',true)::uuid end as id
), ordinary as (
  select oid from pg_class where oid='private.deposit_refund_payout_receipts'::regclass
), target as (
  select exists (select 1 from private.businesses b join param p on p.id=b.id
    where b.status='active' and b.legacy_singleton is null) as active_depot
), index_check as (
  select exists (
    select 1 from pg_index i join ordinary r on r.oid=i.indrelid
    join pg_attribute a on a.attrelid=r.oid and a.attnum=i.indkey[0]
    join pg_attribute b on b.attrelid=r.oid and b.attnum=i.indkey[1]
    where i.indexrelid=to_regclass('private.deposit_refund_transfer_once')
      and i.indisunique and i.indisready and i.indisvalid and i.indnkeyatts=2
      and a.attname='business_id' and b.attname='transfer_reference'
      and pg_get_expr(i.indpred,i.indrelid)='(transfer_reference IS NOT NULL)'
  ) as index_matches
), state_check as (
  select
    (select count(*) from private.packing_refund_claim_enrollment) as enrollments,
    exists (select 1 from private.packing_refund_claim_enrollment e join param p on p.id=e.business_id) as selected_enrolled,
    count(*) as bridge_triggers,
    coalesce(bool_or(t.tgenabled='O' and t.tgfoid=to_regprocedure('private.claim_depot_refund_transfer()')
       and t.tgqual is not null and position(quote_literal(p.id::text) in pg_get_triggerdef(t.oid))>0),false) as selected_predicate_seen
  from pg_trigger t join ordinary r on r.oid=t.tgrelid cross join param p
  where not t.tgisinternal and t.tgname='claim_ordinary_refund_transfer'
), scoped as materialized (
  select d.method, d.transfer_reference,
    upper(btrim(d.transfer_reference) collate "C") as normalized
  from private.deposit_refund_payout_receipts d join param p on p.id=d.business_id
), counts as (
  select count(*) filter(where transfer_reference is not null) as historical_references,
    count(*) filter(where method is null or method not in ('cash','transfer')
      or (method='transfer') is distinct from (transfer_reference is not null)
      or (transfer_reference is not null and
          (transfer_reference collate "C" !~ '^[A-Z0-9][A-Z0-9._/-]{2,79}$'
            or transfer_reference is distinct from normalized))) as suspect
  from scoped
), collisions as (
  select count(*) as duplicate_groups from (
    select normalized from scoped where transfer_reference is not null
      group by normalized having count(*)>1
  ) groups
), on_books as (
  select count(*) as claim_count from private.depot_refund_transfer_claims c join param p on p.id=c.business_id
), writer_locks as (
  select count(*) as observed from pg_locks l join ordinary r on r.oid=l.relation
  where l.database=(select oid from pg_database where datname=current_database())
    and l.locktype='relation' and l.granted and l.pid is distinct from pg_backend_pid()
    and l.mode in ('RowExclusiveLock','ShareRowExclusiveLock','ShareUpdateExclusiveLock',
      'ShareLock','ExclusiveLock','AccessExclusiveLock')
)
select jsonb_build_object('state', case
  when not tgt.active_depot then 'exact_active_depot_required'
  when not idx.index_matches then 'ordinary_index_drift'
  when c.suspect>0 or dup.duplicate_groups>0 then 'selected_history_conflict'
  when sc.enrollments>0 or sc.bridge_triggers>0 or ob.claim_count>0 then
    case when sc.enrollments=1 and sc.selected_enrolled and sc.bridge_triggers=1 and sc.selected_predicate_seen
      then 'already_enrolled_do_not_seed' else 'prior_or_inconsistent_scope' end
  when wl.observed>0 then 'ordinary_write_activity'
  else 'staged_clear_not_authorized' end,
  'selectedHistoricalReferences',c.historical_references,'selectedSuspectRows',c.suspect,
  'selectedDuplicateGroups',dup.duplicate_groups,'selectedClaimCount',ob.claim_count,
  'observedOrdinaryWriteLocks',wl.observed) as preflight
from target tgt cross join index_check idx cross join state_check sc
cross join counts c cross join collisions dup cross join on_books ob cross join writer_locks wl;
commit;
