import {CustomerPickupSettlement} from "@/components/customer-pickup-settlement";
import {readCustomerPickupHistory,returnQuantity} from "@/domain/customer-return-history";
import {formatBusinessDate} from "@/domain/sales";
import {customerEmptiesRpc} from "@/lib/depot/customer-empties-access";
import {notFound,redirect} from "next/navigation";
import {randomUUID} from "node:crypto";
import Link from "next/link";
import { DepotReturnLayout, readReturnMode } from "@/components/depot-return-layout";
import { GuidedDepositReturn } from "@/components/guided-deposit-return";
import { CustomerRefunds } from "@/components/customer-refunds";
import { parseDepositReturnReceipts } from "@/domain/deposit-return-receipts";
import { parseCustomerRefundsDue } from "@/domain/customer-refunds-due";
import { depotStockLinks } from "@/domain/depot-stock-links";
import {createClient} from "@/lib/supabase/server";
import {isUuid} from "@/domain/ids";
import {readEmptyAgreementBalance,type ReturnBrewery} from "@/domain/customer-return-intake";
import { LinkedSettlementCard, type LinkedPreview } from "./linked-settlement-card";
import {ActualReturnForm} from "./return-form";
import {pausedReturnCheckEnabled} from "./held-return-scope";

function family(value:string|null):ReturnBrewery|null {
  if(value==="NB")return "NB";
  if(value==="International Breweries"||value==="IB")return "IB";
  if(value==="Guinness"||value==="GN")return "GN";
  return null;
}

