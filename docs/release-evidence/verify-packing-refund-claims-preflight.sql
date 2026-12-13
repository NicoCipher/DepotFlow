-- Preflight evidence only. Not a migration or permission to use production.
-- Execute only on the disposable fixture, or on a separately approved exact
-- environment. The report exposes no business IDs or payment references.
begin isolation level repeatable read read only;
set local lock_timeout='1s';
set local statement_timeout='3s';
set local search_path=pg_catalog;

with source as (
  select oid from pg_catalog.pg_class
  where oid='private.deposit_refund_payout_receipts'::regclass
), cash_and_transfers as (
  select business_id, method, transfer_reference,
    upper(btrim(transfer_reference) collate "C") normalized
  from private.deposit_refund_payout_receipts
), duplicate_groups as (
  select business_id, normalized
  from cash_and_transfers
  where transfer_reference is not null
  group by business_id, normalized
  having count(*)>1
), refund_index as (
  select exists (
    select 1
    from pg_catalog.pg_index i join source s on s.oid=i.indrelid
    join pg_catalog.pg_attribute a on a.attrelid=s.oid and a.attnum=i.indkey[0]
    join pg_catalog.pg_attribute b on b.attrelid=s.oid and b.attnum=i.indkey[1]
    where i.indexrelid=to_regclass('private.deposit_refund_transfer_once')
      and i.indisunique and i.indisready and i.indisvalid and i.indnkeyatts=2
      and a.attname='business_id' and b.attname='transfer_reference'
      and pg_catalog.pg_get_expr(i.indpred,i.indrelid)='(transfer_reference IS NOT NULL)'
  ) AS valid
), claims_objects as (
  select to_regclass('private.depot_refund_transfer_claims') is not null
    or to_regclass('private.packing_refund_paid') is not null
    or exists (
      select 1 from pg_catalog.pg_trigger t join source s on s.oid=t.tgrelid
      where not t.tgisinternal and t.tgname='claim_ordinary_refund_transfer'
    ) as present
), data_quality as (
  select count(*) filter(where transfer_reference is not null) as existing_claims,
    count(*) filter(where
      method is null or method not in ('cash','transfer')
      or (method='transfer') is distinct from (transfer_reference is not null)
      or (transfer_reference is not null and
          (transfer_reference collate "C" !~ '^[A-Z0-9][A-Z0-9._/-]{2,79}$'
          or transfer_reference is distinct from normalized))
    ) as suspect_rows
  from cash_and_transfers
), write_locks as (
  select count(*) as observed
  from pg_catalog.pg_locks l join source s on s.oid=l.relation
  where l.database=(select oid from pg_catalog.pg_database where datname=current_database())
    and l.locktype='relation' and l.granted and l.pid is distinct from pg_backend_pid()
    and l.mode in ('RowExclusiveLock','ShareRowExclusiveLock','ShareUpdateExclusiveLock',
      'ShareLock','ExclusiveLock','AccessExclusiveLock')
), findings as (
  select idx.valid, obj.present, quality.existing_claims, quality.suspect_rows,
    (select count(*) from duplicate_groups) as duplicates, activity.observed
  from refund_index idx cross join claims_objects obj
  cross join data_quality quality cross join write_locks activity
)
select jsonb_build_object(
  'state', case when present then 'already_present_or_partial'
    when not valid then 'index_drift'
    when suspect_rows>0 or duplicates>0 then 'historical_data_conflict'
    when observed>0 then 'observed_write_activity'
    else 'preflight_clear_not_authorized' end,
  'existingReferenceCount',existing_claims,
  'suspectReferenceRows',suspect_rows,
  'duplicateNormalizedReferenceGroups',duplicates,
  'ordinaryIndexMatches',valid,
  'candidateObjectsPresent',present,
  'observedRelationLocks',observed
) as preflight from findings;
commit;
