import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

export async function rehearseActivatedDepots({ app, sql, admin, signIn, password }) {
  assert.equal(app, "http://127.0.0.1:3000");
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.DB_URL, "postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY, "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  sql(readFileSync("docs/release-evidence/walnik-onboarding-gate-release-20261117.sql", "utf8"));
  assert.equal(sql("select enabled from private.depot_checkout_rollout where singleton"), "f");
  sql("update private.depot_checkout_rollout set enabled=true where singleton");
  const accounts = [];
  try {
    // Invited owners use a different posted-opening flow. Exercise the
    // real standard registration and activation path in loopback only.
    sql("update private.business_auth_signup_gate set enabled=true where singleton; update private.business_registration_gate set enabled=true where singleton");
    for (const [tag, stock, empties, debt, price, payment] of [
      ["A", 43, 2, 1200, 8000, 200],
      ["B", 64, 3, 2400, 9000, 300],
    ]) {
      const email = `activation-${randomUUID()}@example.test`;
      const name = `Activation depot ${tag}`;
      const synthetic = await admin.auth.admin.createUser({email,password,email_confirm:true});
      assert.ifError(synthetic.error);
      const page = await signIn(email);
      await page.goto(app + "/businesses/new");
      await page.getByRole("heading",{name:"Register your depot",exact:true}).waitFor();
      await page.getByLabel(/business name/i).fill(name);
      await page.getByLabel(/location/i).fill("Disposable rehearsal address");
      const phone = page.getByLabel(/phone/i);
      if (await phone.count()) await phone.fill("08000000001");
      await page.getByRole("button",{name:"Create depot",exact:true}).click();
      await page.waitForURL(/\/businesses\/[a-f0-9-]{36}\/drinks$/);
      const business = new URL(page.url()).pathname.split("/")[2];
      assert.match(business, /^[a-f0-9-]{36}$/);
      assert.equal(sql(`select status from private.businesses where id='${business}'`), "setup");
      const base = `/businesses/${business}`;
      assert.equal((await page.goto(app + base + "/sales")).status(), 404);
      accounts.push({ page, business, base, name, tag, stock, empties, debt, price, payment });
    }

    sql("update private.business_auth_signup_gate set enabled=false where singleton; update private.business_registration_gate set enabled=false where singleton");
    for (const [index, account] of accounts.entries()) {
      const {page, business, base, name, tag, stock, empties, debt, price, payment} = account;
      const other = accounts[1 - index];
      const otherBaseline = () => sql(`select json_build_array(
        (select count(*) from public.sales where business_id='${other.business}'),
        (select count(*) from public.customer_payments where business_id='${other.business}'),
        (select sum(total_bottles) from public.stock where business_id='${other.business}'),
        (select sum(quantity) from public.empty_crate_stock where business_id='${other.business}'),
        (select sum(amount) from public.money_owed where business_id='${other.business}'))`);
      const initialOther = otherBaseline();
      const button = (name) => page.getByRole("button", {name, exact:true});
      const link = (name) => page.getByRole("link", {name, exact:true});
      const field = (name) => page.getByLabel(name, {exact:true});
      const customerName = `Activation customer ${tag}`;
      await page.goto(app + base + "/drinks");
      await link("Packaging settings").click();
      await field("Crate name").fill(`Activation crate ${tag}`);
      await field("Brewery").fill("NBL");
      await field("Bottle pockets").fill("20");
      await button("Save crate type").click();
      await page.getByRole("checkbox",{name:"Select Goldberg",exact:true}).check();
      await button("Save choices").click();
      await link("Set up Goldberg").click();
      await field("Exact physical crate").selectOption({index:1});
      await field("Bottles per crate").fill("20");
      await field("Your selling price per full crate (₦)").fill(String(price));
      await field("Selling price per loose bottle (₦, optional)").fill("500");
      await field("Customers return empty bottles for this drink").check();
      await field("Returnable bottle type (only if checked)").fill(`Activation bottle ${tag}`);
      await button("Add drink to this depot").click();
      await page.waitForURL(`**${base}/drinks?priced=*`);
      await link("Count drinks").click();
      await page.getByRole("button",{name:/^Goldberg /}).click();
      await field("Full crates").fill("0");
      await field("Loose bottles").fill(String(stock));
      await button("Confirm starting count").click();
      const countReceipt = page.getByRole("region",{name:"Saved starting count"});
      await countReceipt.getByText(`${stock} bottles saved`,{exact:true}).waitFor();
      await button("Count empty crates").click();
      await field("Which empty crate type?").selectOption({index:1});
      await field("Empty crates in the depot").fill(String(empties));
      await button("Confirm starting count").click();
      await countReceipt.getByText(`${empties} crates saved`,{exact:true}).waitFor();
      await button("Count empty bottles").click();
      await field("Which empty bottle type?").selectOption({index:1});
      await field("Empty bottles in the depot").fill("5");
      await button("Confirm starting count").click();
      await countReceipt.getByText("5 bottles saved",{exact:true}).waitFor();

      await page.goto(app + base + "/customers");
      await field("Customer name").fill(customerName);
      await button("Save customer").click();
      await link(`Record old balances for ${customerName}`).click();
      await field("Customer owes depot (₦)").fill(String(debt));
      await field("Refundable deposit held (₦)").fill("0");
      await page.getByLabel(/I checked these previous balances/).check();
      await button("Confirm opening balances").click();
      await page.getByRole("status").filter({hasText:"Opening balances saved."}).waitFor();
      await page.getByRole("link",{name:/Review opening balances/}).click();
      const review = page.getByRole("region",{name:"Confirm your opening records"});
      await review.waitFor();
      const checks = await review.getByRole("checkbox").all();
      assert.equal(checks.length, 5);
      for (const check of checks) await check.check();
      await review.getByLabel("Type the exact business name to confirm").fill(name);
      await review.getByRole("button",{name:"Record owner review",exact:true}).click();
      await button("Activate depot").waitFor();
      assert.equal(sql(`select status from private.businesses where id='${business}'`), "setup");
      assert.equal(sql(`select count(*) from private.business_opening_activations where business_id='${business}'`), "0");
      await button("Activate depot").click();
      await page.waitForURL("**/businesses");
      assert.equal(sql(`select count(*) from private.business_opening_activations where business_id='${business}'`), "1");
      await page.getByRole("link",{name:new RegExp(name)}).click();
      await link("Record a sale").click();
      const checkout = page.getByRole("region", {name:"Original depot checkout"});
      await checkout.getByRole("button",{name:/Walk-in sale/}).click();
      await checkout.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:/Goldberg/}).click();
      await checkout.getByLabel(/Whole crates/).fill("1");
      await button("Add to sale").click();
      await button("Next: Empty returns").click();
      await checkout.getByRole("button",{name:/Yes, all empty returns received/}).click();
      await button("Next: Enter payment").click();
      await checkout.getByRole("group",{name:"How the customer paid"}).getByRole("button",{name:"Transfer",exact:true}).click();
      await button("Full").click();
      await button("Review · Collect ₦" + price.toLocaleString("en-NG")).click();
      await button("Continue to save").click();
      await button("Confirm & save sale").click();
      await page.getByRole("heading",{name:"Sale recorded",exact:true}).waitFor();
      await link("View receipt").click();
      await page.getByText("Walk-in customer",{exact:true}).waitFor();
      const receiptPath = new URL(page.url()).pathname;
      assert.match(receiptPath, new RegExp(`^${base}/sales/[a-f0-9-]{36}/receipt$`));
      account.receiptPath = receiptPath;
      const receiptNumber = sql(`select receipt_number from public.sales where business_id='${business}'`);
      assert.ok(receiptNumber);
      assert.equal(sql(`select count(*) from public.sales where business_id='${business}' and customer_id is null and total_amount=${price} and paid_amount=${price}`), "1");
      assert.equal((await other.page.goto(app + receiptPath)).status(), 404);

      const customer = sql(`select id from public.customers where business_id='${business}' and name='${customerName}'`);
      const product = sql(`select id from public.products where business_id='${business}' and name='Goldberg'`);
      const ledger = () => Number(sql(`select amount from public.money_owed where business_id='${business}' and customer_id='${customer}'`));
      const onHand = () => Number(sql(`select total_bottles from public.stock where business_id='${business}' and product_id='${product}'`));
      const crateCount = () => Number(sql(`select e.quantity from public.empty_crate_stock e join public.products p
        on p.business_id=e.business_id and p.crate_type_id=e.crate_type_id where e.business_id='${business}' and p.id='${product}'`));
      for (const key of [customer,product]) assert.match(key,/^[a-f0-9-]{36}$/);
      assert.equal(ledger(), debt);
      assert.equal(onHand(), stock - 20);

      const payPath = base + "/customers/" + customer + "/pay";
      assert.equal((await other.page.goto(app + payPath)).status(), 404);
      await page.goto(app + payPath);
      await field("Amount received (₦)").fill(String(payment));
      await page.getByRole("combobox", {name:/^Payment method\b/}).selectOption({label:"Bank transfer"});
      await button("Confirm payment").click();
      await page.getByText("Payment recorded successfully.",{exact:true}).waitFor();
      assert.equal(ledger(), debt - payment);
      assert.equal(onHand(), stock - 20);
      const paymentRef = sql(`select receipt_number from public.customer_payments where business_id='${business}' and customer_id='${customer}' and amount=${payment}`);
      assert.ok(paymentRef);

      const receivePath = base + "/stock/receive/" + product;
      assert.equal((await other.page.goto(app + receivePath)).status(), 404);
      await page.goto(app + receivePath);
      const beforeReceive = crateCount();
      assert.equal(beforeReceive, empties + 1);
      await field("Whole crates received").fill("1");
      await button("Review received stock").click();
      await page.getByRole("heading",{name:"Check what came in",exact:true}).waitFor();
      await button("Save stock received").click();
      await page.getByText("Stock received successfully.",{exact:true}).waitFor();
      assert.equal(onHand(), stock);
      assert.equal(crateCount(), beforeReceive - 1);
      assert.equal(sql(`select count(*) from public.stock_movements where business_id='${business}' and product_id='${product}' and movement_type='receive'`), "1");
      assert.equal(ledger(), debt - payment);

      await page.goto(app + base + "/records");
      await page.getByText(receiptNumber,{exact:true}).waitFor();
      await link("Debt payments").click();
      await page.getByText(paymentRef,{exact:true}).waitFor();
      assert.equal(otherBaseline(), initialOther, "Operations must not change the other depot");
      console.log(`PASS: owner ${tag} activated via review, sold, recorded a debt payment and received exact stock in the original depot flow.`);
    }
    assert.equal(sql("select enabled from private.business_sales_gate where singleton"), "f");
    assert.equal(sql("select enabled from private.business_customer_payment_gate where singleton"), "f");
    assert.equal(sql("select enabled from private.business_receiving_gate where singleton"), "f");
    assert.equal(sql(`select count(*) from private.full_checkout_pilot where business_id in ('${accounts[0].business}','${accounts[1].business}')`), "0");
    sql("update private.depot_checkout_rollout set enabled=false where singleton");
    for (const {page, base, receiptPath} of accounts) {
      await page.goto(app + base + "/sales");
      await page.getByRole("heading",{name:"Original checkout paused",exact:true}).waitFor();
      assert.equal((await page.goto(app + receiptPath)).status(), 200);
      await page.getByRole("heading",{name:"Sale receipt",exact:true}).waitFor();
    }
    console.log("PASS: both newly activated depots stop new checkouts after pause and keep their receipts.");
  } finally {
    sql("update private.depot_checkout_rollout set enabled=false where singleton");
    sql("update private.business_auth_signup_gate set enabled=false where singleton; update private.business_registration_gate set enabled=false where singleton");
    for (const {page} of accounts) await page.context().close();
  }
}
