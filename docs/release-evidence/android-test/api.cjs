const {createServer}=require('node:http');
const owner='a7300000-0000-4000-8000-000000000002';
const d='a7300000-0000-4000-9000-000000000001', customer='a7300000-0000-4000-9000-000000000051';
const product='a7300000-0000-4000-9000-000000000041', crate='a7300000-0000-4000-9000-000000000031';
const sale='a7300000-0000-4000-9000-000000000121';
const token='a7300000-0000-4000-9000-000000000420';
const account={bd:2000,saleTotal:8000,paidSale:7500,paidOld:1000,collected:8500,cd:1500,debtPaymentReference:'DF-DEMO-OLD',oldDebtMethod:'pos'};
const deposit={amount:4500,method:'transfer',original_empties:[{drink:'Star Radler 45 cl',crates:1,bottles:20}]};
const tenders=[{method:'cash',amount:3500,saleAmount:3500,oldDebtAmount:0},{method:'pos',amount:1500,saleAmount:1500,oldDebtAmount:0},{method:'transfer',amount:2500,saleAmount:2500,oldDebtAmount:0}];
const shop={name:'Demo depot',address:'10 Test Road, Lagos',phone:'08000000001'};
const rates={revision:4,bottleAmount:100,packagingChanged:false,crates:[{crateTypeId:crate,pockets:20,completeAmount:4500,crateOnlyAmount:1000}]};
const pg=require(process.env.DB_FIXTURE_DIR+'/node_modules/pg');
pg.types.setTypeParser(1082,x=>x);
const db=new pg.Pool({host:'127.0.0.1',port:54429,user:'postgres',database:'postgres',max:4});
let saved=null, savedSaleId=null, savedToken=null;
const core={
 can_record_business_sale:['uuid:p_business_id'],
 owner_checkout_previous_balance:['uuid:p_business_id','uuid:p_customer_id'],
 owner_checkout_deposit_rates:['uuid:p_business_id'],
 verify_receipt:['uuid:p_token'],
 check_business_sale_request:['uuid:p_business_id','uuid:p_request_id','boolean:p_close'],
 check_business_deposit_sale_request:['uuid:p_business_id','uuid:p_request_id','boolean:p_close'],
 save_business_sale_with_previous_balance:['uuid:p_business_id','uuid:p_request_id','uuid:p_customer_id','date:p_business_date','numeric:p_paid','text:p_payment_method','jsonb:p_lines','jsonb:p_returned_crates','jsonb:p_returned_bottles','integer:p_opening','integer:p_old_amount','text:p_old_method','jsonb:p_tenders','bigint:p_deposit_revision','integer:p_deposit_received','text:p_deposit_method']
};
const rpc=async(name,input,who)=>{
 const c=await db.connect();try{
 await c.query('begin');
 await c.query(who?'set local role authenticated':'set local role anon');
 if(who)await c.query("select set_config('request.jwt.claim.sub',$1,true)",[who]);
 const spec=core[name].map(x=>x.split(':'));
 const {rows:[r]}=await c.query('select public.'+name+'('+spec.map(([t],i)=>'$'+(i+1)+'::'+t).join(',')+') as result',spec.map(([t,k])=>t==='jsonb'&&input[k]!=null?JSON.stringify(input[k]):input[k]??null));
 await c.query('commit'); return r.result;
 }catch(e){await c.query('rollback'); throw e}finally{c.release()}
};
createServer((req,res)=>{
 const send=(s,x)=>{res.writeHead(s,{'content-type':'application/json'});res.end(JSON.stringify(x));};
 let id;try{id=JSON.parse(Buffer.from(req.headers.authorization.split('.').at(1),'base64url')).sub}catch{}
 const u=new URL(req.url,'http://fixture'); const p=u.pathname;
 if(p==='/auth/v1/user')return send(200,{id,aud:'authenticated',role:'authenticated',email:'test@example.test',app_metadata:{},user_metadata:{},created_at:'2026-12-06T00:00:00Z'});
 if(p.endsWith('/list_my_businesses_for_setup'))return send(200,id===owner?[{business_id:d,business_name:'Demo depot',business_status:'active',member_kind:'owner'}]:[]);
 if(!(id===owner||p.endsWith('/verify_receipt')))return send(403,{code:'42501',message:'Fixture scope'});
 if(p.endsWith('/sales'))return db.query("select * from public.sales where business_id=$1 and id=$2",[d,savedSaleId]).then(x=>send(200,x.rows));
 if(p.endsWith('/sale_items'))return db.query("select * from public.sale_items where business_id=$1 and sale_id=$2",[d,savedSaleId]).then(x=>send(200,x.rows));
 if(p.endsWith('/products'))return send(200,[{id:product,business_id:d,name:'Star Radler',size:'45 cl',image_url:null,bottles_per_crate:20,full_crate_price:8000,half_crate_price:4000,quarter_crate_price:2000,bottle_price:500,is_active:true,crate_type_id:crate,bottles_returnable:true,bottle_type:'A return bottle',crate_type:{business_id:d,name:'NB 20-pocket',is_legacy:false,pocket_count:20,empty_family:'NBL'},stock:{total_bottles:20}}]);
 if(p.endsWith('/customers')){const c={id:customer,business_id:d,name:'Demo Customer',phone:'08000000001',archived_at:null,empties_deposit_required:true};return send(200,u.searchParams.has('id')?[c]:[c]);}
 if(p.endsWith('/crate_types'))return send(200,[{id:crate,business_id:d,name:'NB 20-pocket',is_legacy:false,pocket_count:20}]);
 if(p.endsWith('/crate_swap_rules'))return send(200,[]);
 if(p.endsWith('/save_business_sale_v2'))return send(500,{code:'XX000',message:'Unexpected plain write'});
 let body='';req.on('data',s=>body+=s);req.on('end',async()=>{
 const x=body?JSON.parse(body):{}, name=p.split('/').at(-1);
 if(!Object.hasOwn(core,name))return send(404,{code:'PGRST202',message:'Fixture: '+p});
 try{
 const result=await rpc(name,x,id);
 if(name==='owner_checkout_deposit_rates')console.log('Rates',JSON.stringify(result));
 if(name==='save_business_sale_with_previous_balance'){
 saved=x.p_request_id;savedSaleId=result.id;
 const q=await db.query("select verification_token from public.sales where id=$1",[savedSaleId]);savedToken=q.rows[0].verification_token;
 console.log('Committed', JSON.stringify({saleId:savedSaleId,token:savedToken,result}));
 return send(200,result);
 }
 return send(200,result);
 }catch(e){console.error(name,e.code,e.message);return send(400,{code:e.code,message:e.message});}
 });
}).listen(55343,'127.0.0.1');
