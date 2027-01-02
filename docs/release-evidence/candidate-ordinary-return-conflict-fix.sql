-- Terminal stale/identity conflicts only; preserve all receipt, balance and stock rights.
begin;
set local lock_timeout='5s';
set local statement_timeout='20s';
do $fix$
declare
  target record;
  src text;
  before_acl text;
  before_definer bool;
  sut regprocedure;
begin
  for target in select * from (values
    ('private.record_customer_empty_intake(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb)','031ae84ac6686fe892a9e6d7fef94bbf','56090a1b12340d583259fab304292520','{postgres=X/postgres,authenticated=X/postgres}'),
    ('private.record_customer_empty_intake_by_agreement(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,text)','ad79e9426739b9750e60c74b08d3d2d0','eaa9b3d2eab8cf476b3cc4d6606e6c4c','{postgres=X/postgres,authenticated=X/postgres}'),
    ('private.record_customer_return_v2_with_crate(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,uuid,integer,integer)','8ecb8734189b8a3daae426b1a89606f3','840308a5d0dc859cb8eacb153cbd217f','{postgres=X/postgres}')
  ) as t(identity,old_hash,new_hash,expected_acl) loop
    sut:=target.identity::regprocedure;
    select pg_get_functiondef(oid),proacl::text,prosecdef into strict src,before_acl,before_definer from pg_proc where oid=sut;
    if md5(src)<>target.old_hash or before_acl is distinct from target.expected_acl or before_definer is distinct from true
      or cardinality(string_to_array(src,'errcode=''40001'''))<>4 then
      raise exception 'Return writer changed; stop and review';
    end if;
    execute replace(src,'errcode=''40001''','errcode=''PT409''');
    if not exists(select 1 from pg_proc where oid=sut and md5(pg_get_functiondef(oid))=target.new_hash and proacl::text=before_acl and prosecdef=before_definer) then
      raise exception 'Return writer verification failed';
    end if;
  end loop;
end $fix$;
commit;
