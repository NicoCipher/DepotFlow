-- Correct PostgreSQL 17's grouped outer-reference error on return saves.
-- Apply after candidate-customer-empty-intake.sql. No business records are modified.
begin;
set local lock_timeout='5s';
set local statement_timeout='45s';
do $hotfix$
declare
  source text := pg_get_functiondef('private.record_customer_empty_intake(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb)'::regprocedure);
  broken constant text := $broken$  if exists(
    select from jsonb_array_elements(p_credits) x
    where (x->>'fromFullSets')::integer>0
    group by x->>'brewery'
    having sum((x->>'fromFullSets')::integer)>24*coalesce((select sum((fc->>'quantity')::integer)
             from jsonb_array_elements(p_complete) fc where fc->>'brewery'=x->>'brewery'),0)
  ) then raise exception 'More bottles were credited than the complete sets can hold' using errcode='22023'; end if;$broken$;
  corrected constant text := $corrected$  if exists(
    select 1
    from (
      select credit->>'brewery' as brewery, sum((credit->>'fromFullSets')::integer) as bottles
      from jsonb_array_elements(p_credits) c(credit)
      where (credit->>'fromFullSets')::integer>0
      group by credit->>'brewery'
    ) credited
    left join (
      select complete_set->>'brewery' as brewery, sum((complete_set->>'quantity')::integer) as sets
      from jsonb_array_elements(p_complete) f(complete_set)
      group by complete_set->>'brewery'
    ) available on available.brewery=credited.brewery
    where credited.bottles>24*coalesce(available.sets,0)
  ) then raise exception 'More bottles were credited than the complete sets can hold' using errcode='22023'; end if;$corrected$;
begin
  if cardinality(string_to_array(source,broken))<>2 then
    raise exception 'Expected the exact released empty-intake validation block';
  end if;
  execute replace(source,broken,corrected);
end;
$hotfix$;
commit;