export default async function ReceiveCustomerEmpties({params,searchParams}:{params:Promise<{businessId:string;customerId:string}>;searchParams:Promise<{view?:string|string[];mode?:string;openPage?:string}>}){
  const [{businessId,customerId},{view,mode:rawMode,openPage:rawPage}]=await Promise.all([params,searchParams]);
  if(!isUuid(businessId)||!isUuid(customerId))notFound();
  const client=await createClient();
  const [session,shops]=await Promise.all([client.auth.getUser(),client.rpc("list_my_businesses_for_setup")]);
  if(session.error||!session.data.user)redirect("/sign-in?next=%2Fbusinesses");
  const membership=shops.data?.find(row=>row.business_id===businessId&&row.member_kind==="owner"&&row.business_status==="active");
  if(shops.error||!membership)notFound();
  const scope=`/businesses/${businessId}`;
  const path=`${scope}/customers/${customerId}/returns/receive`;
  const rpc=customerEmptiesRpc(client);
  const access=await rpc("can_record_customer_empty_intake",{p_business_id:businessId});
  if(access.error||access.data!==true)notFound();
  const loadIntake=()=>Promise.all([
    client.from("bottle_obligations").select("bottle_type,quantity").filter("business_id","eq",businessId)
      .eq("customer_id",customerId).gt("quantity",0).order("bottle_type").limit(201),
    client.from("crate_types").select("id,name,pocket_count").eq("business_id",businessId).eq("is_legacy",false).order("name").order("pocket_count").limit(501),
    client.from("products").select("bottle_type,empty_family").eq("business_id",businessId).eq("bottles_returnable",true)
      .not("bottle_type","is",null).order("bottle_type").limit(501),
    rpc("owner_customer_empty_intakes",{p_business_id:businessId,p_customer_id:customerId}),
    rpc("preview_customer_empty_agreement",{p_business_id:businessId,p_customer_id:customerId}),
    (client.rpc.bind(client) as unknown as (name:string,args:Record<string,string>)=>Promise<{data:LinkedPreview|null;error:unknown}>)("preview_linked_bottle_settlement",{p_business_id:businessId,p_customer_id:customerId}),
  ]);
  // Restore the old authorization boundary, then read the tenant-scoped
  // customer, feature capability and ordinary form data in the same wave.
  const [customerResult,v2Access,intake]=await Promise.all([
    client.from("customers").select("id,business_id,name").eq("business_id",businessId)
      .eq("id",customerId).is("archived_at",null).maybeSingle(),
    rpc("can_record_customer_return_v2",{p_business_id:businessId}),
    rawMode==="deposit"?null:loadIntake(),
  ]);
  if(customerResult.error||!customerResult.data||customerResult.data.business_id!==businessId||customerResult.data.id!==customerId.toLowerCase())notFound();
  const customer=customerResult.data;
  // Missing RPCs on the current production schema, failures and unenrolled
  // depots all keep the existing screen and receipt contract.
  const pilotEnabled=!v2Access.error&&v2Access.data===true;
  const mode=pilotEnabled?readReturnMode(rawMode):null;
  if(pilotEnabled&&rawMode&&!mode)notFound();
  const layout={businessName:membership.business_name,customerName:customer.name,path,pickerHref:depotStockLinks(scope).receiveEmpties,mode};
  if(mode==="deposit"){
    if(rawPage && !/^\d{1,4}$/.test(rawPage))notFound();
    const page=Number(rawPage??"1");
    if(page<1||page>3334)notFound();
    const [open,capability,refunds]=await Promise.all([
      client.rpc("owner_customer_deposit_returns",{p_business_id:businessId,p_customer_id:customerId,p_offset:(page-1)*30,p_open_only:true}),
      client.rpc("can_record_customer_deposit_return",{p_business_id:businessId}),
      client.rpc("owner_customer_refunds_due",{p_business_id:businessId,p_customer_id:customerId}),
    ]);
    const rows=open.error?null:parseDepositReturnReceipts(open.data,businessId,customerId);
    const due=refunds.error?null:parseCustomerRefundsDue(refunds.data);
    return <DepotReturnLayout {...layout}>
      {rows?<><GuidedDepositReturn rows={rows.items} moreReceipts={rows.hasMore||page>1}
        recording={!capability.error&&capability.data===true?{businessId,customerId,actorId:session.data.user.id}:null}
        refundsAvailable={due!==null}/>
        {(rows.hasMore||page>1)&&<nav aria-label="Open receipt pages" className="flex gap-3">
          {page>1&&<Link href={`${path}?mode=deposit&openPage=${page-1}`} className="depot-flow-control">Previous sales</Link>}
          {rows.hasMore&&page<3334&&<Link href={`${path}?mode=deposit&openPage=${page+1}`} className="depot-flow-control">More sales</Link>}
        </nav>}</>:<p role="status" className="text-sm">Couldn’t load the deposit receipts.</p>}
      {due&&<CustomerRefunds refunds={due} businessId={businessId} customerId={customerId} actorId={session.data.user.id}/>}
    </DepotReturnLayout>;
  }
  const [debt,crates,products,history,agreement,linked]=intake??await loadIntake();
  const base=`/businesses/${businessId}/customers/${customerId}/pay`;
  if(debt.error||crates.error||products.error||debt.data.length>200||crates.data.length>500||products.data.length>500) {
    return <p role="alert" className="p-4">Couldn’t load the complete balance or container list. Reload before recording a return.</p>;
  }
  const brands=new Map<string,Set<ReturnBrewery>>();
  for(const row of products.data)if(row.bottle_type){
    const choices=brands.get(row.bottle_type)??new Set<ReturnBrewery>();
    const mapped=family(row.empty_family);
    if(mapped)choices.add(mapped);
    brands.set(row.bottle_type,choices);
  }
  const owed=debt.data.map(row=>{
    const families=brands.get(row.bottle_type);
    return {bottleType:row.bottle_type,quantity:row.quantity,brewery:families?.size===1?[...families][0]:null};
  });
  const crateDebt=pilotEnabled&&!mode&&view!=="history"
    ? await client.from("crate_obligations").select("crate_type_id,quantity").eq("business_id",businessId).eq("customer_id",customerId).gt("quantity",0).limit(201) : null;
  const canUseV2=Boolean(crateDebt&&!crateDebt.error&&crateDebt.data.length<=200);
  const owedCrates=crateDebt&&!crateDebt.error&&canUseV2 ? crateDebt.data.map(row=>({crateId:row.crate_type_id,quantity:row.quantity})) : [];
  const date=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Lagos",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const previous = history.error ? null : readCustomerPickupHistory(history.data);
  const integrated=pilotEnabled&&(canUseV2||Boolean(mode)||view==="history");
  const linkedCard=!linked.error&&linked.data&&<LinkedSettlementCard preview={linked.data} businessId={businessId} customerId={customerId}/>;
  const agreementBalance=agreement.error?null:readEmptyAgreementBalance(agreement.data);
  const form=(!integrated||view!=="history")&&<ActualReturnForm key={mode??"ordinary"} legacyPresentation={!integrated}
    countsFirst={integrated&&!mode} checkHeldReturn={pausedReturnCheckEnabled(businessId)} canUseV2={canUseV2} owedCrates={owedCrates} stockOnly={mode==="stock"}
    agreementBalance={!integrated||mode==="debt"?agreementBalance:null} actorId={session.data.user.id}
    businessId={businessId} customerId={customerId} date={date} requestId={randomUUID()} owed={owed}
    bottleTypes={[...brands.keys()]} crateOptions={crates.data.map(c=>({id:c.id,label:c.pocket_count?`${c.name} · ${c.pocket_count} pockets`:c.name}))} accountHref={base}/>;
  const historyPanel=<>
    {previous === null && <p role="status" className="text-sm">Previous returns couldn’t load.</p>}
    {Boolean(previous?.length) && <details id="previous-returns" open={view==="history" || undefined} className="rounded-2xl border border-[var(--rule)] p-3">
      <summary className="min-h-11 cursor-pointer py-3 font-extrabold">Previous returns</summary>
      <ul className="divide-y divide-[var(--rule)]">
        {previous?.map(row=><li key={row.requestId} className="space-y-2 py-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>{formatBusinessDate(row.businessDate)}{row.settlementKind==="agreement"?" · Settled by agreement":""}</strong>
            <span>{[row.complete.length&&`${returnQuantity(row.complete)} complete`,row.bare.length&&`${returnQuantity(row.bare)} bare`,row.loose.length&&`${returnQuantity(row.loose)} loose`].filter(Boolean).join(" · ")}</span>
          </div>
          {row.linkedSettlement && <CustomerPickupSettlement businessId={businessId} settlement={row.linkedSettlement}/>}
        </li>)}
      </ul>
    </details>}
  </>;
  if(!integrated)return <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
    <Link href={base} className="depot-flow-control">← Customer account</Link>
    <header><h1>Return empties</h1><p className="text-sm text-stone-600">{customer.name}</p></header>
    {linkedCard}
    {form}
    {historyPanel}
  </section>;
  return <DepotReturnLayout {...layout}>
    {form}
    {!mode&&<div className="flex flex-wrap gap-4 border-t border-[var(--rule)] pt-2">
      <Link href={`${path}?mode=deposit`} className="depot-flow-control text-sm">Deposits</Link>
      {(agreementBalance!==null||linkedCard||owed.length>0)&&<Link href={`${path}?mode=debt`} className="depot-flow-control text-sm">Balance options</Link>}
    </div>}
    {mode==="debt" && linkedCard}
    {historyPanel}
  </DepotReturnLayout>;
}
