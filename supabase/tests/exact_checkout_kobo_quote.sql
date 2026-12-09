-- Exercise the unreleased SQL in disposable CI, then leave no objects behind.
begin;
\ir ../../docs/release-evidence/candidate-exact-checkout-kobo-quote.sql
do $$
declare
  rate numeric[];
  q jsonb;
begin
  rate := private.exact_checkout_line_ratio(12,10300,null,null,1100,1,1,0,0,'wholesale');
  q := private.exact_checkout_charge(jsonb_build_array(rate));
  if q is distinct from '{"totalKobo":1288000,"subtotalKobo":1287500,"roundingKobo":500,"lineKobo":[1287500]}'::jsonb then
    raise exception '33 quarter line price or tie rounding changed: %', q;
  end if;
  rate := private.exact_checkout_line_ratio(12,10300,null,null,1100,0,0,0,1,'wholesale');
  q := private.exact_checkout_charge(jsonb_build_array(rate,rate,rate));
  if q is distinct from '{"totalKobo":258000,"subtotalKobo":257500,"roundingKobo":500,"lineKobo":[85834,85833,85833]}'::jsonb then
    raise exception 'Rounding or allocation disagrees with the order: %', q;
  end if;
  rate := private.exact_checkout_line_ratio(24,15000,null,null,null,1,0,1,1,'wholesale');
  q := private.exact_checkout_charge(jsonb_build_array(rate));
  if q is distinct from '{"totalKobo":1750000,"subtotalKobo":1750000,"roundingKobo":0,"lineKobo":[1750000]}'::jsonb then
    raise exception 'Wholesale depended on retail price or rounded up: %',q;
  end if;
  q := private.exact_checkout_charge(jsonb_build_array(
    private.exact_checkout_line_ratio(24,15000,null,null,800,0,0,0,1,'retail')));
  if q is distinct from '{"totalKobo":80000,"subtotalKobo":80000,"roundingKobo":0,"lineKobo":[80000]}'::jsonb then
    raise exception 'Retail bottle price changed: %', q;
  end if;
  q := private.exact_checkout_charge('[[4999,10]]');
  if q is distinct from '{"totalKobo":1000,"subtotalKobo":500,"roundingKobo":500,"lineKobo":[500]}'::jsonb then
    raise exception 'Positive sale was not rounded up: %', q;
  end if;
  q := private.exact_checkout_charge('[[1373333,1]]');
  if q is distinct from '{"totalKobo":1374000,"subtotalKobo":1373333,"roundingKobo":667,"lineKobo":[1373333]}'::jsonb then
    raise exception 'Final total must never round down: %', q;
  end if;
  if (private.exact_checkout_charge('[[1000,1]]')->>'totalKobo')::numeric <> 1000
     or (private.exact_checkout_charge('[[10001,10]]')->>'totalKobo')::numeric <> 2000 then
    raise exception 'Exact multiples stay put; a positive fraction above must round up';
  end if;
  if has_function_privilege('anon','private.exact_checkout_charge(jsonb)','EXECUTE')
     or has_function_privilege('authenticated','private.exact_checkout_charge(jsonb)','EXECUTE') then
    raise exception 'Exact price internals must not be callable from the client';
  end if;
end;
$$;
rollback;
