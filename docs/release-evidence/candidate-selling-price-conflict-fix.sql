-- Upgrade only existing seller-facing selling-price conflicts, not true serialization failures.
-- Existing first-price activation, locks, tenant isolation, permissions and prices remain unchanged.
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
    ('private.save_depot_bottle_selling_price(uuid,uuid,integer,uuid,integer)','96fdf5b1667b1363b65da6fc196a3f96','66997f69dc475bd08227d88f82e5e4ac'),
    ('private.save_depot_crate_selling_price(uuid,uuid,integer,uuid,integer)','db2aa930824a2ac159653f71d8dbfe94','b282682b374719f6fcb13d0cf28f9064')
  ) as t(identity,old_hash,new_hash) loop
    sut:=target.identity::regprocedure;
    select pg_get_functiondef(oid),proacl::text,prosecdef into strict src,before_acl,before_definer from pg_proc where oid=sut;
    if md5(src)<>target.old_hash or before_acl is distinct from '{postgres=X/postgres,authenticated=X/postgres}' or before_definer is distinct from true
      or cardinality(string_to_array(src,'errcode=''40001'''))<>3 then
      raise exception 'Selling price writer changed; stop and review';
    end if;
    execute replace(src,'errcode=''40001''','errcode=''PT409''');
    if not exists(select 1 from pg_proc where oid=sut and md5(pg_get_functiondef(oid))=target.new_hash and proacl::text=before_acl and prosecdef=before_definer) then
      raise exception 'Selling price writer verification failed';
    end if;
  end loop;
end $fix$;
commit;
