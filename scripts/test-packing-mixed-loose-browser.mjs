import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// The owner's exact 6 + 6 + 6 example. Only the disposable CI depot.
export async function verifyMixedLoosePacking({app,sql,signIn,depot,route}) {
  assert.equal(app,"http://127.0.0.1:3000");
  assert.equal(depot,"a7300000-0000-4000-9000-000000000001");
  const sku33 = "da740000-0000-4000-9000-000000000062";
  const gold = "a7300000-0000-4000-9000-000000000042";
  const trophy = "da740000-0000-4000-9000-000000000063";
  const ibType = "da740000-0000-4000-9000-000000000064";
  const packingType = "da740000-0000-4000-9000-000000000065";
  const customer = "a7300000-0000-4000-9000-000000000059";
  const actor=sql(`select user_id from private.business_memberships where business_id='${depot}' and status='active' and member_kind='owner'`);
  assert.match(actor,/^[0-9a-f-]{36}$/);
  sql(`begin;
    update private.full_checkout_pilot set enabled=true where singleton;
    update private.packing_checkout_gate set enabled=true where business_id='${depot}';
    alter table public.crate_types disable trigger legacy_scope_business_write;
    alter table public.products disable trigger legacy_scope_business_write;
    alter table public.stock disable trigger legacy_scope_business_write;
    insert into public.crate_types(id,business_id,name,empty_family,pocket_count)
     values('${ibType}','${depot}','Fixture Trophy crate','International Breweries',12),
           ('${packingType}','${depot}','Fixture bare 20-pocket crate','NB',20);
    insert into public.products(id,business_id,name,size,bottles_per_crate,full_crate_price,bottle_price,
     bottles_returnable,bottle_type,crate_type_id,is_active)
     values('${sku33}','${depot}','33 Export','60 cl',12,1200,null,true,'Fixture 33 bottle',
       'a7300000-0000-4000-9000-000000000032',true),
      ('${trophy}','${depot}','Fixture Trophy','60 cl',12,1200,null,true,'Fixture Trophy bottle','${ibType}',true);
    insert into public.stock(product_id,business_id,total_bottles) values('${sku33}','${depot}',24),('${trophy}','${depot}',24);
    alter table public.crate_types enable trigger legacy_scope_business_write;
    alter table public.products enable trigger legacy_scope_business_write;
    alter table public.stock enable trigger legacy_scope_business_write;
    insert into private.packing_bare_crate_stock(business_id,crate_type_id,quantity) values('${depot}','${packingType}',1);
    set local role authenticated;
    select set_config('request.jwt.claim.sub','${actor}',true);
    select public.record_customer_empty_intake('${depot}','${customer}','${randomUUID()}',
      (now() at time zone 'Africa/Lagos')::date,'[{"brewery":"NB","quantity":2},{"brewery":"IB","quantity":3}]','[]','[]','[]');
    commit;`);
  const pools=()=>JSON.parse(sql(`select private.available_brewery_return_sets('${depot}')`));
  const completeBefore=pools();
  assert.ok(completeBefore.NB>=2 && completeBefore.IB>=3);
  const before=()=>JSON.parse(sql(`select jsonb_build_object(
    'sales',(select count(*) from public.sales where business_id='${depot}' and customer_id='${customer}'),
    'stock',array(select total_bottles from public.stock where business_id='${depot}'
      and product_id in ('${sku33}','${gold}','${trophy}') order by product_id),
    'packing',(select quantity from private.packing_bare_crate_stock where business_id='${depot}'
      and crate_type_id='${packingType}'),
    'loan',(select coalesce(sum(issued-returned),0) from private.packing_crate_loans
      where business_id='${depot}' and customer_id='${customer}' and crate_type_id='${packingType}'),
    'bottles',(select coalesce(sum(quantity),0) from public.bottle_obligations
      where business_id='${depot}' and customer_id='${customer}'),
    'deposits',(select count(*) from private.packing_deposit_receipts where business_id='${depot}'))`));
  try {
    for (const usePacking of [false,true]) {
      const phone=await signIn("rehearsal-owner-a@example.test");
      const initial=before();
      try {
        assert.equal((await phone.goto(app+route)).status(),200);
        assert.equal(new URL(phone.url()).search,"");
        const checkout=phone.getByRole("region",{name:"Original depot checkout",exact:true});
        await checkout.getByText("No Opening Balance",{exact:true}).click();
        const drinks=checkout.getByRole("list",{name:"Available drinks to choose"});
        for(const name of [/33 Export/,/Goldberg 60 cl/,/Fixture Trophy/]) {
          await drinks.getByRole("button",{name}).click();
          const plus=checkout.getByRole("button",{name:"Add one wholesale bottle",exact:true});
          for(let i=0;i<6;i++) await plus.click();
          await checkout.getByRole("button",{name:"Add to sale",exact:true}).click();
        }
        await checkout.getByRole("button",{name:"Next: Empty returns"}).click();
        const toggle=checkout.getByRole("button",{name:"Taking a crate?",exact:true});
        const bare=checkout.getByRole("button",{name:"Add one Fixture bare 20-pocket crate",exact:true});
        await toggle.waitFor();
        assert.equal(await bare.isVisible(),false);
        if(usePacking) {
          await toggle.click();
          await bare.click();
          await checkout.getByRole("button",{name:"Taking 1 crate",exact:true}).waitFor();
        }
        await checkout.getByRole("button",{name:"Nothing returned",exact:false}).click();
        await checkout.getByRole("button",{name:"Next: Enter payment",exact:true}).click();
        await checkout.getByRole("group",{name:"How the customer paid"}).getByRole("button",{name:"Cash",exact:true}).click();
        await checkout.getByRole("button",{name:"Full",exact:true}).click();
        await checkout.getByRole("button",{name:/^Review · Collect ₦1,?830$/}).click();
        await checkout.getByRole("button",{name:"Continue to save",exact:true}).click();
        if(usePacking) {
          let forwarded=false;
          await phone.route(u=>u.pathname===route,async handle=>{
            const req=handle.request();
            if(forwarded||req.method()!=="POST"||!req.headers()["next-action"]) return handle.continue();
            forwarded=true;
            assert.equal((await handle.fetch()).status(),200);
            await handle.abort();
          });
        }
        await checkout.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
        if(usePacking) {
          await checkout.getByRole("button",{name:"Check Sale",exact:true}).waitFor();
          await phone.reload();
          await checkout.getByRole("button",{name:"Check Sale",exact:true}).click();
        }
        const receipt=phone.getByRole("link",{name:usePacking?"View original receipt":"View receipt",exact:true});
        const url=new URL(await receipt.getAttribute("href"),app);
        assert.equal(url.search,"");
        const id=url.pathname.split("/").at(-2);
        assert.match(id,/^[0-9a-f-]{36}$/);
        await receipt.click();
        await phone.getByRole("heading",{name:"Sale receipt",exact:true}).waitFor();
        const packing=phone.getByRole("region",{name:"Carry crates",exact:true});
        if(usePacking) await packing.getByText("Fixture bare 20-pocket crate",{exact:true}).waitFor();
        else assert.equal(await packing.count(),0);
        const expected={
          ...initial,sales:initial.sales+1,stock:initial.stock.map(n=>n-6),
          packing:initial.packing-Number(usePacking),loan:initial.loan+Number(usePacking),
          bottles:initial.bottles+18,
        };
        assert.deepEqual(before(),expected);
        assert.deepEqual(pools(),completeBefore);
        assert.equal(sql(`select total_amount::int from public.sales where id='${id}' and business_id='${depot}'`),"1830");
        console.log("PASS: six each of 33, Goldberg and Trophy; "+(usePacking?"one physical crate and original receipt recovered":"sack required no carry-crate action")+"; both complete-set pools stayed unchanged.");
      } finally { await phone.context().close(); }
    }
  } finally {
    sql(`update private.packing_checkout_gate set enabled=false where business_id='${depot}'`);
  }
}
