#!/usr/bin/env node
/**
 * End-to-end two-owner tenant isolation test.
 * Requires a disposable local Supabase CLI stack on fixed loopback ports.
 * Never accepts hosted URLs or credentials.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import sharp from "sharp";

const API = "http://127.0.0.1:54321";
const APP = "http://127.0.0.1:3000";
const DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const fail = (message) => { throw new Error(message); };

function env(name) {
  const value = process.env[name];
  if (!value) fail("Missing local test environment value: " + name);
  return value;
}
function sql(statement) {
  return execFileSync("psql", [DB, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", statement], {
    encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
function assertLoopback() {
  if (process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY !== "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY") {
    fail("Refusing to run without explicit disposable-local approval");
  }
  if (env("API_URL") !== API || env("NEXT_PUBLIC_SUPABASE_URL") !== API) {
    fail("Refusing any non-loopback Supabase endpoint");
  }
  if (env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY").startsWith("sb_secret_")) {
    fail("A secret key must never be used by the app/browser");
  }
}
async function waitForApp(child) {
  for (let i = 0; i < 90; i++) {
    if (child.exitCode !== null) fail("Next.js server exited before becoming ready");
    try {
      const r = await fetch(APP + "/sign-in", { signal: AbortSignal.timeout(2000) });
      if (r.ok) return;
    } catch {}
    await delay(1000);
  }
  fail("Next.js app did not become ready");
}
async function waitForRecoveryEmailLink(email) {
  // Supabase CLI currently bundles Mailpit, whose REST API searches messages
  // by recipient and fetches full message bodies by their uppercase ID.
  const mailpit = "http://127.0.0.1:54324/api/v1";
  const searchUrl = `${mailpit}/search?query=${encodeURIComponent(`to:${email}`)}`;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const inboxResponse = await fetch(searchUrl);
    if (inboxResponse.ok) {
      const inbox = await inboxResponse.json();
      for (const item of inbox.messages ?? []) {
        const messageResponse = await fetch(
          `${mailpit}/message/${encodeURIComponent(item.ID)}`,
        );
        if (!messageResponse.ok) continue;
        const message = await messageResponse.json();
        const body = `${message.Text ?? ""}\n${message.HTML ?? ""}`;
        const links = body.match(/https?:\/\/[^"\s<>]+/g) ?? [];
        const recoveryLink = links
          .map((link) => link.replaceAll("&amp;", "&").replaceAll("&#x3D;", "="))
          .find((link) => link.includes("/auth/v1/verify") && /[?&]type=recovery(?:&|%26)/.test(link));
        if (recoveryLink) return recoveryLink;
      }
    }
    await delay(500);
  }
  fail("Timed out waiting for the local Supabase recovery email in Mailpit");
}

async function login(page, email, password) {
  await page.goto(APP + "/sign-in?next=%2Fbusinesses");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/businesses", { timeout: 15000 });
  await page.getByRole("heading", { name: "Choose your depot" }).waitFor();
}
async function rehearseLegacyRetailPrice(browser, email, password, userId, customerId, crateId) {
  // The already-signed synthetic legacy owner and scoped triggers seed only this product.
  const productId = randomUUID();
  const productName = "Legacy Retail Test Drink";
  const businessId = sql("select business_id from private.legacy_write_scope_gate where enabled is true");
  assert.match(businessId, /^[0-9a-f-]{36}$/);
  sql(`begin;
    select set_config('request.jwt.claim.sub','${userId}',true);
    insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,crate_type_id)
      values ('${productId}','${businessId}','${productName}',20,2050,150,false,'${crateId}');
    insert into public.stock(product_id,business_id,total_bottles) values ('${productId}','${businessId}',40);
    commit;`);
  const stock = () => Number(sql(`select total_bottles from public.stock where product_id='${productId}' and business_id='${businessId}'`));
  const saleCount = () => Number(sql(`select count(*) from public.sales where customer_id='${customerId}' and business_id='${businessId}'`));
  const stockBefore = stock();
  const salesBefore = saleCount();
  assert.equal(stockBefore, 40);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    const route = APP + "/record-sale";
    await page.goto(APP + "/sign-in?next=%2Frecord-sale");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(route, { timeout: 15000 });
    assert.equal((await page.goto(route))?.status(), 200);
    assert.equal(page.url(), route, "The legacy shop route must not fall through to a tenant sale");
    const reviewApi = APP + "/api/sales/review";
    let reviewRequests = 0;
    page.on("request", request => { if (request.url() === reviewApi && request.method() === "POST") reviewRequests++; });
    await page.getByRole("button", { name: /^Legacy E2E fixture\b/ }).click();
    const pricing = page.getByRole("group", { name: "Pricing for the next drink" });
    const retail = pricing.getByRole("button", { name: /^Retail\b/ });
    const wholesale = pricing.getByRole("button", { name: /^Wholesale\b/ });
    const drink = page.getByRole("list", { name: "Available drinks to choose" }).getByRole("button", { name: new RegExp(productName) });
    await page.getByRole("heading", { name: "Choose sale type", exact: true }).waitFor();
    assert.equal(await retail.getAttribute("aria-pressed"), "false");
    assert.equal(await wholesale.getAttribute("aria-pressed"), "false");
    assert.equal(await page.getByRole("list", { name: "Available drinks to choose" }).count(), 0);
    assert.equal(await page.getByRole("searchbox", { name: "Find a drink" }).count(), 0);
    assert.equal(await page.getByRole("button", { name: /Review|Confirm & save sale/ }).count(), 0);
    assert.equal(reviewRequests, 0);
    assert.equal(stock(), stockBefore);
    assert.equal(saleCount(), salesBefore);

    await retail.click();
    await drink.click();
    await page.locator("#sale-bottles").fill("1");
    await page.getByRole("status", { name: "Selected quantity" }).getByText("₦150", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Add to sale", exact: true }).click();
    await page.getByRole("button", { name: "Next: Empty returns", exact: true }).click();
    // The fixture is a non-returnable single bottle, so no empties are expected.
    await page.getByRole("group", { name: "How the customer paid" }).getByRole("button", { name: "Transfer", exact: true }).click();
    await page.getByRole("button", { name: "Full", exact: true }).click();
    const reviewResponse = page.waitForResponse(response => response.url() === reviewApi && response.request().method() === "POST");
    await page.getByRole("button", { name: "Review · Collect ₦150", exact: true }).click();
    const review = await reviewResponse;
    assert.equal(review.status(), 200);
    const quoted = (await review.json()).catalog.products.find(product => product.id === productId);
    assert.ok(quoted);
    assert.deepEqual([quoted.bottle_price, quoted.full_crate_price, quoted.bottles_per_crate, quoted.available], [150, 2050, 20, stockBefore]);
    await page.getByRole("region", { name: "Sale overview" }).getByText("₦150", { exact: true }).waitFor();
    assert.equal(stock(), stockBefore);
    assert.equal(saleCount(), salesBefore);
    await page.getByRole("button", { name: "Continue to save", exact: true }).click();
    await page.getByRole("button", { name: "Confirm & save sale", exact: true }).click();
    await page.getByRole("heading", { name: "Sale recorded", exact: true }).waitFor();
    const receipt = page.getByRole("link", { name: "View & share customer receipt", exact: true });
    const receiptPath = await receipt.getAttribute("href");
    const saleId = receiptPath?.match(/^\/receipts\/sale\/([0-9a-f-]{36})$/)?.[1];
    assert.ok(saleId);
    assert.equal(sql(`select total_amount||'|'||paid_amount from public.sales where id='${saleId}' and customer_id='${customerId}' and business_id='${businessId}'`), "150|150");
    assert.equal(sql(`select total_bottles||'|'||line_total from public.sale_items where sale_id='${saleId}' and product_id='${productId}'`), "1|150");
    assert.equal(stock(), stockBefore - 1);
    assert.equal(saleCount(), salesBefore + 1);
    assert.equal((await page.goto(APP + receiptPath))?.status(), 200);
    await page.getByRole("table", { name: "Drinks purchased" }).getByRole("row", { name: new RegExp(productName) }).getByText("₦150", { exact: true }).waitFor();
    console.log("PASS: legacy /record-sale blocks unchosen pricing and saves one explicit Retail bottle at ₦150, matching review, stock and receipt.");
  } finally {
    await context.close();
  }
}
async function rehearseLegacyEmptyCrateRecovery(browser, email, password, crateId, nonLegacyEmail) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    const signIn = async tab => {
      await tab.getByLabel("Email").fill(email);
      await tab.getByLabel("Password").fill(password);
      await tab.getByRole("button", { name: "Sign in", exact: true }).click();
      // This disposable fixture enables business registration. Sign-in lands
      // on the depot picker even for the legacy owner; it does not open "/".
      await tab.waitForURL(APP + "/businesses", { timeout: 15000 });
      await tab.getByRole("heading", { name: "Choose your depot" }).waitFor();
    };
    await page.goto(APP + "/sign-in");
    await signIn(page);
    assert.equal((await page.goto(APP + "/customers/new"))?.status(), 200);
    const originalMatches = page.getByRole("region", { name: "Possible matches" });
    await page.getByLabel("Name", { exact: true }).fill("fixture");
    await originalMatches.getByRole("link", { name: /Legacy E2E fixture.*View this customer/ }).waitFor();
    assert.equal(await originalMatches.getByRole("checkbox").count(),0);
    await page.getByLabel("Name", { exact: true }).fill("");
    await page.getByLabel("Phone", { exact: true }).fill("+234 (800) 000-0003");
    await originalMatches.getByRole("checkbox",{name:"This is a different customer"}).waitFor();
    assert.equal(await page.getByRole("button", { name: "Check for matches", exact: true }).count(), 0);
    const useOriginal = originalMatches.getByRole("link", { name: /Legacy E2E fixture.*View this customer/ });
    await useOriginal.waitFor();
    assert.equal(await page.getByRole("button", { name: "Save as a different customer" }).isEnabled(), false);
    assert.equal(sql("select count(*) from public.customers where name='Legacy E2E fixture'"), "1");
    await page.getByLabel("Phone", { exact: true }).fill("");
    const noMatchResponse = page.waitForResponse(response =>
      response.request().method() === "POST" && response.url().endsWith("/customers/new"));
    await page.getByLabel("Name", { exact: true }).fill("E2E Customer");
    assert.ok((await noMatchResponse).ok());
    await originalMatches.waitFor({ state: "hidden" });
    console.log("PASS: original shop checks phone before saving and does not suggest another depot's customer.");
    const countUrl = APP + "/empty-crates/count?type=" + crateId;
    const date = "2026-09-10";
    const review = async (tab, quantity) => {
      await tab.getByLabel("Empty crates in the shop").fill(String(quantity));
      await tab.getByLabel("Business date").fill(date);
      await tab.getByRole("button", { name: "Next: Review crate count" }).click();
      await tab.getByRole("heading", { name: "Check the current count" }).waitFor();
    };
    const numberOfCounts = () => sql(`select count(*) from public.empty_crate_movements where crate_type_id='${crateId}' and movement_type='count'`);
    const drinkMovementsBefore = sql("select count(*) from public.stock_movements");
    const otherTab = await context.newPage();
    for (const tab of [page, otherTab]) {
      assert.equal((await tab.goto(countUrl))?.status(), 200);
    }
    await review(page, 7);
    await review(otherTab, 4);
    await otherTab.getByRole("button", { name: "Save Current Count" }).click();
    await otherTab.waitForURL(APP + "/empty-crates?saved=1");
    await page.getByRole("button", { name: "Save Current Count" }).click();
    await page.getByRole("alert").getByText(/Empty crates changed since your review/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save Current Count" }).isDisabled(), true);
    assert.equal(numberOfCounts(), "1");
    await page.getByRole("button", { name: "Change count" }).click();
    await review(page, 7);
    await page.getByText("4 crates", { exact: true }).waitFor();

    // Commit the real Server Action, then drop only the browser response.
    let finishDrop;
    const dropped = new Promise(resolve => { finishDrop = resolve; });
    const drop = async route => {
      if (route.request().method() !== "POST" || !route.request().headers()["next-action"]) {
        await route.continue();
        return;
      }
      try {
        await route.fetch({ maxRetries: 0, maxRedirects: 0 });
        assert.equal(numberOfCounts(), "2", "Count must be committed before the connection drops");
        await route.abort("connectionreset");
        finishDrop(null);
      } catch (error) {
        await route.abort().catch(() => {});
        finishDrop(error);
      }
    };
    await page.route(countUrl, drop);
    await page.getByRole("button", { name: "Save Current Count" }).click();
    const dropError = await Promise.race([dropped, delay(20000, new Error("Count response was not intercepted"))]);
    if (dropError) throw dropError;
    await page.unroute(countUrl, drop);
    await page.getByText(/Could not confirm whether this count saved.*Keep this tab open.*refreshed or closed/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Change count" }).isDisabled(), true);

    // Remove the fixture session while keeping the open form. A failed
    // retry must not unlock edits or issue a replacement request ID.
    await context.clearCookies();
    await page.getByRole("button", { name: "Retry same count" }).click();
    await page.getByText(/Your session has expired.*Keep this count tab open/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Change count" }).isDisabled(), true);
    assert.equal(numberOfCounts(), "2");
    const signingIn = page.waitForEvent("popup");
    await page.getByRole("link", { name: /Sign in in a new tab/ }).click();
    await signIn(await signingIn);

    const openingHistory = page.waitForEvent("popup");
    await page.getByRole("link", { name: /Check empty crate history/ }).click();
    const history = await openingHistory;
    await history.getByRole("heading", { name: "Shop activity" }).waitFor();
    const historyUrl = new URL(history.url());
    assert.equal(historyUrl.searchParams.get("type"), "empties");
    assert.equal(historyUrl.searchParams.get("from"), date);
    assert.equal(historyUrl.searchParams.get("to"), date);
    const movementId = sql(`select id from public.empty_crate_movements where crate_type_id='${crateId}' and resulting_quantity=7`);
    await history.locator(`a[href="/activity/empties/${movementId}"]`).waitFor();
    const originalRequest = sql(`select request_id from public.empty_crate_movements where id='${movementId}'`);
    assert.match(originalRequest, /^[0-9a-f-]{36}$/);

    // A newer count must survive retrying the earlier committed count.
    assert.equal((await otherTab.goto(countUrl))?.status(), 200);
    await review(otherTab, 9);
    await otherTab.getByText("7 crates", { exact: true }).waitFor();
    await otherTab.getByRole("button", { name: "Save Current Count" }).click();
    await otherTab.waitForURL(APP + "/empty-crates?saved=1");
    assert.equal(numberOfCounts(), "3");

    await page.getByRole("button", { name: "Retry same count" }).click();
    await page.waitForURL(APP + "/empty-crates?saved=1");
    assert.equal(numberOfCounts(), "3", "Same request must not write a fourth count");
    assert.equal(sql(`select count(*) from public.empty_crate_movements where request_id='${originalRequest}'`), "1");
    assert.equal(sql(`select quantity from public.empty_crate_stock where crate_type_id='${crateId}'`), "9",
      "Retrying the older count must not overwrite the newer count");
    assert.equal(sql("select count(*) from public.stock_movements"), drinkMovementsBefore);
    console.log("PASS: stale empty-crate count rejected; lost response and expired session recovered via dated empties history and an exact retry without duplicate movements.");

    const isSave = request => request.url() === countUrl &&
      request.method() === "POST" && Boolean(request.headers()["next-action"]);
    const dropBeforeServer = async () => {
      let unsentBody;
      const drop = async route => {
        const request = route.request();
        if (!isSave(request)) return route.continue();
        unsentBody = request.postData();
        await route.abort("connectionreset"); // Never send this request to the server.
      };
      await page.route(countUrl, drop);
      await page.getByRole("button", { name: "Save Current Count" }).click();
      await page.getByRole("alert").getByText(/Keep this tab open/).waitFor();
      await page.unroute(countUrl, drop);
      assert.ok(unsentBody, "The original request should be captured but not sent");
      assert.equal(await page.getByRole("button", { name: "Change count" }).isDisabled(), true);
      return unsentBody;
    };
    assert.equal((await page.goto(countUrl))?.status(), 200);
    await review(page, 11);
    const unsentBody = await dropBeforeServer();
    assert.equal(numberOfCounts(), "3", "A request aborted before sending must not record a count");
    const retriedRequest = page.waitForRequest(isSave);
    await page.getByRole("button", { name: "Retry same count" }).click();
    assert.equal((await retriedRequest).postData(), unsentBody, "Retry must send the same request ID and reviewed values");
    await page.waitForURL(APP + "/empty-crates?saved=1");
    assert.equal(numberOfCounts(), "4", "Exact retry must record the previously unsent count once");
    assert.equal(sql(`select quantity from public.empty_crate_stock where crate_type_id='${crateId}'`), "11");
    console.log("PASS: empty-crate count dropped before reaching the server; the exact retry recorded one count.");

    assert.equal((await page.goto(countUrl))?.status(), 200);
    await review(page, 13);
    await dropBeforeServer();
    // A valid login as a tenant-only owner is not an expired session or
    // authorization to save the original legacy-shop count.
    await context.clearCookies();
    const nonLegacyTab = await context.newPage();
    await login(nonLegacyTab, nonLegacyEmail, password);
    await page.getByRole("button", { name: "Retry same count" }).click();
    await page.getByRole("alert").getByText(/does not have permission to save empty crate counts/).waitFor();
    assert.equal(await page.getByRole("link", { name: /Sign in in a new tab/ }).count(), 0);
    assert.equal(await page.getByRole("link", { name: /Check empty crate history/ }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Save Current Count" }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Change count" }).isDisabled(), true);
    assert.equal(numberOfCounts(), "4", "Signed-in non-owner must not record the unresolved count");
    assert.equal(sql(`select quantity from public.empty_crate_stock where crate_type_id='${crateId}'`), "11");
    assert.equal(sql("select count(*) from public.stock_movements"), drinkMovementsBefore);
    console.log("PASS: a signed-in account without legacy owner access cannot save or replace the unresolved count.");
  } finally {
    await context.close();
  }
}

async function registerDepot(page, name, address, phone) {
  await page.goto(APP + "/businesses/new");
  await page.getByRole("heading", { name: "Register your depot" }).waitFor();
  await page.getByLabel(/business name/i).fill(name);
  await page.getByLabel(/location/i).fill(address);
  const phoneField = page.getByLabel(/phone/i);
  if (await phoneField.count()) await phoneField.fill(phone);
  await page.getByRole("button", { name: "Create depot" }).click();
  await page.waitForURL(/\/businesses\/[0-9a-f-]+\/drinks$/, { timeout: 15000 });
  const match = page.url().match(/\/businesses\/([0-9a-f-]+)\/drinks$/);
  assert.ok(match, "Registration did not navigate to the new depot setup");
  return match[1];
}

function startCheckoutTxn(tag, ownerId, statement, hold = false) {
  assertLoopback();
  const child = spawn("psql", [DB, "-X", "-qAt", "-v", "ON_ERROR_STOP=1"], {
    env: { ...process.env, PGAPPNAME: tag }, stdio: ["pipe", "pipe", "pipe"],
  });
  let output = "", error = "";
  let markReady;
  const ready = new Promise(resolve => { markReady = resolve; });
  child.stdout.setEncoding("utf8").on("data", part => {
    output += part;
    if (output.includes("checkout-lock-held")) markReady(true);
  });
  child.stderr.setEncoding("utf8").on("data", part => { error += part; });
  child.stdin.on("error", () => {});
  const done = new Promise(resolve => {
    child.on("error", cause => { error += String(cause); });
    child.on("close", code => { markReady(false); resolve({ code, output, error }); });
  });
  child.stdin.write(`begin;
    set local statement_timeout='15s';
    set local role authenticated;
    set local request.jwt.claim.sub='${ownerId}';
    ${statement};
\\echo checkout-lock-held
  `);
  if (!hold) child.stdin.end("commit;\n");
  return { child, ready, done };
}

async function assertCheckoutRace(ownerId, first, second, firstMention, secondMention, secondCode) {
  const nonce = randomBytes(8).toString("hex");
  const holder = startCheckoutTxn("checkout-holder-" + nonce, ownerId, first, true);
  const tag = "checkout-waiter-" + nonce;
  let waiter;
  try {
    assert.equal(await Promise.race([holder.ready, delay(8000, false)]), true,
      "Winning checkout transaction must reach its lock checkpoint");
    waiter = startCheckoutTxn(tag, ownerId, second);
    let waiting = false;
    for (let i = 0; i < 40 && !waiting; i++) {
      waiting = sql(`select exists(select from pg_stat_activity where application_name='${tag}' and wait_event='advisory')`) === "t";
      if (!waiting) await delay(100);
    }
    assert.ok(waiting, "Competing checkout transaction did not wait on the request lock");
    holder.child.stdin.end("commit;\n");
    const [won, followed] = await Promise.all([holder.done, waiter.done]);
    assert.equal(won.code, 0, won.error);
    assert.ok(won.output.includes(firstMention), won.output);
    assert.equal(followed.code, secondCode, followed.error + followed.output);
    assert.ok((followed.error + followed.output).includes(secondMention), followed.error + followed.output);
  } finally {
    holder.child.kill();
    waiter?.child.kill();
  }
}

async function rehearseInvitedDepotOpening(page, otherOwnerPage, businessId, businessName, email, password) {
  // This runs last. Restore the pilot's closed public/operational gates
  // after the earlier checkout fixture, then apply the audited Setup gates.
  sql(`update private.business_auth_signup_gate set enabled=false where singleton;
    update private.business_registration_gate set enabled=false where singleton;
    update private.business_sales_gate set enabled=false where singleton;`);
  execFileSync("psql", [DB, "-X", "-v", "ON_ERROR_STOP=1", "-f",
    "docs/release-evidence/walnik-onboarding-gate-release-20261117.sql"], { stdio: "inherit" });

  const depot = `/businesses/${businessId}`;
  await page.reload();
  await page.getByRole("heading", { name: "Choose your depot" }).waitFor();
  assert.equal(await page.getByRole("link", { name: /Register a new depot/ }).count(), 0,
    "Public registration must remain unavailable for the pilot");
  const setupDepot = page.getByRole("link", { name: new RegExp(businessName) });
  await setupDepot.getByText("Setup in progress · Owner", { exact: true }).waitFor();
  await setupDepot.getByText("Open depot", { exact: true }).waitFor();
  assert.equal(await setupDepot.getAttribute("href"), depot);
  await setupDepot.click();
  await page.waitForURL(APP + depot);
  const continueSetup = page.getByRole("link", { name: "Continue setup" });
  assert.equal(await continueSetup.getAttribute("href"), depot + "/drinks");
  assert.equal(await page.getByRole("link", { name: "Record a sale" }).count(), 0);
  await continueSetup.click();
  const home = page.getByRole("region", { name: "Set up your depot" });
  await home.waitFor();
  assert.equal(await page.getByRole("heading", { name: "Choose the drinks you sell" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Save crate type" }).count(), 0);
  await home.getByRole("link", { name: /Review opening setup/ }).click();
  await page.waitForURL(`**${depot}/opening`);
  await page.getByRole("button", { name: "Activate depot" }).waitFor({ state: "hidden" });
  assert.equal(sql(`select status from private.businesses where id='${businessId}'`), "setup");
  await page.goto(APP + depot + "/drinks");
  await home.getByRole("link", { name: "Choose your first drink", exact: true }).click();
  await page.waitForURL(`**${depot}/drinks/catalogue`);
  const chooseDrinks = page.getByRole("heading", { name: "Choose the drinks you sell" });
  await chooseDrinks.waitFor();
  assert.equal(await home.count(), 0);
  const search = page.getByRole("searchbox", { name: "Search drinks or breweries" });
  const selectGoldberg = page.getByRole("checkbox", { name: "Select Goldberg", exact: true });
  const saveChoices = page.getByRole("button", { name: "Save choices" });
  assert.equal(await selectGoldberg.locator("..").evaluate((option) => getComputedStyle(option).display), "flex",
    "The catalogue image, label and checkbox must share one compact row");
  await search.fill("nonexistent test drink");
  await page.getByText("No matching drinks.", { exact: false }).waitFor();
  await search.fill("Goldberg");
  await selectGoldberg.check();
  await page.getByText("1 drink selected", { exact: true }).waitFor();
  await search.fill("");
  const secondDrink = page.getByRole("checkbox", { name: "Select 33", exact: true });
  await secondDrink.check();
  await page.getByText("2 drinks selected", { exact: true }).waitFor();
  await saveChoices.click();
  await page.getByRole("heading", { name: "Your selected drinks" }).waitFor();
  await page.getByText("Drink choices saved on this device.", { exact: false }).first().waitFor();
  await page.getByRole("heading", { name: "Waiting for packaging confirmation" }).waitFor();
  for (const control of [
    page.getByRole("link", { name: "Setup checklist", exact: true }),
    page.getByRole("button", { name: "Edit choices", exact: true }),
  ]) {
    assert.deepEqual(await control.evaluate((el) => ({
      decoration: getComputedStyle(el).textDecorationLine,
      touchTarget: el.getBoundingClientRect().height >= 44,
    })), { decoration: "none", touchTarget: true });
  }
  assert.equal(await page.getByText("Price not set", { exact: true }).count(), 0);
  assert.equal(await page.getByRole("link", { name: "Set up Goldberg" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Save crate type" }).count(), 0);
  for (const table of ["products", "crate_types", "stock"]) {
    assert.equal(sql(`select count(*) from public.${table} where business_id='${businessId}'`), "0",
      "Saving drink choices must not create records in " + table);
  }
  await page.getByRole("link", { name: "Setup checklist", exact: true }).click();
  await home.getByRole("heading", { name: "2 drink choices saved", exact: true }).waitFor();
  const reviewChoices = home.getByRole("link", { name: "Review saved choices", exact: true });
  assert.equal(await reviewChoices.evaluate(el => el.classList.contains("primary")), false);
  assert.equal(await home.getByRole("link", { name: "Count drinks", exact: true }).count(), 0);
  console.log("PASS: saved choices are secondary and missing packaging does not create a fake count action or loop.");
  await home.getByText("0 of 4 complete", { exact: true }).waitFor();
  await home.getByText("In progress", { exact: true }).waitFor();
  assert.equal(await home.getByRole("link", { name: "Choose your first drink", exact: true }).count(), 0);
  await page.reload();
  await home.getByRole("link", { name: "Review saved choices", exact: true }).click();
  await page.getByRole("heading", { name: "Your selected drinks" }).waitFor();
  assert.equal(await page.getByText("Drink choices saved on this device.", { exact: false }).count(), 0);
  await page.getByRole("button", { name: "Edit choices" }).click();
  await selectGoldberg.and(page.locator(":checked")).waitFor();
  await secondDrink.and(page.locator(":checked")).waitFor();
  await selectGoldberg.uncheck();
  await secondDrink.uncheck();
  await saveChoices.click();
  await page.getByText("No new drinks selected.", { exact: true }).waitFor();
  await page.getByRole("link", { name: "Setup checklist", exact: true }).click();
  await home.getByRole("link", { name: "Choose your first drink", exact: true }).click();
  await chooseDrinks.waitFor();
  assert.equal(await page.getByRole("button", { name: "Review saved choices", exact: true }).count(), 0);
  await selectGoldberg.check();
  await secondDrink.check();
  console.log("PASS: the checklist resumes two saved choices without counting them as complete or replaying the save toast; clearing the last choice restores first-drink setup.");
  await saveChoices.click();
  await page.getByRole("link", { name: "Setup checklist", exact: true }).click();
  await home.waitFor();
  console.log("PASS: owners can choose and save actual catalogue drinks with no crate prerequisite or database writes.");
  await page.getByRole("link", { name: "Packaging settings" }).click();
  await page.getByRole("heading", { name: "Packaging settings" }).waitFor();
  await page.getByLabel("Crate name").fill("E2E physical crate");
  await page.getByLabel("Brewery").fill("NBL");
  await page.getByLabel("Bottle pockets").fill("20");
  await page.getByRole("button", { name: "Save crate type" }).click();
  await chooseDrinks.waitFor();
  await selectGoldberg.and(page.locator(":checked")).waitFor();
  assert.equal(await selectGoldberg.isChecked(), true);
  await page.getByRole("button", { name: "Review saved choices", exact: true }).click();
  await page.getByRole("heading", { name: "Your selected drinks" }).waitFor();
  assert.equal(await page.getByText("Drink choices saved on this device.", { exact: false }).count(), 0,
    "Opening existing choices must not announce a new save");
  await page.getByRole("link", { name: "Set up Goldberg", exact: true }).click();
  await page.getByLabel("Exact physical crate").selectOption({ index: 1 });
  await page.getByLabel("Bottles per crate").fill("20");
  await page.getByLabel("Your selling price per full crate").fill("8000");
  await page.getByLabel("Selling price per loose bottle").fill("500");
  await page.getByLabel("Customers return empty bottles").check();
  await page.getByLabel("Returnable bottle type").fill("E2E empty bottle");
  await page.getByRole("button", { name: "Add drink to this depot" }).click();
  await page.waitForURL(`**${depot}/drinks?priced=*`);
  await home.waitFor();
  await page.getByText("Selling price is set for Goldberg.", { exact: false }).waitFor();
  assert.equal(sql(`select count(*) from public.stock where business_id='${businessId}'`), "0",
    "Saving the price must not create stock");
  assert.equal(sql(`select status from private.businesses where id='${businessId}'`), "setup");
  assert.equal(await page.getByRole("link", { name: "Record a sale" }).count(), 0);
  await home.getByRole("link", { name: "Count drinks", exact: true }).waitFor();
  const nextSetup = home.getByRole("region", { name: "Next setup step" });
  assert.equal(await nextSetup.getByRole("link", { name: "Count drinks", exact: true }).getAttribute("href"), depot + "/stock");
  assert.equal(await nextSetup.getByRole("link", { name: /Review|Check starting records/ }).count(), 0);
  console.log("PASS: actionable drink count leads the setup checklist ahead of review.");
  await page.goto(APP + depot + "/drinks/catalogue?review=1");
  const savedNext = page.getByRole("region", { name: "Count drinks", exact: true });
  assert.equal(await savedNext.getByRole("link", { name: "Count drinks", exact: true }).getAttribute("href"), depot + "/stock");
  assert.equal(await page.getByRole("link", { name: "Back to setup", exact: true }).count(), 0);
  console.log("PASS: saved choices direct ready owners to the same count without a review loop.");
  await page.getByRole("link", { name: "Setup checklist", exact: true }).click();
  await page.getByRole("link", { name: "Depot Home", exact: true }).click();
  await page.waitForURL(APP + depot);
  const countNext = page.getByRole("link", { name: "Count what’s on hand", exact: true });
  await countNext.waitFor();
  assert.equal(await countNext.getAttribute("href"), depot + "/stock");
  assert.equal(await page.getByRole("link", { name: "Setup checklist", exact: true }).getAttribute("href"), depot + "/drinks");
  await page.getByRole("link", { name: /^(Switch depot|Your depots)$/ }).click();
  await page.waitForURL(APP + "/businesses");
  await setupDepot.click();
  await page.waitForURL(APP + depot);
  await countNext.waitFor();
  await page.reload();
  await countNext.waitFor();
  assert.equal(await page.getByRole("link", { name: "Record a sale" }).count(), 0);
  await countNext.click();
  await page.waitForURL(APP + depot + "/stock");
  await page.getByRole("heading", { name: "Count your starting stock" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Sign out", exact: true }).count(), 1);
  const checklistControl = page.getByRole("link", { name: "Setup checklist", exact: true });
  assert.equal(await checklistControl.evaluate((link) => getComputedStyle(link).textDecorationLine), "none");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log("PASS: the count shortcut survives returning to Depot Home, re-opening it from the picker and reloading; price saves do not change stock or enable sales.");

  await page.getByText("Needs setup", { exact: true }).waitFor();
  await page.getByText("33", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^33(?: |$)/ }).count(), 0);
  const drinkRow = page.getByRole("button", { name: /^Goldberg / });
  await drinkRow.click();
  const full = page.getByLabel("Full crates", { exact: true });
  const loose = page.getByLabel("Loose bottles", { exact: true });
  const confirmCount = page.getByRole("button", { name: "Confirm starting count", exact: true });
  assert.equal(await full.inputValue(), "");
  assert.equal(await loose.inputValue(), "");
  assert.equal(await confirmCount.isEnabled(), false);
  await full.fill("2");
  await loose.fill("20");
  await page.getByText("Total: 60 bottles", { exact: true }).waitFor();
  assert.equal(await confirmCount.isEnabled(), true);
  await loose.fill("2147483647");
  await page.getByText("This count is too large to save.", { exact: true }).waitFor();
  assert.equal(await confirmCount.isEnabled(), false);
  await loose.fill("3");
  await page.getByText("Total: 43 bottles", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Change drink", exact: true }).click();
  await drinkRow.click();
  assert.equal(await full.inputValue(), "", "Old quantities must not transfer to another drink selection");
  assert.equal(await loose.inputValue(), "");
  await full.fill("0");
  await loose.fill("43");
  await page.getByText("Total: 43 bottles", { exact: true }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Empty crates", exact: true }).count(), 0);
  assert.equal(await page.getByRole("heading", { name: "Empty bottles", exact: true }).count(), 0);
  await confirmCount.click();
  const receipt = page.getByRole("region", { name: "Saved starting count" });
  await receipt.getByRole("heading", { name: "Goldberg counted", exact: true }).waitFor();
  await receipt.getByText("43 bottles saved", { exact: true }).waitFor();
  await receipt.getByText("0 full crates · 43 loose bottles", { exact: true }).waitFor();
  assert.equal(sql(`select crates::text || '|' || loose_bottles::text
    from private.business_product_stock_counts where business_id='${businessId}'`), "0|43");
  console.log("PASS: opening count preserves a pile of loose bottles and does not invent full crates.");
  assert.equal(await confirmCount.count(), 0, "Do not advance until the owner acknowledges the receipt");
  assert.equal(sql(`select sum(total_bottles) from public.stock where business_id='${businessId}'`), "43");
  assert.equal(await receipt.getByRole("button", { name: "Count empty crates", exact: true }).count(), 0);
  const finishSetup = receipt.getByRole("link", { name: "Finish drink setup", exact: true });
  assert.equal(await finishSetup.getAttribute("href"), depot + "/drinks/catalogue?review=1");
  await finishSetup.click();
  await page.getByRole("link", { name: "Set up 33", exact: true }).click();
  await page.getByLabel("Exact physical crate").selectOption({ index: 1 });
  await page.getByLabel("Bottles per crate").fill("20");
  await page.getByLabel("Your selling price per full crate").fill("5000");
  await page.getByRole("button", { name: "Add drink to this depot" }).click();
  await page.waitForURL(`**${depot}/drinks?priced=*`);
  await home.getByRole("link", { name: "Count drinks", exact: true }).click();
  await page.getByText("1 of 2 counted", { exact: true }).waitFor();
  assert.equal(await drinkRow.count(), 0, "A recorded drink must not offer another opening count");
  await page.getByRole("button", { name: /^33 / }).click();
  await full.fill("0");
  await loose.fill("0");
  await confirmCount.click();
  await receipt.getByRole("heading", { name: "33 counted", exact: true }).waitFor();
  await receipt.getByText("0 bottles saved", { exact: true }).waitFor();
  await receipt.getByRole("button", { name: "Count empty crates", exact: true }).click();
  console.log("PASS: opening stock stays on drinks while a saved choice needs setup and offers empty crates only after all selected drinks are counted.");

  async function countEmpty(resource, label, value) {
    await page.getByLabel(resource).selectOption({ index: 1 });
    const count = page.getByLabel(label, { exact: true });
    assert.equal(await count.inputValue(), "", "Zero must be entered deliberately");
    await count.fill(value);
    await confirmCount.click();
    await receipt.waitFor();
  }
  await countEmpty("Which empty crate type?", "Empty crates in the depot", "0");
  await receipt.getByText("0 crates saved", { exact: true }).waitFor();
  await receipt.getByRole("button", { name: "Count empty bottles", exact: true }).click();
  await countEmpty("Which empty bottle type?", "Empty bottles in the depot", "5");
  await receipt.getByText("5 bottles saved", { exact: true }).waitFor();
  assert.equal(await receipt.getByRole("link", { name: "Back to setup checklist", exact: true }).getAttribute("href"), depot + "/drinks");
  console.log("PASS: saved drink rows lead directly to fresh inputs; pending packaging stays read-only, totals match, and a counted drink is not offered again.");
  console.log("PASS: confirmed receipts name each saved item and its amount; the owner chooses the next count, including an explicit zero, without reloading.");
  await page.getByRole("link", { name: "Depot Home", exact: true }).click();
  await page.waitForURL(APP + depot);
  await page.getByRole("link", { name: "Continue setup", exact: true }).waitFor();
  assert.equal(await countNext.count(), 0, "All confirmed counts must clear the Depot Home shortcut");
  console.log("PASS: completed counts, including a confirmed zero, remove the count shortcut.");

  await page.goto(APP + depot + "/customers");
  const customerForm = page.locator("#add-customer");
  const contactButton = customerForm.getByRole("button", { name: "Add from contacts", exact: true });
  assert.equal(await contactButton.count(), 0, "Manual customer entry stays available without a browser picker");
  await page.addInitScript(() => {
    let calls = 0;
    Object.defineProperty(navigator, "contacts", { configurable: true, value: {
      async select(properties, options) {
        if (properties.join(",") !== "name,tel" || options.multiple !== false) throw Error("Overbroad contact request");
        if (!navigator.userActivation.isActive) throw Error("Missing user activation");
        if (calls === 0) { calls++; return []; }
        if (calls === 1) { calls++; return [{ name: [], tel: [] }]; }
        if (calls === 2) { calls++; throw new DOMException("Blocked", "NotAllowedError"); }
        calls++;
        return [{ name: ["E2E opening customer"], tel: ["08000000005", "08000000006"] }];
      },
    } });
  });
  await page.reload();
  const contactName = customerForm.getByLabel("Customer name", { exact: true });
  const contactPhone = customerForm.getByLabel(/^Phone number(?:\s*\(optional\))?$/);
  await customerForm.getByRole("button", { name: "Save customer", exact: true }).click();
  const nameError = customerForm.locator("#setup-customer-name-error");
  await nameError.waitFor({ state: "visible" });
  await page.waitForFunction(() => document.activeElement?.id === "setup-customer-name");
  assert.equal(await contactName.getAttribute("aria-describedby"), "setup-customer-name-error");
  await contactName.fill("Unsaved manual name");
  await contactPhone.fill("08000000009");
  await contactButton.click();
  assert.equal(await contactName.inputValue(), "Unsaved manual name", "Cancel must leave existing input alone");
  assert.equal(await contactPhone.inputValue(), "08000000009");
  await contactButton.click();
  await customerForm.getByRole("status").filter({ hasText: "No contact details shared" }).waitFor();
  assert.equal(await contactName.inputValue(), "Unsaved manual name");
  await contactButton.click();
  await customerForm.getByRole("status").filter({ hasText: "Couldn’t open contacts" }).waitFor();
  assert.equal(await contactPhone.inputValue(), "08000000009");
  await contactButton.click();
  const numberChoice = customerForm.getByRole("group", { name: "Choose a phone number" });
  await numberChoice.getByRole("button", { name: "+2348000000006", exact: true }).click();
  assert.equal(await contactName.inputValue(), "E2E opening customer");
  assert.equal(await contactPhone.inputValue(), "+2348000000006");
  assert.equal(sql("select count(*) from public.customers where name='E2E opening customer'"), "0");
  await page.getByRole("button", { name: "Save customer" }).click();
  console.log("PASS: one contact fills editable customer fields, cancellation leaves input intact, and Save creates the record.");
  const openingLink = page.getByRole("link", { name: /Record old balances for E2E opening customer/ });
  await openingLink.waitFor();
  const duplicatePage = await page.context().newPage();
  try {
    await duplicatePage.addInitScript(() => Object.defineProperty(navigator, "contacts", { configurable: true, value: {
      async select() { return [{ name: ["Same phone, different contact name"], tel: ["08000000006"] }]; },
    } }));
    await duplicatePage.goto(APP + depot + "/customers");
    const duplicateForm = duplicatePage.locator("#add-customer");
    await duplicateForm.getByRole("button", { name: "Add from contacts" }).click();
    const matches = duplicateForm.getByRole("region", { name: "Possible matches" });
    await matches.getByText("Use the existing account if this is the same customer.").waitFor();
    await matches.getByRole("link", { name: /E2E opening customer/ }).waitFor();
    assert.equal(await duplicateForm.getByRole("button", { name: "Save as a different customer" }).isDisabled(), true);
    assert.equal(sql("select count(*) from public.customers where phone='+2348000000006'"), "1");
    assert.equal(sql("select count(*) from public.customers where name='Same phone, different contact name'"), "0");
  } finally {
    await duplicatePage.close();
  }
  console.log("PASS: contact picker errors leave inputs editable; a repeat contact offers the existing customer.");
  await openingLink.click();
  assert.equal(await page.getByLabel("Customer owes depot").inputValue(), "");
  assert.equal(await page.getByLabel("Refundable deposit held").inputValue(), "");
  assert.equal(await page.getByRole("button", { name: "Confirm opening balances" }).isDisabled(), true);
  await page.getByLabel("Customer owes depot").fill("1200");
  await page.getByLabel("Refundable deposit held").fill("300");
  await page.getByRole("button", { name: "+ Add empty crates", exact: true }).click();
  await page.getByLabel("Choose empty crates type", { exact: true }).selectOption({ index: 1 });
  await page.locator("#owed-crate-quantity-0").fill("2");
  await page.getByRole("button", { name: "+ Add empty bottles", exact: true }).click();
  await page.getByLabel("Choose empty bottles type", { exact: true }).selectOption({ index: 1 });
  await page.locator("#owed-bottle-quantity-0").fill("7");
  await page.getByLabel(/Source or note/).fill("Previous notebook balance");
  await page.getByLabel(/I checked these previous balances/).check();
  const openingForm=page.locator("form").filter({has:page.getByRole("button",{name:"Confirm opening balances",exact:true})});
  const originalRequest=await openingForm.getAttribute("data-opening-request-id");
  const originalDate=await openingForm.getAttribute("data-opening-business-date");
  assert.match(originalRequest,/^[a-f0-9-]{36}$/);
  assert.match(originalDate,/^\d{4}-\d{2}-\d{2}$/);
  const crateChoice=await page.getByLabel("Choose empty crates type",{exact:true}).inputValue();
  const bottleChoice=await page.getByLabel("Choose empty bottles type",{exact:true}).inputValue();
  // Above the integer limit: browser permits entering it, server rejects it
  // before the RPC. Neither the other money field nor the review should vanish.
  await page.getByLabel("Customer owes depot").fill("2147483648");
  await page.getByRole("button",{name:"Confirm opening balances",exact:true}).click();
  await openingForm.getByRole("alert").filter({hasText:"Enter valid whole-naira amounts, including zero."}).waitFor();
  assert.equal(await page.getByLabel("Customer owes depot").inputValue(),"2147483648");
  assert.equal(await page.getByLabel("Refundable deposit held").inputValue(),"300");
  assert.equal(await page.getByLabel(/Source or note/).inputValue(),"Previous notebook balance");
  assert.equal(await page.getByLabel("Choose empty crates type",{exact:true}).inputValue(),crateChoice);
  assert.equal(await page.locator("#owed-crate-quantity-0").inputValue(),"2");
  assert.equal(await page.getByLabel("Choose empty bottles type",{exact:true}).inputValue(),bottleChoice);
  assert.equal(await page.locator("#owed-bottle-quantity-0").inputValue(),"7");
  assert.equal(await page.getByLabel(/I checked these previous balances/).isChecked(),true);
  assert.equal(await openingForm.getAttribute("data-opening-request-id"),originalRequest);
  assert.equal(await openingForm.getAttribute("data-opening-business-date"),originalDate);
  assert.equal(sql(`select count(*) from public.customer_opening_balances o join public.customers c on c.id=o.customer_id where o.business_id='${businessId}' and c.name='E2E opening customer'`),"0");
  await page.getByLabel("Customer owes depot").fill("1200");
  // Race two genuine tabs on the same synthetic customer without changing
  // the writer or faking a response. The second must check the saved record.
  const staleOpening=await page.context().newPage();
  await staleOpening.goto(page.url());
  await staleOpening.getByLabel("Customer owes depot").fill("999");
  await staleOpening.getByLabel("Refundable deposit held").fill("10");
  await staleOpening.getByLabel(/Source or note/).fill("Stale tab");
  await staleOpening.getByLabel(/I checked these previous balances/).check();
  await page.getByRole("button", { name: "Confirm opening balances" }).click();
  await page.waitForURL(url=>url.pathname===depot+"/customers" && url.searchParams.get("opened")==="1");
  await page.getByRole("status").filter({hasText:"Opening balances saved."}).waitFor();
  const reviewSavedOpening = page.getByRole("link",{name:"Review opening for E2E opening customer",exact:true});
  const savedCustomerOpeningUrl = await reviewSavedOpening.getAttribute("href");
  assert.match(savedCustomerOpeningUrl, /\/customers\/[a-f0-9-]{36}\/opening$/);
  const readExactCustomerOpening = () => sql(`select json_build_object(
    'day', o.business_date, 'request', o.request_id, 'crates', o.crates, 'bottles', o.bottles
  ) from public.customer_opening_balances o
  join public.customers c on c.id=o.customer_id and c.business_id=o.business_id
  where o.business_id='${businessId}' and c.name='E2E opening customer'`);
  const beforeReview = readExactCustomerOpening();
  const openingRecord = JSON.parse(beforeReview);
  assert.equal(openingRecord.request,originalRequest);
  assert.equal(openingRecord.day,originalDate);
  assert.equal(openingRecord.crates[0]?.quantity, 2);
  assert.equal(openingRecord.bottles[0]?.quantity, 7);
  try {
    await staleOpening.getByRole("button",{name:"Confirm opening balances",exact:true}).click();
    await staleOpening.getByText("The opening was not confirmed. Check the customer's saved balances before retrying.",{exact:true}).waitFor();
    assert.equal(await staleOpening.getByLabel("Customer owes depot").inputValue(),"999");
    assert.equal(await staleOpening.getByLabel("Refundable deposit held").inputValue(),"10");
    assert.equal(await staleOpening.getByLabel(/Source or note/).inputValue(),"Stale tab");
    const check=staleOpening.getByRole("link",{name:"Check saved opening",exact:true});
    assert.equal(await check.getAttribute("href"),savedCustomerOpeningUrl);
    const popup=staleOpening.waitForEvent("popup");
    await check.click();
    const savedTab=await popup;
    try {
      const card=savedTab.getByRole("region",{name:"Saved customer opening",exact:true});
      await card.getByText("Opening balances already recorded",{exact:true}).waitFor();
      await card.getByText("₦1,200",{exact:true}).waitFor();
      await card.getByText("₦300",{exact:true}).waitFor();
      assert.equal(await card.locator("time").getAttribute("datetime"),openingRecord.day);
      assert.equal(await savedTab.getByRole("button",{name:"Confirm opening balances",exact:true}).count(),0);
      assert.equal(readExactCustomerOpening(),beforeReview);
      assert.equal(sql(`select count(*) from public.customer_opening_balances o join public.customers c on c.id=o.customer_id where o.business_id='${businessId}' and c.name='E2E opening customer'`),"1");
      assert.equal(await staleOpening.getByLabel("Customer owes depot").inputValue(),"999","Checking must not erase the stale draft.");
    } finally {await savedTab.close();}
  } finally {await staleOpening.close();}
  console.log("PASS: invalid opening retains all entered financial and empty balances; a second stale tab opens the existing saved read-only opening without another write.");
  await reviewSavedOpening.click();
  for (const pass of [0, 1]) {
    if (pass) await page.reload();
    const card = page.getByRole("region", {name:"Saved customer opening", exact:true});
    await card.getByText("These are the balances recorded at setup, not what the customer owes today.", {exact:true}).waitFor();
    assert.equal(await card.locator("time").getAttribute("datetime"),openingRecord.day);
    for (const [label,entry] of [
      ["Crates owed at opening",openingRecord.crates[0]],
      ["Bottles owed at opening",openingRecord.bottles[0]],
    ]) {
      const group = card.getByRole("region",{name:label,exact:true});
      const name = group.getByText(entry.name,{exact:true});
      assert.equal(await name.locator("xpath=following-sibling::dd[1]").innerText(),String(entry.quantity));
    }
    assert.equal(await page.getByRole("button",{name:"Confirm opening balances"}).count(),0);
    assert.equal(readExactCustomerOpening(),beforeReview,"Review must not replace the opening snapshot");
  }
  assert.equal((await otherOwnerPage.goto(APP+savedCustomerOpeningUrl)).status(),404);
  await page.getByRole("link",{name:"Back to customers",exact:true}).click();
  console.log("PASS: an owner reviews their exact saved opening crate, bottle and date without writing, and another owner is denied.");

  const foreignOpening = await otherOwnerPage.goto(APP + depot + "/opening");
  assert.equal(foreignOpening?.status(), 404, "Opening balances must stay private to their depot");

  await page.getByRole("link", { name: /Review opening balances/ }).click();
  const review = page.getByRole("region", { name: "Confirm your opening records" });
  await review.waitFor();
  const statements = await review.getByRole("checkbox").all();
  assert.equal(statements.length, 5, "Owner review must request all five acknowledgments");
  for (const statement of statements) await statement.check();
  await review.getByLabel("Type the exact business name to confirm").fill(businessName);
  await review.getByRole("button", { name: "Record owner review" }).click();
  const activate = page.getByRole("button", { name: "Activate depot" });
  await activate.waitFor();
  assert.equal(sql(`select status from private.businesses where id='${businessId}'`), "setup",
    "Owner review must not activate the depot by itself");
  // A real activation may commit even when the owner's connection drops.
  // Recover from the normal authenticated depot picker, never resubmit it.
  const activationUrl = page.url();
  assert.equal(new URL(activationUrl).origin, APP);
  assert.ok(new URL(activationUrl).pathname.startsWith(depot + "/opening"));
  const activationForm = activate.locator("xpath=ancestor::form[1]");
  const activationRequest = await activationForm.locator('input[name="request_id"]').inputValue();
  assert.match(activationRequest, /^[0-9a-f-]{36}$/);
  const recordedReview = JSON.parse(sql(`select jsonb_build_object('actor',actor_id,'request',request_id)
    from private.business_opening_owner_reviews where business_id='${businessId}'`));
  const openingLedger = () => sql(`select jsonb_build_object(
    'stock', (select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from public.stock t where business_id='${businessId}'),
    'crateStock', (select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from public.empty_crate_stock t where business_id='${businessId}'),
    'bottleStock', (select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from public.empty_bottle_stock t where business_id='${businessId}'),
    'opening', (select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from public.customer_opening_balances t where business_id='${businessId}'),
    'moneyOwed', (select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from public.money_owed t where business_id='${businessId}'),
    'movements', (select count(*) from public.stock_movements where business_id='${businessId}'),
    'sales', (select count(*) from public.sales where business_id='${businessId}')
  )`);
  const activationAudit = () => JSON.parse(sql(`select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb)
    from private.business_opening_activations a where business_id='${businessId}'`));
  const beforeActivation = openingLedger();
  assert.equal(activationAudit().length, 0);
  let activationRequests = 0;
  let committedActivation;
  let signalActivation;
  const activationDropped = new Promise(resolve => { signalActivation = resolve; });
  const dropActivationResponse = async route => {
    if (route.request().method() !== "POST" || !route.request().headers()["next-action"]) {
      await route.continue();
      return;
    }
    try {
      activationRequests++;
      assert.equal(activationRequests, 1, "Only one activation may reach the real server");
      const response = await route.fetch({ maxRetries: 0 });
      assert.ok(response.ok(), "The real activation request did not complete");
      assert.equal(sql(`select status from private.businesses where id='${businessId}'`), "active");
      const rows = activationAudit();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].request_id, activationRequest);
      assert.equal(rows[0].review_request_id, recordedReview.request);
      assert.equal(rows[0].actor_id, recordedReview.actor);
      assert.equal(openingLedger(), beforeActivation, "Activation must not repost opening balances or stock");
      committedActivation = rows;
      await route.abort("connectionreset");
      signalActivation(null);
    } catch (error) {
      await route.abort().catch(() => {});
      signalActivation(error);
    }
  };
  await page.route(activationUrl, dropActivationResponse);
  try {
    await activate.click();
    const error = await Promise.race([activationDropped, delay(20000, new Error("Activation response was not intercepted"))]);
    if (error) throw error;
  } finally {
    await page.unroute(activationUrl, dropActivationResponse);
  }
  assert.equal(activationRequests, 1);
  assert.equal((await page.goto(APP + "/businesses")).status(), 200);
  await page.getByRole("heading", { name: "Choose your depot" }).waitFor();
  assert.deepEqual(activationAudit(), committedActivation);
  assert.equal(openingLedger(), beforeActivation);
  assert.equal(await page.getByRole("button", { name: "Activate depot", exact: true }).count(), 0);
  const activeDepot = page.getByRole("link", { name: new RegExp(businessName) });
  await activeDepot.getByText("Active depot · Owner", { exact: true }).waitFor();
  await activeDepot.getByText("Open depot", { exact: true }).waitFor();
  assert.equal(await activeDepot.getAttribute("href"), depot);
  await activeDepot.click();
  await page.waitForURL(APP + depot);
  const pausedSale = page.getByRole("region", { name: "Start a sale", exact: true })
    .getByRole("button", { name: /Sales aren’t available yet/ });
  await pausedSale.waitFor();
  assert.equal(await pausedSale.isDisabled(), true);
  assert.equal(await page.getByRole("link", { name: "Record a sale" }).count(), 0);
  const homePages = page.getByRole("navigation", { name: "Shop pages", exact: true });
  assert.equal(await homePages.getByRole("link", { name: "Customers", exact: true }).getAttribute("href"), depot + "/customers");
  assert.equal(await homePages.getByRole("link", { name: "Stock", exact: true }).getAttribute("href"), depot + "/stock");
  assert.equal(sql(`select status from private.businesses where id='${businessId}'`), "active");
  assert.equal(sql(`select sum(total_bottles) from public.stock where business_id='${businessId}'`), "43");
  assert.equal(sql(`select amount::int from public.money_owed where business_id='${businessId}'`), "1200");
  assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`), "0");
  assert.deepEqual(activationAudit(), committedActivation, "Opening the active depot must not repeat activation");
  assert.equal(openingLedger(), beforeActivation, "Recovered activation keeps all opening records unchanged");
  assert.equal((await otherOwnerPage.goto(APP + depot + "/opening")).status(), 404);
  console.log("PASS: lost activation response recovered through the signed depot picker, exact immutable owner review/activation and unchanged opening ledgers; sales remain paused and foreign owner denied.");
  const assertSalesShortcuts = async (allowed) => {
    // Follow actual Home links; the shared Customers directory uses the shop navigation.
    for (const [label, suffix, heading] of [
      ["Customers", "/customers", "Customers"],
      ["Stock", "/stock", "Current stock"],
    ]) {
      const link = homePages.getByRole("link", { name: label, exact: true });
      await link.click();
      await page.waitForURL(APP + depot + suffix);
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
      const sale = page.getByRole("link", { name: /Record a sale/ });
      assert.equal(await sale.count(), allowed ? 1 : 0, label + " must follow the depot’s sales gate");
      if (allowed) assert.equal(await sale.getAttribute("href"), depot + "/sales");
      else if (suffix === "/customers") await page.getByText("E2E opening customer", { exact: true }).waitFor();
      else {
        const goldberg = page.getByRole("list", { name: "Drinks on hand" }).getByRole("listitem")
          .filter({ has: page.getByRole("heading", { name: "Goldberg", exact: true }) });
        // The stock row stacks the crate count and the loose-bottle count on separate lines.
        await goldberg.getByText("2 crates", { exact: true }).waitFor();
        await goldberg.getByText("+ 3 bottles", { exact: true }).waitFor();
      }
      if (suffix === "/customers") {
        await page.getByRole("heading",{name:"Your customers",exact:true}).waitFor();
        assert.equal(await page.getByRole("link",{name:"Depot Home",exact:true}).count(),0);
        const directory = page.getByRole("region",{name:"Customer list",exact:true});
        const addCustomer = directory.getByRole("link",{name:"Add customer",exact:true});
        await addCustomer.locator('svg[data-customer-icon="person-add"][aria-hidden="true"]').waitFor();
        await directory.getByRole("search",{name:"Find a customer",exact:true})
          .locator('svg[data-customer-icon="search"][aria-hidden="true"]').waitFor();
        const customerCard = directory.getByRole("link",{name:"View account for E2E opening customer",exact:true});
        await customerCard.waitFor();
        if (await customerCard.getByText("Money owed",{exact:true}).count()) {
          await customerCard.locator('svg[data-customer-icon="money"][aria-hidden="true"]').waitFor();
        }
        assert.match(await customerCard.getAttribute("href"), /\/customers\/[0-9a-f-]{36}\/pay$/);
      }
      const homeLink=page.getByRole("navigation",{name:/^(Mobile shop|Shop)$/}).getByRole("link",{name:"Home",exact:true}).filter({visible:true});
      assert.equal(await homeLink.getAttribute("href"),depot);
      // Use keyboard activation; Next’s dev-only indicator overlays this mobile corner in CI.
      await homeLink.press("Enter");
      await page.waitForURL(APP + depot);
    }
  };
  await assertSalesShortcuts(false);
  // Real owner-only price editor works even while this active depot's sale gate is off.
  const deniedPriceEditor = await otherOwnerPage.goto(APP + depot + "/prices/manage");
  assert.equal(deniedPriceEditor?.status(),404,"Another owner opened this depot's selling-price editor");
  await homePages.getByRole("link",{name:"Stock",exact:true}).click();
  await page.getByRole("link",{name:"Edit selling prices",exact:true}).click();
  await page.getByRole("heading",{name:"Selling prices",exact:true}).waitFor();
  const filterPrices=page.getByRole("textbox",{name:"Find a drink",exact:true});
  const priceList=page.getByRole("list",{name:"Crate selling prices"});
  const priceRow=priceList.locator("details").filter({hasText:"Goldberg"});
  await priceRow.waitFor();
  await filterPrices.fill("No such fixture drink");
  await page.getByText("No drinks match that search.",{exact:true}).waitFor();
  assert.equal(await priceRow.count(),0);
  assert.equal(new URL(page.url()).searchParams.has("q"),false,"Typing must filter without submitting a navigation");
  await page.getByRole("button",{name:"Clear drink search",exact:true}).click();
  await priceRow.waitFor();
  assert.equal(await filterPrices.inputValue(),"");
  const needsPriceButton=page.getByRole("button",{name:/^Needs price/});
  await needsPriceButton.click();
  await needsPriceButton.and(page.locator('[aria-pressed="true"]')).waitFor();
  assert.equal(await priceRow.count(),0,"A priced drink must not appear in Needs price");
  await page.getByRole("button",{name:"All drinks",exact:true}).click();
  await filterPrices.fill("Goldberg");
  await priceRow.waitFor();
  assert.equal(await priceList.getByRole("listitem").count(),1);
  await priceRow.getByText("₦8,000",{exact:true}).waitFor();
  async function saveGoldbergPrice(newPrice, displayed) {
    const input=priceRow.getByRole("textbox",{name:/^New crate price \(₦\).*Goldberg/});
    if (!(await input.isVisible())) await priceRow.locator("summary").click();
    await input.fill(newPrice);
    await priceRow.getByRole("button",{name:"Save price",exact:true}).click();
    await priceRow.getByText(displayed,{exact:true}).waitFor();
    await page.getByRole("status").filter({hasText:"Selling price saved."}).waitFor();
  }
  // Two signed tabs hold the same revision. The first save wins; the
  // second receives one ordinary conflict and must not overwrite it.
  const staleCratePage = await page.context().newPage();
  try {
    await staleCratePage.goto(APP+depot+"/prices/manage");
    const staleRow = staleCratePage.getByRole("list",{name:"Crate selling prices"}).locator("details").filter({hasText:"Goldberg"});
    await staleRow.getByText("₦8,000",{exact:true}).waitFor();
    const staleInput = staleRow.getByRole("textbox",{name:/^New crate price \(₦\).*Goldberg/});
    if (!(await staleInput.isVisible())) await staleRow.locator("summary").click();
    await staleInput.fill("8200");
    await saveGoldbergPrice("8100","₦8,100");
    await staleRow.getByRole("button",{name:"Save price",exact:true}).click();
    await staleCratePage.getByRole("alert").filter({hasText:"This price changed while you were editing. Review the latest price before saving."}).waitFor();
    assert.equal(sql(`select full_crate_price from public.products where business_id='${businessId}' and is_active and name='Goldberg'`),"8100");
  } finally {
    await staleCratePage.close();
  }
  assert.equal(sql(`select sum(total_bottles) from public.stock where business_id='${businessId}'`),"43");
  assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`),"0");
  await saveGoldbergPrice("8000","₦8,000");
  const retailGoldberg = sql(`select id from public.products where business_id='${businessId}' and is_active and name='Goldberg'`);
  assert.match(retailGoldberg,/^[0-9a-f-]{36}$/);
  const focusedRetailUrl = APP + depot + "/prices/manage?unit=bottle&product=" + retailGoldberg;
  const foreignRetail = await otherOwnerPage.goto(focusedRetailUrl);
  assert.equal(foreignRetail?.status(),404);
  await page.goto(focusedRetailUrl);
  const retailList = page.getByRole("list",{name:"Retail bottle selling prices"});
  assert.equal(await retailList.getByRole("listitem").count(),1);
  const retailPrice = retailList.getByRole("textbox",{name:/^New retail bottle price .*Goldberg/});
  await retailPrice.waitFor();
  async function saveRetailFixturePrice(value, rendered) {
    await retailPrice.fill(value);
    await retailList.getByRole("button",{name:"Save price",exact:true}).click();
    await page.getByRole("status").filter({hasText:"Selling price saved."}).waitFor();
    await retailList.getByText(rendered,{exact:true}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("product"),retailGoldberg);
  }
  const staleBottlePage=await page.context().newPage();
  try {
    await staleBottlePage.goto(focusedRetailUrl);
    const staleRetail=staleBottlePage.getByRole("list",{name:"Retail bottle selling prices"});
    const staleRetailInput=staleRetail.getByRole("textbox",{name:/^New retail bottle price .*Goldberg/});
    await staleRetailInput.waitFor();
    await staleRetailInput.fill("700");
    await saveRetailFixturePrice("650","₦650");
    await staleRetail.getByRole("button",{name:"Save price",exact:true}).click();
    await staleBottlePage.getByRole("alert").filter({hasText:"This price changed while you were editing. Review the latest price before saving."}).waitFor();
    assert.equal(sql(`select bottle_price from public.products where id='${retailGoldberg}'`),"650");
  } finally {
    await staleBottlePage.close();
  }
  assert.equal(sql(`select bottle_price||':'||full_crate_price from public.products where id='${retailGoldberg}'`),"650:8000");
  assert.equal(sql(`select sum(total_bottles) from public.stock where business_id='${businessId}'`),"43");
  assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`),"0");
  await saveRetailFixturePrice("500","₦500");
  console.log("PASS: the owner can edit the exact retail bottle price without changing crate price, stock or sales.");
  const reminderHref = depot + "/prices/manage?unit=bottle&retailPending=1";
  sql(`begin;
    alter table public.products disable trigger legacy_scope_business_write;
    update public.products set bottle_price=null where id='${retailGoldberg}';
    alter table public.products enable trigger legacy_scope_business_write;
    commit;`);
  await page.goto(APP+depot);
  await page.locator(`a[href="${reminderHref}"]`).first().click();
  await page.waitForURL(APP+reminderHref);
  const missingRetail = page.getByRole("list",{name:"Retail bottle selling prices"});
  const missingGoldberg = missingRetail.locator("details").filter({hasText:"Goldberg"});
  await missingGoldberg.waitFor();
  assert.equal(await missingRetail.getByRole("button",{name:"Remind me on Home",exact:true}).count(),0);
  assert.equal(await missingRetail.getByRole("button",{name:"Remove Home reminder",exact:true}).count(),0);
  const otherPendingRetail=await otherOwnerPage.goto(APP+reminderHref);
  assert.equal(otherPendingRetail?.status(),404);
  const missingGoldbergInput=missingGoldberg.getByRole("textbox",{name:/^New retail bottle price .*Goldberg/});
  if (!(await missingGoldbergInput.isVisible())) await missingGoldberg.locator("summary").click();
  await missingGoldbergInput.fill("500");
  await missingGoldberg.getByRole("button",{name:"Save price",exact:true}).click();
  await page.getByRole("status").filter({hasText:"Selling price saved."}).waitFor();
  assert.equal(await missingGoldberg.count(),0);
  assert.equal(sql(`select sum(total_bottles) from public.stock where business_id='${businessId}'`),"43");
  assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`),"0");
  console.log("PASS: Home notices missing retail pricing without checkout, clears the priced drink and keeps the other owner out.");
  await page.goto(APP+depot);
  console.log("PASS: an active owner can change a confirmed crate selling price without changing stock or opening checkout; a different owner sees 404.");
  const reviewOwnerId=sql(`select user_id from private.business_memberships where business_id='${businessId}' and status='active' and member_kind='owner'`);
  assert.match(reviewOwnerId,/^[0-9a-f-]{36}$/);
  const reviewUrl=APP+"/api"+depot+"/checkout/review";
  // Use the actual signed-in browser session and the HTTP entry point. No
  // sale is submitted here. The existing fixture writes later as before.
  const pausedReview=await page.request.post(reviewUrl,{data:{sessionOwnerId:reviewOwnerId,customerId:null}});
  assert.equal(pausedReview.status(),503);
  assert.equal((await pausedReview.json()).code,"network_error");
  console.log("PASS: invited owner completed opening setup through the browser; activation left sales closed.");

  // Now simulate the separately approved sales cutover, in the disposable
  // loopback stack only. The invite-created depot must sell from its real UI
  // opening records; no fixture may seed or alter those records or its status.
  assertLoopback();
  sql("update private.business_sales_gate set enabled=true where singleton");
  await page.reload();
  await assertSalesShortcuts(true);
  console.log("PASS: Home, Customers and Stock share closed and open sales states.");
  const startInvitedSale = page.getByRole("link", { name: "Record a sale" });
  assert.equal(await startInvitedSale.getAttribute("href"), depot + "/sales");
  await startInvitedSale.click();
  await page.waitForURL(APP + depot + "/sales");
  const openingCustomerId = sql(`select id from public.customers where business_id='${businessId}' and name='E2E opening customer'`);
  // Opening now includes two drinks; the sale/receiving checks still target Goldberg.
  const openingProductId = sql(`select id from public.products where business_id='${businessId}' and is_active and name='Goldberg'`);
  assert.match(openingCustomerId, /^[0-9a-f-]{36}$/);
  assert.match(openingProductId, /^[0-9a-f-]{36}$/);
  const readyReview=await page.request.post(reviewUrl,{data:{sessionOwnerId:reviewOwnerId,customerId:null}});
  assert.equal(readyReview.status(),200);
  assert.match(readyReview.headers()["cache-control"],/no-store/);
  const reviewed=await readyReview.json();
  assert.equal(reviewed.businessId,businessId);
  assert.equal(reviewed.previousBalance,null);
  assert.deepEqual(reviewed.catalog.customers.map(item=>item.id),[openingCustomerId]);
  assert.equal(reviewed.catalog.products.find(item=>item.id===openingProductId)?.full_crate_price,8000);
  const foreignReview=await otherOwnerPage.request.post(reviewUrl,{data:{sessionOwnerId:reviewOwnerId,customerId:null}});
  assert.equal(foreignReview.status(),403);
  assert.equal("catalog" in await foreignReview.json(),false);
  assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`),"0");
  console.log("PASS: original checkout review reads only the authorized ready depot; paused and wrong-owner requests returned no data.");
  // Mount the actual original checkout, not a reproduction, on the existing
  // sale URL in the disposable stack. It uses the real depot review endpoint.
  const rehearsalUrl=APP+depot+"/sales?rehearseOriginal=1";
  const foreignRehearsal=await otherOwnerPage.goto(rehearsalUrl);
  assert.equal(foreignRehearsal?.status(),404);
  await page.goto(rehearsalUrl);
  const originalScreen=page.getByRole("region",{name:"Original checkout rehearsal"});
  await originalScreen.getByText(/Sales cannot be recorded here/).waitFor();
  await originalScreen.getByRole("heading",{name:"Who is buying?",exact:true}).waitFor();
  await originalScreen.getByRole("searchbox",{name:"Search by name or phone"}).fill("E2E opening customer");
  const reviewResponse=page.waitForResponse(resp=>resp.url()===reviewUrl&&resp.request().method()==="POST");
  await originalScreen.getByRole("button",{name:/E2E opening customer/}).click();
  assert.equal((await reviewResponse).status(),200);
  const pickGoldberg=originalScreen.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:/Goldberg/});
  await originalScreen.getByRole("heading",{name:"Choose sale type",exact:true}).waitFor();
  assert.equal(await originalScreen.getByRole("list",{name:"Available drinks to choose"}).count(),0,"No unpriced drink cards before the intentional choice");
  await originalScreen.getByRole("group",{name:"Pricing for the next drink"})
    .getByRole("button",{name:/^Wholesale\b/}).click();
  await pickGoldberg.click();
  await originalScreen.getByRole("heading",{name:"Quantity",exact:true}).waitFor();
  assert.equal(await originalScreen.getByRole("button",{name:/Confirm & save sale|Continue to save|Record sale/i}).count(),0);
  assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`),"0");
  assert.equal(sql(`select sum(total_bottles) from public.stock where business_id='${businessId}'`),"43");
  await page.goto(APP+depot+"/sales");
  console.log("PASS: the original checkout uses the depot’s real customer and drink catalogue in the disposable read-only rehearsal.");
  const enterPayment = page.getByRole("button", { name: "Next: Enter payment" });
  async function prepareOpeningCheckout() {
    await page.getByLabel("Customer", { exact: true }).selectOption(openingCustomerId);
    await page.getByLabel("Drink", { exact: true }).selectOption(openingProductId);
    await page.getByLabel("Full crates").fill("1");
    await page.getByRole("button", { name: "Add drink to sale" }).click();
    await page.getByRole("button", { name: "Review returned empties" }).click();
    await page.getByRole("button", { name: "All returned", exact:true }).click();
    if (await enterPayment.isVisible()) await enterPayment.click();
    await page.getByLabel("Paying now for drinks (₦)").fill("8000");
    await page.getByRole("button", { name: "One method", exact: true }).click();
    await page.getByRole("combobox", { name: "Method", exact: true }).selectOption("cash");
  }
  await prepareOpeningCheckout();
  const recordSale = page.getByRole("button", { name: "Record sale", exact: true });
  // Simulate app-first deployment without the recovery API while the old
  // writer and sales gate are available. Access is restored regardless of outcome.
  const recoverySignature = "public.check_business_sale_request(uuid,uuid,boolean)";
  sql(`revoke execute on function ${recoverySignature} from authenticated`);
  try {
    await recordSale.click();
    await page.getByText("Sale recovery is unavailable. This attempt did not send a sale to the writer.", { exact: true }).waitFor();
    assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`), "0");
    assert.equal(sql(`select total_bottles from public.stock where product_id='${openingProductId}' and business_id='${businessId}'`), "43");
    const interruptedReference = await page.evaluate(id => Object.entries(localStorage).find(([key])=>key.startsWith("depotflow:checkout:v1:")&&key.endsWith(":"+id))?.[1],businessId);
    // A fresh page load must preserve the local reference without exposing it in the UI.
    assert.match(interruptedReference, /^[0-9a-f-]{36}$/);
    await page.reload();
    await page.getByRole("heading", { name: "New checkout is paused" }).waitFor();
    assert.equal(await page.evaluate(id => Object.entries(localStorage).find(([key])=>key.startsWith("depotflow:checkout:v1:")&&key.endsWith(":"+id))?.[1],businessId), interruptedReference);
    assert.equal(await page.getByText(interruptedReference, {exact:false}).count(),0);
    await page.getByRole("button", { name: "Check sale status" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Add drink to sale", includeHidden: true }).count(), 0);
    const homeDuringRecoveryOutage = await page.context().newPage();
    try {
      await homeDuringRecoveryOutage.goto(APP + depot);
      assert.equal(await homeDuringRecoveryOutage.getByRole("link", { name: /Record a sale/ }).count(), 0);
    } finally {
      await homeDuringRecoveryOutage.close();
    }
    assert.equal(sql(`select count(*) from private.business_sale_request_fences where business_id='${businessId}'`), "0",
      "Opening checkout or Home must never close a request");
  } finally {
    sql(`grant execute on function ${recoverySignature} to authenticated`);
  }
  // Keep the request until status is conclusive, even across a rollout gap.
  await page.getByRole("button", { name: "Check sale status" }).click();
  await page.getByRole("button", { name: "Close if not saved", exact: true }).click();
  await page.getByRole("button", { name: "Confirm close if not saved" }).click();
  await page.getByRole("button", { name: "Start another sale" }).click();
  console.log("PASS: an app-first deployment without recovery access cannot call the old sale writer.");
  await prepareOpeningCheckout();
  // Change the price after the owner has reviewed ₦8,000. A stale checkout
  // must not silently turn the difference into new debt for this customer.
  const changeFixturePrice = (amount) => {
    assertLoopback();
    // There is no shipped nonlegacy price editor. Simulate a future price
    // change in the fixture only and restore the scoped trigger atomically.
    const updated = sql(`begin;
      alter table public.products disable trigger legacy_scope_business_write;
      alter table public.products disable trigger record_product_selling_price;
      update public.products set full_crate_price=${amount}
        where id='${openingProductId}' and business_id='${businessId}' returning full_crate_price::int;
      alter table public.products enable trigger record_product_selling_price;
      alter table public.products enable trigger legacy_scope_business_write;
      commit;`);
    assert.ok(updated.split(/\r?\n/).includes(String(amount)), "The fixture price should change");
  };
  changeFixturePrice(9000);
  await recordSale.click();
  await page.getByText("A drink's price or setup changed. Refresh and review the sale again.", { exact: true }).waitFor();
  assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`), "0");
  assert.equal(sql(`select total_bottles from public.stock where product_id='${openingProductId}' and business_id='${businessId}'`), "43");
  assert.equal(sql(`select amount::int from public.money_owed where customer_id='${openingCustomerId}' and business_id='${businessId}'`), "1200");
  console.log("PASS: stale depot price could not save a sale, move stock or add debt.");
  changeFixturePrice(8000);

  // Keep a receiving tab open while a sale in the other tab returns crates.
  // The stale tab must send Review even though its display still says zero.
  const receivingTab = await page.context().newPage();
  sql("update private.business_receiving_gate set enabled=true where singleton");
  try {
    const stockPage = await receivingTab.goto(APP + depot + "/stock");
    assert.equal(stockPage?.status(), 200, "The active depot owner must be able to open Current stock");
    await receivingTab.getByRole("region", { name: "Drinks", exact: true }).getByRole("list", { name: "Drinks on hand" }).waitFor();
    const stockViews = receivingTab.getByRole("navigation", { name: "Stock views" });
    if (await stockViews.isVisible()) {
      await stockViews.getByRole("button", { name: /^Empties/ }).click();
      assert.equal(await receivingTab.getByRole("region", { name: "Drinks", exact: true }).isVisible(), false);
    }
    const emptyRegister = receivingTab.getByRole("region", { name: "Empties", exact: true });
    await emptyRegister.getByText("Crates counted by type", { exact: true }).waitFor();
    await emptyRegister.getByText("Loose empty bottles", { exact: true }).waitFor();
    assert.equal(await emptyRegister.getByText(/owes/i).count(), 0, "Customer obligations must not appear in on-hand totals");
    if (await stockViews.isVisible()) await stockViews.getByRole("button", { name: /^Drinks/ }).click();
    const receivePath = depot + "/stock/receive?drink=" + openingProductId;
    const receiveUrl = APP + receivePath;
    assert.equal(await receivingTab.getByRole("link", { name: /^Add stock:/ }).count(), 0);
    const recordPurchase = receivingTab.getByRole("link", { name: "Record purchase", exact: true });
    await recordPurchase.waitFor();
    const purchaseURL = new URL(await recordPurchase.getAttribute("href"), APP).href;
    await recordPurchase.click();
    await receivingTab.waitForURL(purchaseURL);
    assert.equal((await receivingTab.goto(receiveUrl))?.status(), 200);
    await receivingTab.getByLabel("Full crates", { exact: true }).waitFor();
  } finally {
    sql("update private.business_receiving_gate set enabled=false where singleton");
  }

  // Send the real Server Action but drop its response AFTER the database
  // commit. No mocks of the financial writer or stock/customer ledger.
  const salesUrl = APP + depot + "/sales";
  let signalDropped;
  const dropped = new Promise(resolve => { signalDropped = resolve; });
  const dropSaleResponse = async route => {
    if (route.request().method() !== "POST" || !route.request().headers()["next-action"]) {
      await route.continue();
      return;
    }
    try {
      const response = await route.fetch({ maxRetries: 0 });
      assert.ok(response.ok(), "The real sale request did not complete");
      assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`), "1",
        "A committed sale must exist before dropping the response");
      // A duplicate transport delivery of the same request must not post
      // again or erase the original browser recovery reference.
      const retry = await route.fetch({ maxRetries: 0 });
      assert.ok(retry.ok());
      assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`), "1");
      await route.abort("connectionreset");
      signalDropped(null);
    } catch (error) {
      await route.abort().catch(() => {});
      signalDropped(error);
    }
  };
  await page.route(salesUrl, dropSaleResponse);
  await recordSale.click();
  const dropError = await Promise.race([dropped, delay(20000, new Error("Sale response was not intercepted"))]);
  if (dropError) throw dropError;
  await page.unroute(salesUrl, dropSaleResponse);

  // Reload in the same browser profile. Recovery must be read-only even when
  // remaining stock or product details make replay unsafe and writes are off.
  changeFixturePrice(9000);
  sql("update private.business_sales_gate set enabled=false where singleton");
  await page.reload();
  await page.getByRole("heading", { name: "Business sales are not enabled yet" }).waitFor();
  await page.getByRole("button", { name: "Check sale status" }).click();
  await page.getByText("Sale recorded", { exact: true }).waitFor();
  console.log("PASS: response lost after commit; reloaded checkout recovered the original receipt with writes paused.");
  await page.getByRole("link", { name: /View and share receipt/ }).click();
  await page.getByRole("heading", { name: "Sale receipt", exact: true }).waitFor();
  const receiptPath = new URL(page.url()).pathname;
  const saleId = receiptPath.split("/").at(-2);
  assert.equal(receiptPath, `${depot}/sales/${saleId}/receipt`);
  assert.match(saleId, /^[0-9a-f-]{36}$/);
  assert.equal(sql(`select total_bottles from public.stock where product_id='${openingProductId}' and business_id='${businessId}'`), "23");
  assert.equal(sql(`select amount::int from public.money_owed where customer_id='${openingCustomerId}' and business_id='${businessId}'`), "1200",
    "Full cash payment must leave the customer’s historical debt unchanged");
  assert.equal(sql(`select quantity from public.empty_crate_stock where business_id='${businessId}'`), "1");
  assert.equal(sql(`select quantity from public.empty_bottle_stock where business_id='${businessId}'`), "25");

  sql("update private.business_receiving_gate set enabled=true where singleton");
  try {
    const fillDrink = async (quantity) => {
      await receivingTab.getByLabel("Full crates", { exact: true }).fill(quantity);
      await receivingTab.getByLabel("Cost per crate (₦)", { exact: true }).fill("6000");
    };
    await fillDrink("2");
    await receivingTab.getByRole("button", { name: "Add to purchase" }).click();
    await receivingTab.getByRole("button", { name: "Next: Empties" }).click();
    await receivingTab.getByRole("button", { name: "Enter empties sent", exact: true }).click();
    await receivingTab.getByRole("heading", { name: "What went out?" }).waitFor();
    await receivingTab.getByLabel(/Full empties sent/).fill("2");
    await receivingTab.getByRole("status").filter({ hasText: "1 still needed" }).waitFor();
    await receivingTab.getByRole("button", { name: "Review purchase" }).click();
    await receivingTab.getByRole("alert").filter({ hasText: "Not enough matching empty crates" }).waitFor();
    await receivingTab.getByRole("button", { name: "Back", exact: true }).click();
    await receivingTab.getByRole("list", { name: "Drinks available for purchase" })
      .getByRole("button", { name: /2 crates added/ }).click();
    await fillDrink("1");
    await receivingTab.getByRole("button", { name: "Update drink" }).click();
    await receivingTab.getByRole("button", { name: "Next: Empties" }).click();
    await receivingTab.getByRole("button", { name: "Enter empties sent", exact: true }).click();
    await receivingTab.getByRole("heading", { name: "What went out?" }).waitFor();
    await receivingTab.getByLabel(/Full empties sent/).fill("1");
    const outgoing = receivingTab.getByRole("list", { name: "Full crate exchanges" });
    await outgoing.getByText("1 available", { exact: true }).waitFor();
    await outgoing.getByText("1 out", { exact: true }).waitFor();
    assert.equal(sql(`select total_bottles from public.stock where product_id='${openingProductId}' and business_id='${businessId}'`), "23");
    assert.equal(sql(`select quantity from public.empty_crate_stock where business_id='${businessId}'`), "1");
    console.log("PASS: stale receiving tab allowed review using current crates; shortage was rejected and neither review wrote stock.");
  } finally {
    await receivingTab.close();
    sql("update private.business_receiving_gate set enabled=false where singleton");
  }
  assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`), "1");
  assert.equal(sql(`select count(*) from public.stock_movements where business_id='${businessId}' and sale_id='${saleId}'`), "1");
  assert.equal(sql(`select receipt_business->>'name' from public.sales where id='${saleId}' and business_id='${businessId}'`), businessName);
  const foreignReceipt = await otherOwnerPage.goto(APP + receiptPath);
  assert.equal(foreignReceipt?.status(), 404, "Another owner must not open the first receipt");
  assert.equal(sql("select enabled from private.business_receiving_gate where singleton"), "f");
  assert.equal(sql("select enabled from private.business_customer_payment_gate where singleton"), "f");
  console.log("PASS: same invited depot recorded its first cash sale after activation with stock, empties, opening debt and tenant-only receipt verified.");

  // The database switch must also stop a checkout already open in the browser.
  changeFixturePrice(8000);
  sql("update private.business_sales_gate set enabled=true where singleton");
  await page.goto(salesUrl);
  await page.getByRole("button", { name: "Check sale status" }).click();
  await page.getByRole("button", { name: "Start another sale" }).click();
  await page.getByLabel("Customer", { exact: true }).selectOption(openingCustomerId);
  await page.getByLabel("Drink", { exact: true }).selectOption(openingProductId);
  await page.getByLabel("Full crates").fill("1");
  await page.getByRole("button", { name: "Add drink to sale" }).click();
  await page.getByRole("button", { name: "Review returned empties" }).click();
  await page.getByRole("button", { name: "All returned", exact:true }).click();
  if (await enterPayment.isVisible()) await enterPayment.click();
  await page.getByLabel("Paying now for drinks (₦)").fill("8000");
  sql("update private.business_sales_gate set enabled=false where singleton");
  await recordSale.click();
  await page.getByText("Sales for this depot have not been enabled yet.", { exact: true }).waitFor();
  assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`), "1");
  assert.equal(sql(`select total_bottles from public.stock where product_id='${openingProductId}' and business_id='${businessId}'`), "23");
  assert.equal(sql(`select amount::int from public.money_owed where customer_id='${openingCustomerId}' and business_id='${businessId}'`), "1200");
  await page.reload();
  await page.getByRole("heading", { name: "Business sales are not enabled yet" }).waitFor();
  await page.getByRole("button", { name: "Check sale status" }).click();
  await page.getByRole("button", { name: "Close if not saved", exact: true }).click();
  const pendingId = await page.evaluate(id => Object.entries(localStorage).find(([key])=>key.startsWith("depotflow:checkout:v1:")&&key.endsWith(":"+id))?.[1],businessId);
  assert.match(pendingId, /^[0-9a-f-]{36}$/);
  assert.equal(sql(`select count(*) from private.business_sale_request_fences where business_id='${businessId}' and request_id='${pendingId}'`), "0",
    "A status check must not cancel a late write");
  await page.getByRole("button", { name: "Confirm close if not saved" }).click();
  await page.getByText("Sale was not saved. The original request is closed and cannot save later.", { exact: true }).waitFor();
  assert.equal(sql(`select count(*) from private.business_sale_request_fences where business_id='${businessId}' and request_id='${pendingId}'`), "1");
  await page.goto(APP + receiptPath);
  await page.getByRole("heading", { name: "Sale receipt", exact: true }).waitFor();
  console.log("PASS: turning sales off blocked an already open checkout and preserved the committed receipt.");

  // Independently order both races with real writer transactions in PG17.
  // Reuse the already-verified synthetic payload but give each race a new ID.
  const request = JSON.parse(sql(`select request_payload from public.sales where id='${saleId}' and business_id='${businessId}'`));
  const actorId = sql(`select user_id from private.business_memberships where business_id='${businessId}' and status='active' and member_kind='owner'`);
  assert.match(actorId, /^[0-9a-f-]{36}$/);
  const asJson = (value) => "'" + JSON.stringify(value).replaceAll("'", "''") + "'::jsonb";
  const save = (id) => `select public.save_business_sale_v2('${businessId}','${id}','${openingCustomerId}',
    '${request.date}',8000,'cash',${asJson(request.lines)},${asJson(request.returnedCrates)},${asJson(request.returnedBottles)})`;
  const close = (id) => `select public.check_business_sale_request('${businessId}','${id}',true)`;
  const closeFirst = randomUUID(), saleFirst = randomUUID();
  sql("update private.business_sales_gate set enabled=true where singleton");
  try {
    await assertCheckoutRace(actorId, close(closeFirst), save(closeFirst), '"closed"', 'request was closed', 3);
    assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}'`), "1");
    assert.equal(sql(`select total_bottles from public.stock where product_id='${openingProductId}' and business_id='${businessId}'`), "23");
    await assertCheckoutRace(actorId, save(saleFirst), close(saleFirst), '"requestId"', '"saved"', 0);
    assert.equal(sql(`select count(*) from private.business_sale_request_fences where business_id='${businessId}' and request_id='${saleFirst}'`), "0");
    assert.equal(sql(`select count(*) from public.sales where business_id='${businessId}' and request_id='${saleFirst}'`), "1");
    assert.equal(sql(`select count(*) from public.stock_movements
      where business_id='${businessId}' and sale_id=(select id from public.sales where business_id='${businessId}' and request_id='${saleFirst}')`), "1");
    assert.equal(sql(`select total_bottles from public.stock where product_id='${openingProductId}' and business_id='${businessId}'`), "3");
    assert.equal(sql(`select amount::int from public.money_owed where customer_id='${openingCustomerId}' and business_id='${businessId}'`), "1200");
  } finally {
    sql("update private.business_sales_gate set enabled=false where singleton");
  }
  console.log("PASS: real two-connection races serialized both close-first and save-first outcomes.");
  const foreignActor = sql(`select user_id from private.business_memberships where business_id<>'${businessId}' and status='active' and member_kind='owner' and user_id<>'${actorId}' limit 1`);
  assert.match(foreignActor, /^[0-9a-f-]{36}$/);
  const denied = await startCheckoutTxn("checkout-foreign", foreignActor, close(saleFirst)).done;
  assert.equal(denied.code, 3);
  assert.ok(denied.error.includes("Depot sale status is unavailable"), denied.error);
  try {
    sql(`update private.business_memberships set status='disabled' where business_id='${businessId}' and user_id='${actorId}'`);
    const revoked = await startCheckoutTxn("checkout-revoked", actorId, close(saleFirst)).done;
    assert.equal(revoked.code, 3);
    assert.ok(revoked.error.includes("Depot sale status is unavailable"), revoked.error);
  } finally {
    sql(`update private.business_memberships set status='active' where business_id='${businessId}' and user_id='${actorId}'`);
  }
  console.log("PASS: foreign and revoked owners cannot check or close another sale request.");

  // Keep all previous checkout assertions independent of receiving's effects.
  // The two verified sales above left 3 bottles and two matching empties.
  // Run this scenario only on the disposable loopback fixture and restore the
  // receiving gate even if navigation, Save or reauthentication fails.
  const context = page.context();
  const receiving = await context.newPage();
  const otherReceiving = await context.newPage();
  const receiveURL = APP + depot + "/stock/receive?drink=" + openingProductId;
  const receiptSnapshot = () => JSON.parse(sql(`select json_build_object(
    'stock', (select total_bottles from public.stock where business_id='${businessId}' and product_id='${openingProductId}'),
    'empties', (select quantity from public.empty_crate_stock where business_id='${businessId}'),
    'receipts', (select count(*) from private.stock_receipts where business_id='${businessId}' and product_id='${openingProductId}'),
    'movements', (select count(*) from public.stock_movements where business_id='${businessId}' and product_id='${openingProductId}' and movement_type='receive'),
    'requests', (select count(*) from private.business_receiving_requests where business_id='${businessId}' and product_id='${openingProductId}')
  )`));
  const verifyReview = async (tab, { fill = true, choice = "matching" } = {}) => {
    if (fill) {
      await tab.getByLabel("Full crates", { exact: true }).fill("1");
      await tab.getByLabel("Cost per crate (₦)", { exact: true }).fill("6000");
      await tab.getByRole("button", { name: "Add to purchase", exact: true }).click();
    }
    await tab.getByRole("button", { name: "Next: Empties" }).click();
    if (choice === "retained") {
      await tab.getByRole("heading", { name: "What went out?", exact: true }).waitFor();
      await tab.getByRole("button", { name: "Review purchase", exact: true }).click();
    } else {
      await tab.getByRole("heading", { name: "Did you send empties?", exact: true }).waitFor();
      await tab.getByRole("button", { name: choice === "none" ? "None sent" : "Sent 1 matching crate", exact: true }).click();
    }
    await tab.getByRole("button", { name: "Save purchase" }).waitFor();
  };
  sql("update private.business_receiving_gate set enabled=true where singleton");
  try {
    const opening = { stock: 3, empties: 2, receipts: 0, movements: 0, requests: 0 };
    const first = { stock: 23, empties: 1, receipts: 1, movements: 1, requests: 1 };
    const second = { stock: 43, empties: 0, receipts: 2, movements: 2, requests: 2 };
    assert.deepEqual(receiptSnapshot(), opening);
    for (const tab of [receiving, otherReceiving]) {
      // Each review represents a separately entered purchase. Earlier rehearsal
      // edits and the other tab share this disposable browser's editable draft.
      // Isolate only that draft; leave server-side saved/uncertain attempts intact.
      await page.evaluate((key) => localStorage.removeItem(key), `depotflow:purchase-draft:v1:${actorId}:${businessId}`);
      assert.equal((await tab.goto(receiveURL))?.status(), 200);
      await verifyReview(tab);
    }
    assert.deepEqual(receiptSnapshot(), opening, "Neither review should post stock");
    await otherReceiving.getByRole("button", { name: "Save purchase" }).click();
    await otherReceiving.getByRole("status").filter({ hasText: "Purchase saved" }).waitFor();
    assert.deepEqual(receiptSnapshot(), first);
    await otherReceiving.getByRole("button", { name: "Record another purchase", exact: true }).click();
    await otherReceiving.getByRole("searchbox", { name: "Find a drink" }).waitFor();

    await receiving.getByRole("button", { name: "Save purchase" }).click();
    await receiving.getByRole("alert").filter({ hasText: "The delivery can’t be saved as shown." }).waitFor();
    assert.deepEqual(receiptSnapshot(), first, "A stale confirm must not post stock, receipt, movement or request");
    assert.equal(await receiving.getByRole("button", { name: "Save purchase" }).isDisabled(), true);
    await receiving.getByRole("button", { name: "Check again" }).click();
    await verifyReview(receiving, { fill: false, choice: "retained" });
    await receiving.getByText("1 matching empties out", { exact: false }).waitFor();
    console.log("PASS: fresh stock review rejects stale purchases without changing any records.");

    let finishDrop;
    const droppedReceipt = new Promise(resolve => { finishDrop = resolve; });
    const dropResponse = async route => {
      if (route.request().method() !== "POST" || !route.request().headers()["next-action"]) {
        await route.continue();
        return;
      }
      try {
        const response = await route.fetch({ maxRetries: 0 });
        assert.ok(response.ok(), "The real receipt request should return successfully");
        assert.deepEqual(receiptSnapshot(), second, "The real receipt must commit before its response is lost");
        await route.abort("connectionreset");
        finishDrop(null);
      } catch (error) {
        await route.abort().catch(() => {});
        finishDrop(error);
      }
    };
    await receiving.route(receiveURL, dropResponse);
    await receiving.getByRole("button", { name: "Save purchase" }).click();
    const dropFailure = await Promise.race([
      droppedReceipt,
      delay(20000, new Error("Receiving response was not intercepted")),
    ]);
    if (dropFailure) throw dropFailure;
    await receiving.unroute(receiveURL, dropResponse);
    await receiving.getByRole("alert").filter({ hasText: "Couldn’t confirm the save" }).waitFor();
    const purchaseId = sql(`select request_id from private.stock_deliveries d where business_id='${businessId}'
      and d.receipt#>>'{lines,0,movementRequestId}' = (select request_id::text from private.business_receiving_requests
        where business_id='${businessId}' and product_id='${openingProductId}' and stock_after=43)`);
    const savedId = sql(`select receipt#>>'{lines,0,movementRequestId}' from private.stock_deliveries
      where business_id='${businessId}' and request_id='${purchaseId}'`);
    assert.match(savedId, /^[0-9a-f-]{36}$/);
    await receiving.getByText(`Purchase reference: ${purchaseId}`, { exact: true }).waitFor();
    assert.equal(await receiving.getByRole("button", { name: "Back" }).isDisabled(), true);

    await context.clearCookies();
    await receiving.getByRole("button", { name: "Retry same purchase" }).click();
    await receiving.getByRole("alert").filter({ hasText: "Sign in again as the same owner" }).waitFor();
    assert.deepEqual(receiptSnapshot(), second, "Signing out must not allow another write");
    assert.equal(await receiving.getByRole("button", { name: "Back" }).isDisabled(), true);
    const signInTab = receiving.waitForEvent("popup");
    await receiving.getByRole("link", { name: "Sign in in a new tab" }).click();
    const restored = await signInTab;
    await login(restored, email, password);
    await restored.close();

    // A real later stock-count RPC, not a direct update, changes current
    // stock. Exact retry must still return the original after-receipt totals.
    assert.match(request.date, /^\d{4}-\d{2}-\d{2}$/);
    const newer = await startCheckoutTxn("receiving-later-count", actorId,
      `select public.count_business_product_stock('${businessId}','${randomUUID()}',
        '${openingProductId}',2,4,43,20,'${request.date}')`).done;
    assert.equal(newer.code, 0, newer.error);
    const now = { ...second, stock: 44 };
    assert.deepEqual(receiptSnapshot(), now);
    await receiving.reload();
    const reviewed = receiving.getByRole("status").filter({ hasText: "Purchase saved" });
    await reviewed.getByRole("heading", { name: "Purchase saved", exact: true }).waitFor();
    assert.deepEqual(receiptSnapshot(), now, "Same-ID recovery must not duplicate the receipt or overwrite later stock");
    for (const table of ["private.stock_receipts", "public.stock_movements", "private.business_receiving_requests"]) {
      assert.equal(sql(`select count(*) from ${table} where business_id='${businessId}' and request_id='${savedId}'`), "1");
    }
    console.log("PASS: committed receiving response lost, owner reauth and reload recovered one receipt and preserved a newer stock count.");
    await receiving.getByRole("button", { name: "Record another purchase", exact: true }).click();
    await receiving.getByRole("searchbox", { name: "Find a drink" }).waitFor();
    assert.equal((await receiving.goto(receiveURL))?.status(), 200);
    await receiving.getByRole("button", { name: "½ crate, 10 bottles", exact: true }).click();
    await receiving.getByLabel("Cost per crate (₦)", { exact: true }).fill("6001");
    await receiving.getByText("₦3,000.50", { exact: true }).waitFor();
    await receiving.getByRole("button", { name: "Add to purchase", exact: true }).click();
    await verifyReview(receiving, { fill: false, choice: "none" });
    await receiving.getByText("10 loose bottles in", { exact: false }).waitFor();
    await receiving.getByRole("button", { name: "Save purchase" }).click();
    await receiving.getByRole("heading", { name: "Purchase saved", exact: true }).waitFor();
    assert.deepEqual(receiptSnapshot(), { ...now, stock: 54, movements: now.movements + 1 },
      "An exact half crate must add only ten bottles, without consuming another empty crate");
    assert.equal(sql(`select count(*) from private.stock_deliveries
      where business_id='${businessId}' and (receipt->>'total')::numeric=3000.50`), "1");
    console.log("PASS: half-crate purchase on the shared UI saves exact stock and cost.");

  } finally {
    await receiving.close();
    await otherReceiving.close();
    sql("update private.business_receiving_gate set enabled=false where singleton");
  }
}

assertLoopback();
assert.equal(sql("select current_setting('server_version_num')::int / 10000"), "17",
  "Browser acceptance must run on PostgreSQL 17");

const serviceKey = env("SERVICE_ROLE_KEY");
const admin = createClient(API, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const suffix = randomBytes(6).toString("hex");
const password = "Df!" + randomBytes(24).toString("base64url");
const owners = [
  { email: `owner-a-${suffix}@example.org`, name: "Browser Test Depot A", address: `Ikeja test ${suffix}`, phone: "08000000001" },
  { email: `owner-b-${suffix}@example.org`, name: "Browser Test Depot B", address: `Yaba test ${suffix}`, phone: "08000000002" },
];
let browser;
let app;
try {
  // All rollout switches are opened only in this disposable local database.
  sql("update private.business_auth_signup_gate set enabled=true where singleton");
  sql("update private.business_registration_gate set enabled=true where singleton");
  sql("update private.business_selection_gate set enabled=true where singleton");
  // Bootstrap the audited legacy write-scope anchor required by the tenant
  // sale RPC. This is the same reviewed backfill/FK-validation sequence used
  // by the rollback-only PostgreSQL sales test, confined to this disposable DB.
  const legacyEmail = `legacy-${suffix}@example.org`;
  const legacyUser = await admin.auth.admin.createUser({
    email: legacyEmail, password, email_confirm: true,
  });
  if (legacyUser.error) throw legacyUser.error;
  const legacyCustomerId = randomUUID();
  const legacyCountCrateId = randomUUID();
  sql(`insert into private.shop_owner(user_id) values ('${legacyUser.data.user.id}');
    select private.link_legacy_shop_business();
    insert into public.customers(id,name,phone)
      values ('${legacyCustomerId}','Legacy E2E fixture','08000000003');
    insert into public.crate_types(id,name,legacy_key,empty_family,pocket_count)
      values ('${legacyCountCrateId}','E2E counted crate','E2E counted crate','NBL',20);
    select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
    do $validate$
    declare r record; n int:=0;
    begin
      for r in
        select ns.nspname s,c.relname t,k.conname
        from pg_constraint k
        join pg_class c on c.oid=k.conrelid
        join pg_namespace ns on ns.oid=c.relnamespace
        join private.legacy_scope_tables() tab
          on tab.schema_name=ns.nspname and tab.table_name=c.relname
        where k.contype='f' and left(k.conname,7)='tenant_'
      loop
        execute format('alter table %I.%I validate constraint %I',r.s,r.t,r.conname);
        n:=n+1;
      end loop;
      if n<>31 then raise exception 'Expected 31 validated tenant FKs, found %',n; end if;
    end;
    $validate$;
    select private.enable_legacy_write_scope(private.legacy_scope_snapshot());`);
  // The two operational gates are opened only inside this disposable loopback database.
  sql("update private.business_sales_gate set enabled=true where singleton");

  // Exercise the real local GoTrue invite path with public signup OFF. The
  // auth.users trigger must accept only GoTrue's invited_at marker paired with
  // the exact operator-prepared email; ordinary admin createUser must fail.
  sql("update private.business_auth_signup_gate set enabled=false where singleton");
  const invitationRequestId = randomUUID();
  const invitationEmail = `invited-${suffix}@example.org`;
  const invitationBusinessName = "Invited E2E Depot";
  sql(`select private.prepare_business_invitation(
    '${invitationRequestId}','${invitationEmail}','${invitationBusinessName}',
    'Local invitation test address','08000000004'
  )`);
  const hookDecision = JSON.parse(sql(`select private.depotflow_before_user_created(
    jsonb_build_object('user',jsonb_build_object('email','${invitationEmail}'))
  )`));
  assert.deepEqual(hookDecision, {}, "The configured before-user-created hook rejected the prepared email");
  let invited;
  try {
    invited = await admin.auth.admin.inviteUserByEmail(invitationEmail);
    if (invited.error) throw invited.error;
  } catch (error) {
    const containers = execFileSync("docker", ["ps", "--format", "{{.Names}}"], { encoding: "utf8" }).trim().split("\n");
    console.error("Local Auth/Postgres diagnostic logs:");
    for (const name of containers.filter(x => x.includes("auth") || x.includes("db"))) {
      try {
        console.error("CONTAINER", name);
        console.error(execFileSync("docker", ["logs", name, "--tail", "45"], { encoding: "utf8", timeout: 10000 }));
      } catch (logError) {
        console.error("Could not read container log", name, String(logError));
      }
    }
    throw error;
  }
  assert.ok(invited.data.user?.id, "GoTrue did not return an invited Auth user");
  const invitedLookup = await admin.auth.admin.getUserById(invited.data.user.id);
  if (invitedLookup.error) throw invitedLookup.error;
  assert.ok(invitedLookup.data.user?.invited_at,
    "GoTrue invitation did not set invited_at; the Auth insert guard must remain closed");
  assert.equal(
    sql(`select status || '|' || invited_user_id::text
      from private.business_invitation_requests where request_id='${invitationRequestId}'`),
    `user_created|${invited.data.user.id}`,
    "The Auth insert guard did not consume the exact prepared invitation",
  );
  const provisionedInvite = JSON.parse(sql(
    `select private.provision_invited_business('${invitationRequestId}')`,
  ));
  assert.equal(provisionedInvite.status, "setup");
  assert.equal(provisionedInvite.canOperate, false);
  assert.equal(sql(`select count(*) from private.business_memberships
    where business_id='${provisionedInvite.businessId}'
      and user_id='${invited.data.user.id}' and member_kind='owner' and status='active'`), "1");
  assert.equal(sql(`select count(*) from public.business_profiles
    where business_id='${provisionedInvite.businessId}'`), "1");

  const unpreparedEmail = `unprepared-${suffix}@example.org`;
  const rejectedSignup = await admin.auth.admin.createUser({
    email: unpreparedEmail, password, email_confirm: true,
  });
  assert.ok(rejectedSignup.error,
    "Ordinary Auth user creation was accepted while public signup was OFF");
  assert.equal(sql(`select count(*) from auth.users where email='${unpreparedEmail}'`), "0",
    "Rejected ordinary signup left an Auth user behind");
  sql("update private.business_auth_signup_gate set enabled=true where singleton");

  for (const owner of owners) {
    const { data, error } = await admin.auth.admin.createUser({
      email: owner.email, password, email_confirm: true,
    });
    if (error) throw error;
    owner.id = data.user.id;
  }

  app = spawn("npm", ["run", "dev", "--", "--hostname", "127.0.0.1"], {
    env: { ...process.env, NEXT_PUBLIC_SITE_URL: APP, NEXT_PUBLIC_SUPABASE_URL: API,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
      DEPOTFLOW_PUBLIC_SIGNUP_ENABLED: "false",
      NEXT_PUBLIC_BUSINESS_SALES_ENABLED: "true" },
    stdio: "inherit",
  });
  await waitForApp(app);
  browser = await chromium.launch({ headless: true });

  // Exercise the empty legacy dashboard without borrowing a tenant session,
  // touching production, or creating a product just to test a link.
  const legacyContext = await browser.newContext();
  const dashboardPage = await legacyContext.newPage();
  // In production self-service depot registration is off. Restore that
  // state for the legacy sign-in; the tenant fixtures below need it on.
  sql("update private.business_registration_gate set enabled=false where singleton");
  try {
    await dashboardPage.goto(APP + "/sign-in");
    await dashboardPage.getByLabel("Email").fill(legacyEmail);
    await dashboardPage.getByLabel("Password").fill(password);
    await dashboardPage.getByRole("button", { name: "Sign in" }).click();
    await dashboardPage.getByRole("heading", { name: "Your shop today" }).waitFor();
  } finally {
    sql("update private.business_registration_gate set enabled=true where singleton");
  }
  const startSetup = dashboardPage.getByRole("region", { name: "Start setup" });
  const chooseDrink = startSetup.getByRole("link", { name: /Choose a drink/ });
  const removedDrinks = startSetup.getByRole("link", { name: "View removed drinks" });
  for (const width of [320, 768, 1280]) {
    await dashboardPage.setViewportSize({ width, height: 850 });
    await chooseDrink.waitFor();
    await removedDrinks.waitFor();
    assert.equal(await dashboardPage.getByText("No active drinks to monitor", { exact: true }).count(), 1);
    assert.equal(await dashboardPage.getByText("All caught up", { exact: true }).count(), 0);
    assert.equal(await dashboardPage.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth), true,
      "Dashboard must not scroll horizontally at " + width + "px");
  }
  await dashboardPage.setViewportSize({ width: 390, height: 850 });
  await chooseDrink.click();
  await dashboardPage.waitForURL("**/products/catalogue");
  await dashboardPage.getByRole("heading", { name: "Choose a drink", exact: true }).waitFor();
  await dashboardPage.getByRole("link", { name: /Drink not listed\? Add your own/ }).waitFor();
  await dashboardPage.goBack();
  await removedDrinks.click();
  await dashboardPage.waitForURL(url => url.pathname === "/products" && url.searchParams.get("show") === "removed");
  await dashboardPage.getByRole("link", { name: "Removed drinks", exact: true }).waitFor();
  await dashboardPage.goBack();
  await chooseDrink.waitFor();
  await legacyContext.close();
  console.log("PASS: empty shop dashboard points to catalogue and removed drinks at phone, tablet and desktop widths; both mobile links and Back work.");


  // Verify the new invitation callback and first-password setup end to end
  // using a disposable GoTrue invite token (never a hosted account).
  sql("update private.business_auth_signup_gate set enabled=false where singleton");
  const passwordSetupRequestId = randomUUID();
  const passwordSetupEmail = `password-setup-${suffix}@example.org`;
  const passwordSetupBusinessName = "Password Setup E2E Depot";
  sql(`select private.prepare_business_invitation(
    '${passwordSetupRequestId}','${passwordSetupEmail}','${passwordSetupBusinessName}',
    'Local password setup test address','08000000005'
  )`);
  const generatedInvite = await admin.auth.admin.generateLink({
    type: "invite",
    email: passwordSetupEmail,
    options: { redirectTo: `${APP}/auth/confirm?next=%2Fset-password` },
  });
  if (generatedInvite.error) throw generatedInvite.error;
  const inviteTokenHash = generatedInvite.data.properties?.hashed_token;
  const passwordSetupUserId = generatedInvite.data.user?.id;
  assert.ok(passwordSetupUserId, "GoTrue did not create the disposable invited owner");
  assert.ok(inviteTokenHash, "GoTrue did not return a disposable invitation token hash");
  assert.equal(sql(`select status || '|' || invited_user_id::text
    from private.business_invitation_requests where request_id='${passwordSetupRequestId}'`),
    `user_created|${passwordSetupUserId}`,
    "Generated invite did not consume the prepared invitation request");
  const passwordSetupBusiness = JSON.parse(sql(
    `select private.provision_invited_business('${passwordSetupRequestId}')`,
  ));
  assert.equal(passwordSetupBusiness.status, "setup");
  assert.equal(passwordSetupBusiness.canOperate, false);
  sql("update private.business_auth_signup_gate set enabled=true where singleton");
  const inviteContext = await browser.newContext();
  const invitePage = await inviteContext.newPage();
  const invitePassword = "Df!" + randomBytes(24).toString("base64url");
  await invitePage.goto(`${APP}/auth/confirm?token_hash=${encodeURIComponent(inviteTokenHash)}&type=invite&next=%2Fset-password`);
  await invitePage.waitForURL("**/set-password", { timeout: 15000 });
  await invitePage.getByLabel("New password").fill(invitePassword);
  await invitePage.getByLabel("Confirm password").fill(invitePassword);
  await invitePage.getByRole("button", { name: "Save password" }).click();
  await invitePage.waitForURL("**/businesses", { timeout: 15000 });
  await invitePage.getByRole("heading", { name: "Choose your depot" }).waitFor();
  await inviteContext.close();

  // Confirm that the newly set password works in a clean browser session.
  const invitedOwnerContext = await browser.newContext();
  const invitedOwnerPage = await invitedOwnerContext.newPage();
  await login(invitedOwnerPage, passwordSetupEmail, invitePassword);
  await invitedOwnerPage.getByText(passwordSetupBusinessName, { exact: true }).waitFor();
  await invitedOwnerContext.close();

  // Exercise the public recovery form and actual Supabase email delivery.
  // Supabase CLI's disposable Inbucket captures the message; no real email is sent.
  const emailRecoveryContext = await browser.newContext();
  const emailRecoveryPage = await emailRecoveryContext.newPage();
  await emailRecoveryPage.goto(`${APP}/forgot-password`);
  await emailRecoveryPage.getByLabel("Account email").fill(passwordSetupEmail);
  await emailRecoveryPage.getByRole("button", { name: "Send password link" }).click();
  await emailRecoveryPage.getByRole("status").getByText(/If this email belongs/).waitFor();
  const deliveredRecoveryLink = await waitForRecoveryEmailLink(passwordSetupEmail);
  const deliveredRecoveryPassword = "Df!" + randomBytes(24).toString("base64url");
  await emailRecoveryPage.goto(deliveredRecoveryLink);
  await emailRecoveryPage.waitForURL("**/set-password", { timeout: 15000 });
  await emailRecoveryPage.getByLabel("New password").fill(deliveredRecoveryPassword);
  await emailRecoveryPage.getByLabel("Confirm password").fill(deliveredRecoveryPassword);
  await emailRecoveryPage.getByRole("button", { name: "Save password" }).click();
  await emailRecoveryPage.waitForURL("**/businesses", { timeout: 15000 });
  await emailRecoveryPage.getByRole("heading", { name: "Choose your depot" }).waitFor();
  await emailRecoveryContext.close();

  const emailRecoveredContext = await browser.newContext();
  const emailRecoveredPage = await emailRecoveredContext.newPage();
  await login(emailRecoveredPage, passwordSetupEmail, deliveredRecoveryPassword);
  await emailRecoveredPage.getByText(passwordSetupBusinessName, { exact: true }).waitFor();
  await emailRecoveredContext.close();

  // Exercise the recovery-token path separately for callback-level coverage.
  const generatedRecovery = await admin.auth.admin.generateLink({
    type: "recovery",
    email: passwordSetupEmail,
    options: { redirectTo: `${APP}/auth/confirm?next=%2Fset-password` },
  });
  if (generatedRecovery.error) throw generatedRecovery.error;
  const recoveryTokenHash = generatedRecovery.data.properties?.hashed_token;
  assert.ok(recoveryTokenHash, "GoTrue did not return a disposable recovery token hash");
  const recoveryPassword = "Df!" + randomBytes(24).toString("base64url");
  const recoveryContext = await browser.newContext();
  const recoveryPage = await recoveryContext.newPage();
  await recoveryPage.goto(`${APP}/auth/confirm?token_hash=${encodeURIComponent(recoveryTokenHash)}&type=recovery&next=%2Fset-password`);
  await recoveryPage.waitForURL("**/set-password", { timeout: 15000 });
  await recoveryPage.getByLabel("New password").fill(recoveryPassword);
  await recoveryPage.getByLabel("Confirm password").fill(recoveryPassword);
  await recoveryPage.getByRole("button", { name: "Save password" }).click();
  await recoveryPage.waitForURL("**/businesses", { timeout: 15000 });
  await recoveryPage.getByRole("heading", { name: "Choose your depot" }).waitFor();
  await recoveryContext.close();

  const recoveredOwnerContext = await browser.newContext();
  const recoveredOwnerPage = await recoveredOwnerContext.newPage();
  await login(recoveredOwnerPage, passwordSetupEmail, recoveryPassword);
  await recoveredOwnerPage.getByText(passwordSetupBusinessName, { exact: true }).waitFor();
  await recoveredOwnerContext.close();
  console.log("PASS: invitation, public recovery email delivery, callback token verification, password setup, and clean-browser sign-ins.");

  const context = await browser.newContext();
  const page = await context.newPage();

  // Owner A registers a depot through the real server action and authenticated RPC.
  await login(page, owners[0].email, password);
  const businessA = await registerDepot(page, owners[0].name, owners[0].address, owners[0].phone);
  await page.goto(APP + "/businesses");
  await page.getByText(owners[0].name, { exact: true }).waitFor();
  assert.equal(await page.getByText(owners[1].name, { exact: true }).count(), 0,
    "Owner A can see Owner B's depot before it exists");

  // Seed one tenant-A product/customer through admin SQL for a deterministic
  // checkout fixture. The bypassed write triggers are restored in the same
  // transaction; this script is guarded to a disposable loopback database.
  const crateId = randomUUID();
  const swapCrateId = randomUUID();
  const productId = randomUUID();
  const customerId = randomUUID();
  sql(`begin;
    alter table public.crate_types disable trigger legacy_scope_business_write;
    alter table public.crate_swap_rules disable trigger legacy_scope_business_write;
    alter table public.products disable trigger legacy_scope_business_write;
    alter table public.customers disable trigger legacy_scope_business_write;
    alter table public.stock disable trigger legacy_scope_business_write;
    insert into public.crate_types(id,business_id,name,empty_family,pocket_count)
      values ('${crateId}','${businessA}','E2E return crate','NBL',20),
             ('${swapCrateId}','${businessA}','E2E swap crate','NBL',20);
    insert into public.crate_swap_rules(business_id,owed_crate_type_id,returned_crate_type_id)
      values ('${businessA}','${crateId}','${swapCrateId}');
    insert into public.products(
      id,business_id,name,size,bottles_per_crate,full_crate_price,half_crate_price,
      quarter_crate_price,bottle_price,bottles_returnable,empty_family,crate_type,
      bottle_type,crate_type_id,is_active
    ) values (
      '${productId}','${businessA}','E2E Lager','50cl',20,8000,4000,2000,500,
      true,'NBL','E2E return crate','E2E return bottle','${crateId}',true
    );
    insert into public.customers(id,name,phone,business_id,empties_deposit_required)
      values ('${customerId}','E2E Customer','08000000009','${businessA}',false);
    insert into public.stock(product_id,total_bottles,business_id)
      values ('${productId}',40,'${businessA}');
    update private.businesses set status='active' where id='${businessA}';
    do $active_business$
    begin
      if (select status from private.businesses where id='${businessA}') is distinct from 'active' then
        raise exception 'The disposable checkout fixture business must be active';
      end if;
    end;
    $active_business$;
    alter table public.crate_types enable trigger legacy_scope_business_write;
    alter table public.crate_swap_rules enable trigger legacy_scope_business_write;
    alter table public.products enable trigger legacy_scope_business_write;
    alter table public.customers enable trigger legacy_scope_business_write;
    alter table public.stock enable trigger legacy_scope_business_write;
    commit;`);

  // A fresh browser context prevents cookies/session state from leaking between owners.
  const ownerBContext = await browser.newContext();
  const ownerBPage = await ownerBContext.newPage();
  await login(ownerBPage, owners[1].email, password);
  const businessB = await registerDepot(ownerBPage, owners[1].name, owners[1].address, owners[1].phone);
  assert.notEqual(businessA, businessB, "Owners were assigned the same business ID");

  await ownerBPage.goto(APP + "/businesses");
  await ownerBPage.getByText(owners[1].name, { exact: true }).waitFor();
  assert.equal(await ownerBPage.getByText(owners[0].name, { exact: true }).count(), 0,
    "Owner B can see Owner A's depot");

  // Direct URL access must not disclose the other tenant's business identity or setup data.
  const deniedA = await ownerBPage.goto(APP + `/businesses/${businessA}/drinks`);
  await ownerBPage.waitForLoadState("domcontentloaded");
  assert.equal(deniedA?.status(), 404, "Owner B direct access to Owner A depot must return 404");
  assert.equal(await ownerBPage.getByText(owners[0].name, { exact: true }).count(), 0,
    "Owner B can read Owner A's depot name through a direct URL");

  const deniedB = await page.goto(APP + `/businesses/${businessB}/drinks`);
  await page.waitForLoadState("domcontentloaded");
  assert.equal(deniedB?.status(), 404, "Owner A direct access to Owner B depot must return 404");
  assert.equal(await page.getByText(owners[1].name, { exact: true }).count(), 0,
    "Owner A can read Owner B's depot name through a direct URL");

  // Verify normal sign-in, depot switching and direct-URL auth with real
  // sessions in the same disposable loopback database, at phone size.
  const depotHomeContext = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  const depotHomePage = await depotHomeContext.newPage();
  // Test the same launch URL and public assets used by a home-screen install.
  const start = await depotHomePage.goto(APP + "/sign-in");
  assert.equal(start?.status(), 200);
  await depotHomePage.locator('[data-app-brand] [data-depotflow-mark="open-bay"]').waitFor();
  assert.equal(new URL(await depotHomePage.locator('link[rel="apple-touch-icon"]').getAttribute("href"), APP).pathname, "/icons/depotflow-192.png");
  assert.match(start.headers()["cache-control"] ?? "", /no-store/);
  const manifestPath = "/manifest.webmanifest";
  assert.equal(new URL(await depotHomePage.locator('link[rel="manifest"]').getAttribute("href"), APP).pathname, manifestPath);
  // An unauthenticated installer must receive JSON, not a sign-in redirect.
  const installResponse = await depotHomePage.request.get(APP + manifestPath, { maxRedirects: 0 });
  assert.equal(installResponse.status(), 200);
  assert.match(installResponse.headers()["content-type"] ?? "", /^application\/(manifest\+)?json\b/);
  assert.equal(installResponse.headers()["set-cookie"], undefined);
  const manifest = await installResponse.json();
  assert.equal(manifest.id, "/");
  assert.equal(manifest.name, "DepotFlow");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.start_url, "/sign-in");
  assert.equal(manifest.display, "standalone");
  for (const [size, purpose] of [[192, "any"], [512, "any"], [512, "maskable"]]) {
    const icon = manifest.icons.find((item) => item.sizes === `${size}x${size}` && item.purpose === purpose);
    assert.ok(icon, `Missing ${size}px ${purpose} icon`);
    const iconUrl = new URL(icon.src, APP);
    assert.equal(iconUrl.origin, new URL(APP).origin);
    const response = await depotHomePage.request.get(iconUrl.href, { maxRedirects: 0 });
    assert.equal(response.status(), 200);
    assert.match(response.headers()["content-type"] ?? "", /^image\/png\b/);
    const png = await response.body();
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
  console.log("PASS: DepotFlow installation manifest, public launcher icons, and signed-out launch.");
  const launchInstalled = () => depotHomePage.goto(new URL(manifest.start_url, APP).href);
  const signInNormally = async (email, destination) => {
    await depotHomeContext.clearCookies();
    await launchInstalled();
    await depotHomePage.getByLabel("Email").fill(email);
    await depotHomePage.getByLabel("Password").fill(password);
    await depotHomePage.getByRole("button", { name: "Sign in", exact: true }).click();
    await depotHomePage.waitForURL(APP + destination, { timeout: 15000 });
  };
  const homeA = `/businesses/${businessA}`;
  const homeB = `/businesses/${businessB}`;
  await signInNormally(owners[0].email, homeA);
  await launchInstalled();
  await depotHomePage.waitForURL(APP + homeA);
  await depotHomePage.getByRole("heading", { name: "Your shop today", level: 1, exact: true }).waitFor();
  await depotHomePage.getByText(owners[0].name, { exact: true }).waitFor();
  await depotHomePage.locator('[data-depot-masthead] [data-depotflow-mark="open-bay"]').waitFor();
  const mobileNav = depotHomePage.getByRole("navigation", { name: "Mobile shop", exact: true });
  assert.equal(await mobileNav.getByRole("link", { name: "Customers", exact: true }).getAttribute("href"), homeA + "/customers");
  assert.equal(await mobileNav.getByRole("link", { name: "Stock", exact: true }).getAttribute("href"), homeA + "/stock");
  const unavailableSale = mobileNav.getByRole("link", { name: "Sale", exact: true });
  assert.equal(await unavailableSale.getAttribute("aria-disabled"), "true");
  assert.equal(await unavailableSale.getAttribute("href"), null);

  // This script is loopback-only. Temporarily lower the existing checkout
  // fixture to an exact one-crate read, then restore it before later sale tests.
  const attention = depotHomePage.getByRole("region", { name: "Needs attention", exact: true });
  assert.equal(await attention.getByRole("link",{name:/Low stock/}).count(), 0, "Two measured crates must not create a low-stock alert");
  const setFixtureStock = (amount) => sql(`begin;
    alter table public.stock disable trigger legacy_scope_business_write;
    update public.stock set total_bottles=${amount} where product_id='${productId}' and business_id='${businessA}';
    alter table public.stock enable trigger legacy_scope_business_write;
    commit;`);
  setFixtureStock(20);
  try {
    assert.equal((await depotHomePage.goto(APP + homeA))?.status(), 200);
    const lowStock = attention.getByRole("link", { name: "Needs attention: Low stock. 1 drink at one crate or less", exact: true });
    const collapsed = attention.locator("details:not([open]) > summary");
    if (await collapsed.count()) await collapsed.click();
    await lowStock.waitFor();
    assert.equal(await depotHomePage.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
    assert.equal(await lowStock.getAttribute("href"), homeA + "/stock?filter=low#stock-drinks");
    await lowStock.click();
    await depotHomePage.waitForURL(APP + homeA + "/stock?filter=low#stock-drinks");
    await depotHomePage.getByRole("heading", { name: "Drinks", exact: true }).waitFor();
    const stockFilters = depotHomePage.getByRole("group", { name: "Filter drinks by stock" });
    assert.equal(await stockFilters.getByRole("button", { name: "Low stock", exact: true }).getAttribute("aria-pressed"), "true");
    const lowRows = depotHomePage.getByRole("list", { name: "Drinks on hand" }).getByRole("listitem");
    await lowRows.getByText("E2E Lager", { exact: true }).waitFor();
    await lowRows.getByText("Low stock", { exact: true }).waitFor();
    assert.equal(await lowRows.count(), 1);
    assert.equal(await lowRows.getByRole("link", { name: /Add stock:|Set count|Set selling price/ }).count(), 0);
    await stockFilters.getByRole("button", { name: "All", exact: true }).click();
    assert.equal(await stockFilters.getByRole("button", { name: "All", exact: true }).getAttribute("aria-pressed"), "true");

    // The first-price rollout is optional in this browser stack. When absent,
    // use a disposable fixture with its existing owner-scoped scalar shape to
    // exercise two real strip rows without installing the price rollout SQL.
    const fixtureCountMissing = sql("select to_regprocedure('public.owner_depot_first_crate_price_count(uuid)') is null") === "t";
    if (fixtureCountMissing) {
      const fixtureOwner = sql(`select user_id from private.business_memberships
        where business_id='${businessA}' and member_kind='owner' and status='active'`);
      sql(`begin;
        create function public.owner_depot_first_crate_price_count(p_business_id uuid)
        returns integer language sql stable security invoker set search_path='' as $fixture$
          select case when p_business_id='${businessA}'::uuid and auth.uid()='${fixtureOwner}'::uuid
                 then 1 else 0 end
        $fixture$;
        revoke all on function public.owner_depot_first_crate_price_count(uuid) from public,anon;
        grant execute on function public.owner_depot_first_crate_price_count(uuid) to authenticated;
        notify pgrst, 'reload schema';
        commit;`);
      try {
        for (let attempt = 0; attempt < 10; attempt++) {
          await depotHomePage.goto(APP + homeA);
          if (await attention.locator("summary").count() === 1) break;
          await delay(250);
        }
        const summary = attention.locator("summary");
        await summary.waitFor();
        await summary.focus();
        await summary.press("Enter");
        const tasks = attention.getByRole("list", { name: "Tasks needing attention" });
        await tasks.waitFor({ state: "visible" });
        assert.equal(await depotHomePage.evaluate(() =>
          document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
        assert.equal(await tasks.getByRole("listitem").count(), 2);
        assert.equal(await tasks.getByRole("link", { name: /Low stock/ }).getAttribute("href"), homeA + "/stock?filter=low#stock-drinks");
        assert.equal(await tasks.getByRole("link", { name: /Set selling prices/ }).getAttribute("href"), homeA + "/prices/manage?pending=1");
      } finally {
        sql("drop function public.owner_depot_first_crate_price_count(uuid); notify pgrst, 'reload schema';");
      }
    }
    // Force a capped response in the signed app by extending only this
    // disposable depot's active roster. Unknown quantities get no stock rows.
    const capPrefix = "E2E notification cap " + randomUUID();
    sql(`begin;
      alter table public.products disable trigger legacy_scope_business_write;
      insert into public.products(
        id,business_id,name,size,bottles_per_crate,full_crate_price,half_crate_price,
        quarter_crate_price,bottle_price,bottles_returnable,empty_family,crate_type,
        bottle_type,crate_type_id,is_active
      ) select gen_random_uuid(),business_id,'${capPrefix} ' || idx,size,bottles_per_crate,
        full_crate_price,half_crate_price,quarter_crate_price,bottle_price,bottles_returnable,
        empty_family,crate_type,bottle_type,crate_type_id,is_active
        from public.products cross join generate_series(1,250) as series(idx)
        where id='${productId}';
      alter table public.products enable trigger legacy_scope_business_write;
      commit;`);
    try {
      assert.equal((await depotHomePage.goto(APP + homeA))?.status(), 200);
      assert.equal(await attention.getByRole("link", { name: /Low stock/ }).count(), 0,
        "Home must not publish a partial low-stock result");
    } finally {
      sql(`begin;
        alter table public.products disable trigger legacy_scope_business_write;
        delete from public.products where business_id='${businessA}' and name like '${capPrefix} %';
        alter table public.products enable trigger legacy_scope_business_write;
        commit;`);
    }
    assert.equal((await ownerBPage.goto(APP + homeA))?.status(), 404);
    assert.equal(await ownerBPage.getByRole("region", { name: "Needs attention", exact: true }).count(), 0);
    assert.equal(sql(`select total_bottles from public.stock where product_id='${productId}'`), "20",
      "Following an attention item must not change stock");
  } finally {
    setFixtureStock(40);
  }
  assert.equal((await depotHomePage.goto(APP + homeA))?.status(), 200);
  assert.equal(await attention.getByRole("link", { name: /Low stock/ }).count(), 0);
  console.log("PASS: signed phone Home shows only measured low stock, opens existing Drinks, and hides it from another owner.");

  assert.equal((await depotHomePage.goto(APP + homeB))?.status(), 404);
  assert.equal(await depotHomePage.getByText(owners[1].name, { exact: true }).count(), 0);
  await signInNormally(owners[1].email, homeB);
  assert.equal(await depotHomePage.getByRole("link", { name: "Continue setup" }).getAttribute("href"), homeB + "/drinks");
  assert.equal(await depotHomePage.getByRole("link", { name: "Record a sale" }).count(), 0);
  assert.equal((await depotHomePage.goto(APP + homeA))?.status(), 404);

  const branchName = "Second E2E depot";
  const branchId = await registerDepot(depotHomePage, branchName, "202 Prototype Avenue", "08000000019");
  const branchHome = `/businesses/${branchId}`;
  await signInNormally(owners[1].email, "/businesses");
  await launchInstalled();
  await depotHomePage.waitForURL(APP + "/businesses");
  await depotHomePage.getByRole("link", { name: new RegExp(owners[1].name) }).click();
  await depotHomePage.waitForURL(APP + homeB);
  await depotHomePage.getByRole("link", { name: "Switch depot" }).click();
  await depotHomePage.getByRole("link", { name: new RegExp(branchName) }).click();
  await depotHomePage.waitForURL(APP + branchHome);
  await depotHomePage.getByRole("heading", { name: branchName, exact: true }).waitFor();
  assert.equal(await depotHomePage.getByRole("link", { name: /Stock/ }).getAttribute("href"), branchHome + "/stock");
  assert.equal(await depotHomePage.getByRole("link", { name: /Customers/ }).getAttribute("href"), branchHome + "/customers");
  const setupHomeState = await depotHomeContext.storageState();
  const responsiveHomeWidths = [320, 768, 1280];
  async function assertHomeFitsViewport(home) {
    const fit = await home.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    assert.equal(fit, true, "Home must not require horizontal scrolling");
  }
  for (const width of responsiveHomeWidths) {
    const context = await browser.newContext({ storageState: setupHomeState, viewport: { width, height: 900 },
      isMobile: width < 600, hasTouch: width < 600, reducedMotion: "reduce" });
    try {
      const home = await context.newPage();
      assert.equal((await home.goto(APP + branchHome))?.status(), 200);
      await home.getByRole("heading", { name: branchName, exact: true }).waitFor();
      assert.equal(await home.getByRole("link", { name: "Record a sale", exact: true }).count(), 0);
      await assertHomeFitsViewport(home);
      await home.getByRole("link", { name: "Continue setup", exact: true }).click();
      await home.waitForURL(APP + branchHome + "/drinks");
      await home.goBack();
      await home.waitForURL(APP + branchHome);
      await home.getByRole("heading", { name: branchName, exact: true }).waitFor();
      await assertHomeFitsViewport(home);
    } finally {
      await context.close();
    }
  }
  console.log("PASS: responsive Depot Home setup navigation and return at 320, 768, and 1280px.");
  await depotHomeContext.close();
  console.log("PASS: single-depot Home, cross-owner denial, and same-owner depot switching.");

  // Preserve the older tenant checkout tests for an unselected depot, but
  // first prove the interval before the selector becomes visible is closed.
  const tenantSalesUrl=APP + `/businesses/${businessA}/sales`;
  assert.equal(sql("select to_regprocedure('public.depot_original_checkout_access(uuid)') is null"),"t");
  await page.goto(tenantSalesUrl);
  await page.getByRole("heading", { name: "New checkout is paused" }).waitFor();
  assert.equal(await page.getByLabel("Customer").count(),0);
  // Load the real read-only access function against the real, unselected
  // pilot table and predicate. Do not replace the old test's tenant writer:
  // no pilot is configured in this compatibility fixture.
  const scopeSource=readFileSync("docs/release-evidence/candidate-scoped-full-checkout-pilot.sql","utf8");
  const scopeBoundary="-- Hold all three rows until commit.";
  assert.equal(scopeSource.split(scopeBoundary).length,2);
  sql(scopeSource.split(scopeBoundary)[0]+"\ncommit;\n"+
      readFileSync("docs/release-evidence/candidate-original-checkout-access.sql","utf8"));
  assert.equal(sql("select count(*) from private.full_checkout_pilot where singleton and business_id is null and not enabled"),"1");
  sql("notify pgrst, 'reload schema'");
  for(let attempt=0;attempt<8;attempt++){
    await page.goto(tenantSalesUrl);
    if(await page.getByLabel("Customer").count()===1) break;
    await delay(300);
  }
  await page.getByRole("heading", { name: "Record a sale" }).waitFor();
  await page.getByLabel("Customer").selectOption(customerId);
  await page.getByLabel("Drink").selectOption(productId);
  await page.getByLabel("Full crates").fill("1");
  await page.getByRole("button", { name: "Add drink to sale" }).click();
  await page.getByRole("button", { name: "Review returned empties" }).click();
  await page.getByRole("button", { name: "Something different", exact:true }).click();
  await page.getByRole("textbox", { name: "E2E return crate empty crates" }).fill("0");
  await page.getByRole("textbox", { name: "Empty bottles · E2E return bottle" }).fill("10");
  await page.locator("details").filter({ hasText: "Add a different type" }).locator("summary").click();
  await page.getByLabel("Different empty crate type").selectOption(swapCrateId);
  await page.getByRole("textbox", { name: "E2E swap crate empty crates" }).fill("1");
  await page.getByText("Kept aside stays out of empty stock. Accepted instead adds the returned type to empty stock when you save.",{exact:true}).waitFor();
  await page.getByRole("button", { name: "Accepted as replacement · Reduces empties owed",exact:true }).click();
  await page.getByRole("button", { name: "Record what happened" }).click();
  await page.getByText(/accepted instead · returned type will go into empty stock when saved; reduces empties owed today/).waitFor();
  await page.getByRole("button", { name: "Next: Enter payment" }).click();
  await page.getByLabel("Paying now for drinks (₦)").fill("3000");
  await page.getByRole("button", { name: "One method", exact: true }).click();
  await page.getByRole("combobox", { name: "Method", exact: true }).selectOption("cash");
  await page.getByRole("button", { name: "Record sale" }).click();
  await page.waitForFunction(() =>
    document.body.innerText.includes("Sale recorded") ||
    [...document.querySelectorAll('[role="alert"]')].some(node => (node.textContent ?? "").trim().length > 0),
    { timeout: 15000 },
  );
  const checkoutError = await page.locator('[role="alert"]').evaluateAll(nodes =>
    nodes.map(node => (node.textContent ?? "").trim()).filter(Boolean).join("\\n"),
  );
  assert.equal(checkoutError, "", "Checkout rejected by the server: " + checkoutError);
  console.log("Checkout confirmation body:", await page.locator("body").innerText());
  console.log("Checkout status:", await page.locator('[role="status"]').allTextContents());
  console.log("Receipt links:", await page.locator('a[href*="/sales/"][href$="/receipt"]').evaluateAll(nodes => nodes.map(node => ({ href: node.getAttribute("href"), text: node.textContent }))));
  const receiptLink = page.locator('a[href^="/businesses/"][href$="/receipt"]');
  await receiptLink.waitFor({ state: "visible", timeout: 10000 });
  await receiptLink.click();
  await page.getByRole("heading", { name: "Sale receipt", exact: true }).waitFor();
  const totals = page.getByRole("region", { name: "Sale totals" });
  for (const [label, value] of [["Sale total", "₦8000"], ["Amount paid", "₦3000"], ["Unpaid on this sale", "₦5000"]]) {
    assert.equal(await totals.getByText(label, { exact: true }).locator("xpath=following-sibling::dd[1]").innerText(), value);
  }
  await page.getByRole("button", { name: "Share receipt" }).waitFor();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save PNG" }).click();
  const image = await download;
  const png = readFileSync(await image.path());
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  const header = await sharp(png).extract({ left: 91, top: 58, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  assert.deepEqual([...header], [28, 25, 23], "Saved receipt must include the monochrome Open Bay mark");
  await page.getByText("Receipt PNG saved.", { exact: true }).waitFor();
  const saleMatch = page.url().match(/\/businesses\/[0-9a-f-]+\/sales\/([0-9a-f-]+)\/receipt$/);
  assert.ok(saleMatch, "Successful checkout did not open its tenant receipt");
  const saleId = saleMatch[1];

  assert.equal(sql(`select total_bottles from public.stock where product_id='${productId}'`), "20",
    "Checkout did not reduce only the sold product stock");
  assert.equal(sql(`select quantity from public.empty_crate_stock where crate_type_id='${swapCrateId}'`), "1",
    "Accepted replacement crate was not added to this depot's empty-crate stock");
  assert.equal(sql(`select coalesce((select quantity from public.empty_crate_stock where crate_type_id='${crateId}'),0)`), "0",
    "The unreturned owed crate type was incorrectly added to empty-crate stock");
  assert.equal(sql(`select quantity from public.empty_bottle_stock where business_id='${businessA}' and bottle_type='E2E return bottle'`), "10",
    "Returned bottles were not added to this depot's empty-bottle stock");
  assert.equal(sql(`select amount from public.money_owed where customer_id='${customerId}'`), "5000",
    "Partial payment did not create the expected customer debt");
  assert.equal(sql(`select quantity from public.bottle_obligations where customer_id='${customerId}'`), "10",
    "Unreturned empty bottles were not left owed by the customer");
  assert.equal(sql(`select count(*) from public.sales where id='${saleId}' and business_id='${businessA}'`), "1",
    "Sale was not persisted under the correct business");
  assert.equal(sql(`select receipt_customer_name from public.sales where id='${saleId}'`), "E2E Customer",
    "Receipt did not capture the customer name");
  assert.equal(sql(`select receipt_business->>'name' from public.sales where id='${saleId}'`), owners[0].name,
    "Receipt did not capture the correct depot profile");

  // Counts must be visible on the directory card before opening the account.
  assert.equal((await page.goto(APP + `/businesses/${businessA}/customers`))?.status(), 200);
  const owingCard = page.getByRole("link", {name:"View account for E2E Customer",exact:true});
  const stillOwesCrates = Number(sql(`select coalesce(sum(quantity),0) from public.crate_obligations where business_id='${businessA}' and customer_id='${customerId}'`));
  await owingCard.getByText(`${stillOwesCrates} ${stillOwesCrates===1?"crate":"crates"} owed`, {exact:true}).waitFor();
  await owingCard.getByText("10 bottles owed", {exact:true}).waitFor();
  assert.match(await owingCard.getAttribute("aria-describedby"), /.+/);
  assert.equal((await ownerBPage.goto(APP + `/businesses/${businessA}/customers`))?.status(), 404);

  const owedPath = APP + `/businesses/${businessA}/customers/${customerId}/pay`;
  assert.equal((await page.goto(owedPath))?.status(), 200);
  const overview = page.getByRole("region", {name:"Current balances", exact:true});
  const owed = overview.getByRole("button",{name:/^Empty bottles owed/});
  const crateTile=overview.locator("[data-balance-tone]").filter({hasText:"Empty crates owed"});
  const height=async el=>Math.round((await el.boundingBox()).height);
  await owed.getByText("Empty bottles owed", { exact: true }).waitFor();
  await crateTile.waitFor();
  const closedHeights=await Promise.all([height(owed),height(crateTile)]);
  await owed.click();
  const bottleBreakdown=overview.getByRole("region",{name:"Empty bottles owed breakdown",exact:true});
  await bottleBreakdown.waitFor();
  assert.deepEqual(await Promise.all([height(owed),height(crateTile)]),closedHeights,"Opening bottles must not resize either card");
  assert.ok((await bottleBreakdown.boundingBox()).width > (await owed.boundingBox()).width,"Breakdown must use the whole row, not the bottle tile");
  await page.getByRole("region", { name: "Bottles owed", exact: true }).getByText("E2E return bottle", { exact: true }).waitFor();
  assert.equal(await page.getByRole("region", { name: "Bottles owed", exact: true }).getByText("10", { exact: true }).count(), 1);
  assert.equal(await page.getByText("Empties owed", {exact:true}).filter({visible:true}).count(),0);
  assert.equal(await page.getByText("Money owed", {exact:true}).filter({visible:true}).count(),1);
  await owed.click();
  assert.equal(await owed.getAttribute("aria-expanded"),"false");
  await bottleBreakdown.waitFor({state:"hidden"});
  if (stillOwesCrates > 0) {
    await overview.getByRole("button",{name:/^Empty crates owed/}).click();
    await overview.getByRole("region",{name:"Crates owed",exact:true}).waitFor();
  }
  assert.equal((await ownerBPage.goto(owedPath))?.status(), 404, "Owner B cannot see Owner A's customer empties");

  // Customer management must exist on the shared depot account, not only
  // the original shop. Exercise actual save and unrelated ledger isolation.
  const manage = page.getByRole("link", {name:"Manage", exact:true});
  const editPath = owedPath.replace(/\/pay$/, "/edit");
  assert.equal(new URL(await manage.getAttribute("href"), APP).href, editPath);
  await manage.click();
  await page.getByRole("heading", {name:"Manage Customer"}).waitFor();
  const foreignEdit = await ownerBPage.goto(editPath);
  assert.equal(foreignEdit?.status(), 404);
  await page.getByRole("textbox", {name:"Name", exact:true}).fill("E2E Customer Updated");
  await page.getByRole("button", {name:"Save changes", exact:true}).click();
  await page.getByRole("status").filter({hasText:"Customer details saved."}).waitFor();
  assert.equal(sql(`select name from public.customers where id='${customerId}' and business_id='${businessA}'`), "E2E Customer Updated");
  assert.equal(sql(`select amount from public.money_owed where customer_id='${customerId}'`), "5000");
  assert.equal(sql(`select quantity from public.bottle_obligations where customer_id='${customerId}'`), "10");
  assert.equal(sql(`select receipt_customer_name from public.sales where id='${saleId}'`), "E2E Customer");
  await page.getByRole("link", {name:"Manage", exact:true}).click();
  await page.getByRole("textbox", {name:"Name", exact:true}).fill("E2E Customer");
  await page.getByRole("button", {name:"Save changes", exact:true}).click();
  await page.getByRole("status").filter({hasText:"Customer details saved."}).waitFor();

  const balances = page.getByRole("region", {name:"Current balances", exact:true});
  await balances.getByText("Empty crates owed", {exact:true}).waitFor();
  await balances.getByText("Empty bottles owed", {exact:true}).waitFor();
  await page.getByRole("link", {name:"Manage", exact:true}).click();
  await page.getByRole("button", {name:"Deposit required", exact:true}).click();
  await page.getByRole("status").filter({hasText:"Empties terms saved."}).waitFor();
  assert.equal(sql(`select empties_deposit_required from public.customers where id='${customerId}'`), "t");
  await page.getByRole("button", {name:"Can owe empties", exact:true}).click();
  await page.getByRole("button", {name:"Can owe empties", exact:true, pressed:true}).waitFor();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", {name:"Archive Customer", exact:true}).click();
  await page.getByText(/Archived\. History stays available/).waitFor();
  assert.equal(await page.getByRole("button", {name:"Record payment",exact:true}).count(), 0);
  const archiveUrl = APP + `/businesses/${businessA}/customers/archived`;
  assert.equal((await ownerBPage.goto(archiveUrl))?.status(), 404);
  assert.equal((await page.goto(archiveUrl))?.status(), 200);
  await page.getByRole("link", {name:"View account for E2E Customer",exact:true}).click();
  await page.getByRole("link", {name:"Manage",exact:true}).click();
  await page.getByRole("button", {name:"Restore Customer",exact:true}).click();
  await page.getByRole("heading", {name:"E2E Customer",exact:true}).waitFor();
  assert.equal(sql(`select archived_at is null from public.customers where id='${customerId}'`), "t");
  console.log("PASS: owner can manage their customer without changing money, empties or the old receipt.");
  const deniedReceipt = await ownerBPage.goto(APP + `/businesses/${businessA}/sales/${saleId}/receipt`);
  assert.equal(deniedReceipt?.status(), 404, "Owner B direct access to Owner A's receipt must return 404");

  console.log("PASS: two real browser sessions registered separate depots; picker and direct-URL checks did not leak tenant names.");
  await rehearseLegacyEmptyCrateRecovery(browser, legacyEmail, password, legacyCountCrateId, owners[0].email);
  const openingContext = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  const openingPage = await openingContext.newPage();
  await login(openingPage, passwordSetupEmail, recoveryPassword);
  await rehearseInvitedDepotOpening(
    openingPage, ownerBPage, passwordSetupBusiness.businessId, passwordSetupBusinessName,
    passwordSetupEmail, recoveryPassword,
  );
  // Rehearse the guided sequence on the separate clean invited depot.
  // Opt in only on this disposable stack and leave production gates unchanged.
  sql("update private.depot_preprice_gate set enabled=true where singleton");
  const guideAccount = await admin.auth.admin.updateUserById(invited.data.user.id,
    { password, email_confirm: true });
  if (guideAccount.error) throw guideAccount.error;
  const guideContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const guidePage = await guideContext.newPage();
  await guidePage.goto(APP + "/sign-in");
  await guidePage.getByLabel("Email").fill(invitationEmail);
  await guidePage.getByLabel("Password").fill(password);
  await guidePage.getByRole("button", { name: "Sign in", exact: true }).click();
  const guideDepot = `/businesses/${provisionedInvite.businessId}`;
  await guidePage.waitForURL(APP + guideDepot);
  await guidePage.goto(APP + guideDepot + "/drinks/catalogue");
  await guidePage.getByRole("checkbox", { name: "Select Goldberg", exact: true }).check();
  await guidePage.getByRole("checkbox", { name: "Select Ice Black", exact: true }).check();
  await guidePage.getByRole("checkbox", { name: "Select 33", exact: true }).check();
  await guidePage.getByRole("checkbox", { name: "Select Life", exact: true }).check();
  await guidePage.getByRole("checkbox", { name: "Select Gulder", exact: true }).check();
  await guidePage.getByRole("checkbox", { name: "Select Amstel Can", exact: true }).check();
  await guidePage.getByRole("button", { name: "Save choices" }).click();
  await guidePage.getByRole("link", { name: "Setup checklist", exact: true }).click();
  await guidePage.getByRole("link", { name: "Count drinks", exact: true }).click();
  await guidePage.getByText("Goldberg · NB · 12 bottles per crate", { exact: true }).waitFor();
  await guidePage.getByLabel("Full crates", { exact: true }).fill("0");
  await guidePage.getByLabel("Loose bottles", { exact: true }).fill("13");
  await guidePage.getByRole("button", { name: "Save drink count" }).click();
  await guidePage.waitForURL(APP + guideDepot + "/drinks");
  // The bulk pilot is independent; switch routes only in this disposable depot.
  sql(`update private.depot_bulk_drink_gate set enabled=true,business_id='${provisionedInvite.businessId}' where singleton`);
  await guidePage.reload();
  const cleanState = await guideContext.storageState();
  const cleanDevice = await browser.newContext({storageState:{cookies:cleanState.cookies,origins:[]}});
  const cleanPage = await cleanDevice.newPage();
  await cleanPage.goto(APP + guideDepot + "/drinks");
  await cleanPage.getByText("1 drink count saved", {exact:true}).waitFor();
  await cleanPage.getByRole("region",{name:"Next setup step"}).getByRole("link",{name:"Confirm drink choices"}).waitFor();
  assert.equal(sql(`select count(*) from private.depot_opening_drink_selection where business_id='${provisionedInvite.businessId}'`),"0");
  await guidePage.getByRole("region",{name:"Next setup step"}).getByRole("link",{name:"Confirm drink choices"}).click();
  await guidePage.getByRole("button",{name:"Save for this depot"}).click();
  await guidePage.getByText("6 drinks selected · Saved for this depot",{exact:true}).waitFor();
  await guidePage.getByRole("link",{name:"Setup checklist",exact:true}).click();
  await cleanPage.reload();
  await cleanPage.getByText("6 selected for this depot.",{exact:true}).waitFor();
  await cleanPage.getByRole("region",{name:"Next setup step"}).getByRole("link",{name:"Count drinks",exact:true}).click();
  await cleanPage.getByText("1 of 6 drinks counted",{exact:true}).waitFor();
  await cleanDevice.close();
  const oldAddCatalogue = sql("select id from public.product_catalogue where name='33' and manufacturer='NB'");
  assert.match(oldAddCatalogue, /^[\da-f-]{36}$/);
  await guidePage.goto(APP + guideDepot + "/drinks/add?catalogue=" + oldAddCatalogue);
  await guidePage.waitForURL(APP + guideDepot + "/drinks/catalogue?review=1");
  await guidePage.getByRole("heading", { name: "Your selected drinks" }).waitFor();
  await guidePage.getByText("Review choices", { exact: true }).click();
  assert.equal(await guidePage.getByRole("link", { name: /^Set up / }).count(), 0);
  assert.equal(await guidePage.getByLabel("Bottles per crate").count(), 0);
  const reviewCount = guidePage.getByRole("link", { name: "Count drinks", exact: true });
  assert.equal(await reviewCount.getAttribute("href"), guideDepot + "/drinks/count-list");
  await reviewCount.click();
  await guidePage.waitForURL(APP + guideDepot + "/drinks/count-list");
  await guidePage.getByRole("link", { name: "Setup checklist", exact: true }).click();
  await guidePage.waitForURL(APP + guideDepot + "/drinks");
  const remainingDrinks = guidePage.getByRole("region", { name: "Next setup step" }).getByRole("link", { name: "Count drinks", exact: true });
  await remainingDrinks.waitFor();
  assert.equal(await remainingDrinks.getAttribute("href"), guideDepot + "/drinks/count-list");
  await remainingDrinks.click();
  await guidePage.waitForURL(APP + guideDepot + "/drinks/count-list");
  await guidePage.getByText("0 full crates · 13 loose bottles · Saved", { exact: true }).waitFor();
  const thirtyThree = guidePage.getByRole("group", { name: "33", exact: true });
  const life = guidePage.getByRole("group", { name: "Life", exact: true });
  const noMapping = guidePage.getByRole("group", { name: "Ice Black", exact: true });
  await guidePage.getByText("1 of 6 drinks counted", { exact: true }).waitFor();
  const stillToCount = guidePage.getByRole("region", { name: "Still to count" });
  const savedCounts = guidePage.getByRole("region", { name: "Saved counts" });
  await stillToCount.getByRole("group", { name: "33", exact: true }).waitFor();
  await savedCounts.getByRole("group", { name: "Goldberg", exact: true })
    .getByText("Regular NB crate · 12 bottles per crate", { exact: true }).waitFor();
  await thirtyThree.getByText("Regular NB crate · 12 bottles per crate", { exact: true }).waitFor();
  assert.deepEqual(await guidePage.locator('section[aria-label="Still to count"],section[aria-label="Saved counts"]').evaluateAll(
    nodes => nodes.map(node => node.getAttribute("aria-label"))), ["Still to count", "Saved counts"]);
  assert.equal(await noMapping.getByLabel("Full crates", { exact: true }).count(), 0);
  await noMapping.getByLabel("Total bottles or cans", { exact: true }).fill("7");
  const gulder = guidePage.getByRole("group", { name: "Gulder", exact: true });
  const carton = guidePage.getByRole("group", { name: "Amstel Can", exact: true });
  await gulder.getByLabel("Full crates", { exact: true }).fill("2");
  await gulder.getByLabel("Loose bottles", { exact: true }).fill("3");
  await carton.getByText(/^[0-9]+ cans per carton$/).waitFor();
  await carton.getByLabel("Full cartons", { exact: true }).fill("1");
  await carton.getByLabel("Loose cans", { exact: true }).fill("6");
  await thirtyThree.getByLabel("Full crates", { exact: true }).fill("2");
  await thirtyThree.getByLabel("Loose bottles", { exact: true }).fill("1");
  await life.getByLabel("Full crates", { exact: true }).fill("0");
  await guidePage.getByRole("button", { name: "Save drink counts", exact: true }).click();
  await guidePage.getByText("Enter both numbers for a drink, or leave both blank for later.", { exact: true }).waitFor();
  assert.equal(await noMapping.getByLabel("Total bottles or cans", { exact: true }).inputValue(), "7");
  assert.equal(await thirtyThree.getByLabel("Full crates", { exact: true }).inputValue(), "2");
  await life.getByLabel("Loose bottles", { exact: true }).fill("13");
  assert.equal(await guidePage.getByLabel("Empty crates", { exact: true }).count(), 0);
  await life.getByLabel("Loose bottles", { exact: true }).press("Enter");
  await guidePage.getByRole("heading", { name: /Still to count/ }).click();
  await stillToCount.getByRole("group", { name: "Life", exact: true }).waitFor();
  assert.equal(sql(`select count(*) from private.depot_bulk_drink_counts where business_id='${provisionedInvite.businessId}'`), "0",
    "Typing, pressing Enter in a count field, and leaving it must not save automatically");
  await guidePage.getByRole("button", { name: "Save drink counts", exact: true }).click();
  await guidePage.waitForURL(`**${guideDepot}/drinks/count-list?saved=1`);
  await guidePage.reload();
  await thirtyThree.getByText("2 full crates · 1 loose bottle · Saved", { exact: true }).waitFor();
  await noMapping.getByText("7 counted · Saved", { exact: true }).waitFor();
  await carton.getByText("1 full carton · 6 loose cans · Saved", { exact: true }).waitFor();
  await gulder.getByText("2 full crates · 3 loose bottles · Saved", { exact: true }).waitFor();
  await guidePage.getByText("6 of 6 drinks counted", { exact: true }).waitFor();
  assert.equal(await stillToCount.count(), 0);
  await savedCounts.getByRole("group", { name: "Life", exact: true }).waitFor();
  assert.equal(sql(`select count(*) from private.depot_bulk_drink_counts where business_id='${provisionedInvite.businessId}'`), "5");
  assert.equal(sql(`select count(*) from public.stock where business_id='${provisionedInvite.businessId}'`), "0");
  console.log("PASS: several verified drinks count together while saved Goldberg and empties remain unchanged.");
  const revisionPath = APP + guideDepot + "/drinks/count-list";
  const staleCountPage = await guideContext.newPage();
  await staleCountPage.goto(revisionPath);
  await staleCountPage.getByRole("button", { name: "Edit count for Goldberg" }).click();
  await guidePage.getByRole("button", { name: "Edit count for Goldberg" }).click();
  const editor = guidePage.getByRole("form", { name: "Edit Goldberg count" });
  const staleEditor = staleCountPage.getByRole("form", { name: "Edit Goldberg count" });
  assert.equal(await editor.getByLabel("Loose bottles").inputValue(), "13");
  await editor.getByLabel("Full crates").fill("1");
  await editor.getByLabel("Loose bottles").fill("6");
  await editor.getByRole("button", { name: "Save correction" }).click();
  await guidePage.getByText("1 full crate · 6 loose bottles · Saved", { exact: true }).waitFor();
  await staleEditor.getByLabel("Loose bottles").fill("99");
  await staleEditor.getByRole("button", { name: "Save correction" }).click();
  await staleEditor.getByText("This count was updated in another tab. Reload before editing it again.", { exact: true }).waitFor();
  await guidePage.reload();
  await guidePage.getByText("1 full crate · 6 loose bottles · Saved", { exact: true }).waitFor();
  await staleCountPage.close();
  assert.equal(await guidePage.getByRole("link", { name: "Count returns", exact: true }).count(), 0);
  await guidePage.getByRole("link", { name: "Finish drink counts", exact: true }).click();
  await guidePage.waitForURL(APP + guideDepot + "/drinks");
  await guidePage.getByRole("progressbar", { name: "Setup progress" })
    .and(guidePage.locator('[aria-valuenow="2"][aria-valuemax="7"]')).waitFor();
  await guidePage.getByText("6 of 6 selected drinks counted.", { exact: true }).waitFor();
  const nextSetup = guidePage.getByRole("region", { name: "Next setup step" });
  await nextSetup.getByRole("link", { name: "Count returns", exact: true }).click();
  const emptiesUrl = APP + guideDepot + "/drinks/opening-empties";
  await guidePage.waitForURL(emptiesUrl);
  const oldEmpties = await guideContext.newPage();
  await oldEmpties.goto(emptiesUrl);
  for (const page of [guidePage,oldEmpties]) {
    await page.getByRole("heading", {name:"Count returns", exact:true}).waitFor();
    await page.getByLabel("Complete crates",{exact:true}).fill(page === oldEmpties ? "99" : "2");
    await page.getByLabel("Add extra crates").selectOption({label:"Regular NB crate · 12 pockets"});
    await page.getByLabel("Regular NB crate · 12 pockets", {exact:true}).fill(page === oldEmpties ? "99" : "1");
  }
  await guidePage.getByLabel("Add extra crates").selectOption({label:"Star Radler crate · 20 pockets"});
  await guidePage.getByLabel("Star Radler crate · 20 pockets", {exact:true}).fill("1");
  for (const [label,n] of [["Goldberg","6"],["Star Radler","10"]]) {
    await guidePage.getByLabel("Add extra bottles").selectOption({label});
    await guidePage.getByLabel(label, {exact:true}).fill(n);
  }
  await guidePage.getByLabel("Goldberg", {exact:true}).press("Enter");
  assert.equal(sql(`select count(*) from private.depot_opening_returns where business_id='${provisionedInvite.businessId}'`), "0");
  await guidePage.getByText("2 complete returns · 2 extra crates · 16 extra bottles",{exact:true}).waitFor();
  await guidePage.getByRole("button",{name:"Save count"}).click();
  await guidePage.getByText("Return counts saved.",{exact:true}).waitFor();
  await oldEmpties.getByRole("button",{name:"Save count"}).click();
  await oldEmpties.getByRole("alert").filter({hasText:"Another tab saved a count."}).waitFor();
  await oldEmpties.close();
  await guidePage.reload();
  await guidePage.getByLabel("Brewery",{exact:true}).selectOption("NB");
  await guidePage.getByText("2 complete returns · 2 extra crates · 16 extra bottles",{exact:true}).waitFor();
  assert.equal(await guidePage.getByRole("link",{name:"Finish",exact:true}).count(),0);
  for (const brewery of ["IB","GN"]) {
    await guidePage.getByLabel("Brewery",{exact:true}).selectOption(brewery);
    if (brewery === "IB") {
      await guidePage.getByLabel("Complete crates",{exact:true}).fill("3");
      await guidePage.getByText("3 complete returns · 0 extra crates · 0 extra bottles",{exact:true}).waitFor();
      await guidePage.getByRole("button",{name:"Save count"}).click();
    } else {
      await guidePage.getByRole("button",{name:"I checked: none here"}).click();
    }
    await guidePage.getByText("Return counts saved.",{exact:true}).waitFor();
  }
  await guidePage.getByRole("link",{name:"Finish",exact:true}).click();
  await guidePage.waitForURL(APP + guideDepot + "/drinks");
  await nextSetup.getByRole("heading",{name:"Set selling prices",exact:true}).waitFor();
  await nextSetup.getByRole("link",{name:"Set prices",exact:true}).click();
  await guidePage.getByRole("heading",{level:1,name:"Set prices",exact:true}).waitFor();
  const goldPrice=guidePage.getByRole("group",{name:"Goldberg",exact:true});
  const threePrice=guidePage.getByRole("group",{name:"33",exact:true});
  await goldPrice.getByLabel("Cost per crate",{exact:true}).fill("11000");
  await goldPrice.getByLabel("Selling price per crate",{exact:true}).fill("12000");
  await goldPrice.getByLabel("Selling price per bottle",{exact:true}).fill("1100");
  await threePrice.getByLabel("Selling price per crate",{exact:true}).fill("10000");
  await goldPrice.getByLabel("Selling price per bottle",{exact:true}).press("Enter");
  const priceSearch=guidePage.getByRole("searchbox",{name:"Find a drink"});
  await priceSearch.fill("33");
  await guidePage.getByText("2 unsaved drinks",{exact:true}).waitFor();
  assert.equal(await goldPrice.count(),0);
  await guidePage.getByRole("button",{name:/^Saved/}).click();
  await guidePage.getByText("No drinks match this view.",{exact:true}).waitFor();
  await guidePage.getByRole("button",{name:/^All/}).click();
  await priceSearch.clear();
  assert.equal(await goldPrice.getByLabel("Selling price per bottle",{exact:true}).inputValue(),"1100");

  assert.equal(sql(`select count(*) from private.depot_opening_price_drafts where business_id='${provisionedInvite.businessId}'`),"0");
  await guidePage.getByRole("button",{name:"Save prices (2)",exact:true}).click();
  await guidePage.getByText("Prices saved for 2 drinks.",{exact:true}).waitFor();
  await guidePage.reload();
  await guidePage.getByText("2 of 6 drinks priced",{exact:true}).waitFor();
  await guidePage.getByRole("region",{name:"Saved prices"}).getByRole("heading",{name:"Goldberg",exact:true}).waitFor();
  const priceSecond = await browser.newContext({storageState:{cookies:cleanState.cookies,origins:[]}});
  const priceCheck = await priceSecond.newPage();
  await priceCheck.goto(APP + guideDepot + "/drinks");
  await priceCheck.getByText("6 of 6 selected drinks counted.",{exact:true}).waitFor();
  await priceCheck.getByText("3 of 3 brewery return counts saved.",{exact:true}).waitFor();
  await priceCheck.getByText("2 of 6 drinks priced.",{exact:true}).waitFor();
  assert.equal(await priceCheck.getByRole("link",{name:"Review saved setup",exact:true}).count(),0);
  const draftReviewPath = APP + guideDepot + "/opening?view=drafts";
  await priceCheck.getByRole("link",{name:/View saved progress/}).click();
  await priceCheck.waitForURL(draftReviewPath);
  await priceCheck.getByRole("heading",{name:"A drink’s pack needs checking",exact:true}).waitFor();
  assert.equal(await priceCheck.getByRole("link",{name:"Check drink counts",exact:true}).getAttribute("href"), guideDepot+"/drinks/count-list");
  await priceCheck.getByText("2 / 6",{exact:true}).waitFor();
  assert.equal(await priceCheck.getByText(/Goldberg/).count(),0, "Incomplete data must not render a misleading summary");
  assert.equal(await priceCheck.getByRole("button",{name:/activate|sign off/i}).count(),0);
  const wrongOwnerDraft = await ownerBContext.newPage();
  const deniedDraft = await wrongOwnerDraft.goto(draftReviewPath);
  assert.equal(deniedDraft?.status(),404);
  assert.equal(await wrongOwnerDraft.getByRole("heading",{name:"Review saved setup",exact:true}).count(),0);
  const deniedStock = await wrongOwnerDraft.goto(APP + guideDepot + "/stock");
  assert.equal(deniedStock.status(),404,"Another owner must not see saved opening stock.");
  await wrongOwnerDraft.close();

  await priceCheck.goto(APP + guideDepot + "/drinks/count-list");
  await priceCheck.getByText("6 of 6 drinks counted",{exact:true}).waitFor();
  await priceCheck.reload();
  await priceCheck.getByText("6 of 6 drinks counted",{exact:true}).waitFor();
  await priceCheck.goto(emptiesUrl);
  await priceCheck.getByRole("link",{name:"Finish",exact:true}).waitFor();
  await priceCheck.reload();
  await priceCheck.getByRole("link",{name:"Finish",exact:true}).waitFor();
  await priceSecond.close();
  await guidePage.getByRole("link",{name:"Back to setup",exact:true}).click();
  await guidePage.waitForURL(APP + guideDepot + "/drinks");
  await guidePage.getByText("3 of 3 brewery return counts saved.",{exact:true}).waitFor();

  assert.equal(sql(`select count(*) from public.empty_crate_stock where business_id='${provisionedInvite.businessId}'`), "0");
  console.log("PASS: shared crate counts save separately by brewery after the drink list, with stale tabs blocked.");

  assert.equal(sql(`select loose_bottles from private.depot_preprice_opening where business_id='${provisionedInvite.businessId}'`), "13");
  assert.equal(sql(`select count(*) from public.stock where business_id='${provisionedInvite.businessId}'`), "0");
  console.log("PASS: correction survives reload and stale tab cannot overwrite it; original count and stock unchanged.");

  // A confirmed crate becomes available after the owner already counted it.
  // Synthetic bottle size is disposable; no production mapping is published.
  sql("update private.crate_reference_types set pockets=12 where version=1 and code='nb-gulder'");
  sql("update private.crate_reference_drinks set setup_ready=true,bottle_size='60 cl' where version=1 and crate_code='nb-gulder'");
  await guidePage.goto(revisionPath);
  const matchCrate = guidePage.getByRole("region",{name:"Match saved counts to crates"});
  await matchCrate.getByText("Gulder · 60 cl",{exact:true}).waitFor();
  await matchCrate.getByText("2 full · 3 loose",{exact:true}).waitFor();
  await matchCrate.getByRole("button",{name:"Confirm crate matches",exact:true}).click();
  await guidePage.waitForURL(revisionPath + "?crates=confirmed");
  await guidePage.getByRole("status").filter({hasText:"Crate matches saved. Counts unchanged."}).waitFor();
  await guidePage.reload();
  await gulder.getByText("2 full crates · 3 loose bottles · Saved",{exact:true}).waitFor();
  assert.equal(await matchCrate.count(),0,"A confirmed match should not offer a second write");
  assert.equal(sql(`select count(*) from private.depot_opening_crate_confirmations where business_id='${provisionedInvite.businessId}'`),"1");
  assert.equal(sql(`select count(*) from public.stock where business_id='${provisionedInvite.businessId}'`),"0");
  await guidePage.getByRole("link",{name:"Setup checklist",exact:true}).click();
  await guidePage.waitForURL(APP + guideDepot + "/drinks");

  // Narrow the disposable fixture to the two already priced drinks; no operational setup is performed.
  sql(`update private.depot_opening_drink_selection s
    set catalogue_ids = array(select p.catalogue_id from private.depot_opening_price_drafts p
      where p.business_id=s.business_id order by p.catalogue_id), revision=gen_random_uuid()
    where s.business_id='${provisionedInvite.businessId}'`);
  await guidePage.reload();
  const countedStock = await guidePage.context().newPage();
  await countedStock.goto(APP + guideDepot + "/stock");
  await countedStock.getByRole("heading",{name:"Opening inventory",exact:true}).waitFor();
  await countedStock.getByText("Not posted to live stock or available for sale.",{exact:true}).waitFor();
  await countedStock.getByRole("list",{name:"Saved drink counts"}).getByText("Goldberg",{exact:true}).waitFor();
  assert.equal(await countedStock.getByRole("link",{name:"Record a sale",exact:true}).count(),0);
  // The shared layout legitimately has a Sign out form. Assert that the
  // opening inventory itself has no form, not that the whole page has none.
  const inventoryPanel = countedStock.getByRole("heading",{name:"Opening inventory",exact:true})
    .locator("xpath=ancestor::section[1]");
  assert.equal(await inventoryPanel.locator("form").count(),0,"Opening inventory must be read-only.");
  assert.equal(sql(`select count(*) from public.stock where business_id='${provisionedInvite.businessId}'`),"0");
  await countedStock.close();
  await guidePage.getByText("Balances later", {exact:true}).waitFor();
  assert.equal(await guidePage.getByRole("link", {name:"Review saved setup",exact:true}).count(),1);
  await nextSetup.getByRole("link",{name:"Review saved setup",exact:true}).click();
  await guidePage.waitForURL(draftReviewPath);
  await guidePage.getByRole("heading",{name:"Review saved setup",exact:true}).waitFor();
  await guidePage.getByText("Drinks counted",{exact:true}).waitFor();
  await guidePage.locator("summary").filter({hasText:"Drinks & prices"}).click();
  await guidePage.getByText("1 full crate + 6 loose bottles",{exact:true}).waitFor();
  await guidePage.locator("summary").filter({hasText:"Empty returns"}).click();
  await guidePage.getByText("Checked: no returns on hand.",{exact:true}).waitFor();
  assert.equal(await guidePage.getByRole("region",{name:"Review saved setup",exact:true}).locator("form").count(),0,"Draft review must be read-only.");
  const completeReview = guidePage.getByRole("region",{name:"Review saved setup",exact:true});
  assert.equal(await completeReview.getByRole("link",{name:"Return to setup",exact:true}).count(),0);
  await completeReview.getByRole("link",{name:"View opening inventory",exact:true}).click();
  await guidePage.waitForURL(APP + guideDepot + "/stock");
  await guidePage.getByRole("heading",{name:"Opening inventory",exact:true}).waitFor();
  await guidePage.getByText("Not posted to live stock or available for sale.",{exact:true}).waitFor();
  await guidePage.getByRole("link",{name:"Setup checklist",exact:true}).click();
  await guidePage.waitForURL(APP + guideDepot + "/drinks");
  assert.equal(sql(`select count(*) from public.products where business_id='${provisionedInvite.businessId}'`),"0");
  assert.equal(sql(`select count(*) from public.customer_opening_balances where business_id='${provisionedInvite.businessId}'`),"0");
  assert.equal(sql(`select count(*) from public.sales where business_id='${provisionedInvite.businessId}'`),"0");

  sql(`delete from private.depot_opening_price_drafts where business_id='${provisionedInvite.businessId}'`);
  sql(`delete from private.depot_opening_drink_selection where business_id='${provisionedInvite.businessId}'`);
  sql(`delete from private.depot_opening_returns where business_id='${provisionedInvite.businessId}'`);
  sql(`delete from private.depot_opening_crate_confirmations where business_id='${provisionedInvite.businessId}'`);
  sql(`delete from private.depot_opening_count_corrections where business_id='${provisionedInvite.businessId}'`);
  sql("update private.depot_bulk_drink_gate set enabled=false where singleton");
  await guidePage.goto(APP + guideDepot + "/drinks");
  await guidePage.getByRole("link", { name: "Count empties", exact: true }).click();
  await guidePage.getByText("0 full crates · 13 loose bottles", { exact: true }).waitFor();
  assert.equal(sql(`select count(*) from public.stock where business_id='${provisionedInvite.businessId}'`), "0");
  await guidePage.getByLabel("Empty crates", { exact: true }).fill("0");
  await guidePage.getByLabel("Empty Goldberg bottles", { exact: true }).fill("5");
  await guidePage.getByRole("button", { name: "Save empties" }).click();
  await guidePage.waitForURL(APP + guideDepot + "/drinks");
  await guidePage.getByRole("link", { name: "Set selling price", exact: true }).click();
  await guidePage.getByText("0 empty crates · 5 empty bottles", { exact: true }).waitFor();
  await guidePage.getByLabel("Selling price per full crate").fill("12000");
  await guidePage.getByRole("button", { name: "Save selling price" }).click();
  await guidePage.waitForURL(`**${guideDepot}/drinks?priced=*`);
  assert.equal(sql(`select sum(total_bottles) from public.stock where business_id='${provisionedInvite.businessId}'`), "13");
  assert.equal(sql(`select count(*) from public.products where business_id='${provisionedInvite.businessId}'`), "1");
  assert.equal(sql(`select count(*) from public.sales where business_id='${provisionedInvite.businessId}'`), "0");
  await guidePage.getByRole("link", { name: "Review saved choices", exact: true }).click();
  await guidePage.locator("details").first().evaluate((el) => { el.open = true; });
  await guidePage.getByText("Ice Black", { exact: true }).waitFor();
  console.log("PASS: clean depot saved exact Goldberg stock and empties before price; only one SKU finalized and no sales opened.");
  await guideContext.close();
  sql("update private.depot_preprice_gate set enabled=false where singleton");
  // The walk-in release is separately staged from base migrations. Reuse the
  // exact production table/FKs/policy for this disposable read-only rehearsal.
  if (sql("select to_regclass('public.walk_in_sale_customers') is not null") === "f") {
    const staged = readFileSync("docs/release-evidence/candidate-walk-in-customer-link.sql", "utf8");
    const start = staged.indexOf("create table public.walk_in_sale_customers");
    const end = staged.indexOf("create function private.attach_walk_in_sale_customer");
    assert.ok(start >= 0 && end > start, "Missing released walk-in association DDL");
    sql(staged.slice(start, end));
  }
  const walkInDDL = readFileSync("docs/release-evidence/candidate-walk-in-sale.sql", "utf8");
  const nullableStart = walkInDDL.indexOf("alter table public.sales alter column customer_id drop not null;");
  const nullableEnd = walkInDDL.indexOf("create table private.walk_in_sale_context");
  assert.ok(nullableStart >= 0 && nullableEnd > nullableStart, "Missing released paid walk-in shape");
  if (sql("select is_nullable from information_schema.columns where table_schema='public' and table_name='sales' and column_name='customer_id'") === "NO") {
    sql(walkInDDL.slice(nullableStart, nullableEnd));
  }
  sql("notify pgrst, 'reload schema'");
  const historyBuyer = randomUUID();
  const otherBuyer = randomUUID();
  const wantedSale = randomUUID();
  const excludedSale = randomUUID();
  const olderSales = Array.from({length: 10}, () => randomUUID());
  const otherSale = randomUUID();
  const historyRows = [
    [wantedSale, "2026-12-10", "2026-12-11 10:00:00+00", historyBuyer, "RECENT-LINKED"],
    ...olderSales.map((id, i) => [id, "2026-12-01", `2026-12-12 10:${String(i).padStart(2,"0")}:00+00`, historyBuyer, `BACKDATED-LINK-${i}`]),
    [otherSale, "2026-12-12", "2026-12-12 12:00:00+00", otherBuyer, "OTHER-CUSTOMER-LINK"],
  ];
  const historyOwner = sql(`select user_id from private.business_memberships where business_id='${businessA}'
    and status='active' and member_kind='owner' limit 1`);
  assert.match(historyOwner, /^[0-9a-f-]{36}$/);
  sql(`begin;
    select set_config('request.jwt.claim.sub','${historyOwner}',true);
    insert into public.customers(id,business_id,name,phone) values
      ('${historyBuyer}','${businessA}','E2E Linked History','08123001121'),
      ('${otherBuyer}','${businessA}','E2E Other History','08123001122');
    alter table public.sales disable trigger legacy_scope_business_write;
    alter table public.sales disable trigger capture_sale_business;
    insert into public.sales(id,business_id,customer_id,total_amount,paid_amount,business_date,
      receipt_status, receipt_number,receipt_customer_name,receipt_customer_name_source,receipt_business)
    values ${[...historyRows,[excludedSale,"2026-12-14",null,null,"UNLINKED-SALE"]].map(([id, day,,, label]) =>
      `('${id}','${businessA}',null,100,100,'${day}','valid','DF-${label}','Walk-in customer','captured','{"name":"Synthetic Depot"}')`).join(",")};
    set constraints all immediate;
    alter table public.sales enable trigger capture_sale_business;
    alter table public.sales enable trigger legacy_scope_business_write;
    insert into public.walk_in_sale_customers (business_id,sale_id,customer_id,linked_by,linked_at)
    select '${businessA}', sale_id, buyer_id, actor.user_id, linked_at
    from (values ${historyRows.map(([id,,linkedAt,buyer]) =>
      `('${id}'::uuid,'${buyer}'::uuid,'${linkedAt}'::timestamptz)`).join(",")}) as fixture(sale_id,buyer_id,linked_at)
    cross join (select user_id from private.business_memberships where business_id='${businessA}' and status='active'
      and member_kind='owner' limit 1) actor;
    commit;`);
  const historyPath = APP + `/businesses/${businessA}/customers/${historyBuyer}/pay`;
  const history = await page.goto(historyPath);
  assert.equal(history?.status(), 200);
  const linkedReceipt = page.locator(`a[href="/businesses/${businessA}/sales/${wantedSale}/receipt"]`);
  await linkedReceipt.waitFor({timeout: 10000});
  assert.equal(await linkedReceipt.count(), 1, "A linked sale must appear once");
  for (const id of [otherSale, excludedSale]) {
    assert.equal(await page.locator(`a[href="/businesses/${businessA}/sales/${id}/receipt"]`).count(),0);
  }
  assert.equal((await ownerBPage.goto(historyPath))?.status(), 404);
  console.log("PASS: recent linked customer sales follow business dates without showing another customer's sales.");
  await rehearseLegacyRetailPrice(browser, legacyEmail, password, legacyUser.data.user.id, legacyCustomerId, legacyCountCrateId);

  // Last: simulate the new balance capability only in the disposable loopback database.
  // Keep the ordinary account tests above exercising the older-schema fallback.
  const oldChangeSale = randomUUID(), newChangeSale = randomUUID();
  sql(`begin;
    select set_config('request.jwt.claim.sub','${historyOwner}',true);
    alter table public.sales disable trigger legacy_scope_business_write;
    alter table public.sales disable trigger capture_sale_business;
    insert into public.sales(id,business_id,customer_id,total_amount,paid_amount,business_date,
      receipt_status,receipt_number,receipt_customer_name,receipt_customer_name_source,receipt_business)
    values ('${oldChangeSale}','${businessA}','${historyBuyer}',1000,1000,'2026-12-17','valid','DF-HISTORY-CHANGE','Synthetic account','captured','{"name":"Synthetic Depot"}'),
      ('${newChangeSale}','${businessA}','${historyBuyer}',1000,1000,'2026-12-18','valid','DF-NEW-CHANGE','Synthetic account','captured','{"name":"Synthetic Depot"}');
    set constraints all immediate;
    alter table public.sales enable trigger capture_sale_business;
    alter table public.sales enable trigger legacy_scope_business_write;
    create table private.unpaid_sale_change_receipts (
      sale_id uuid primary key, business_id uuid not null, customer_id uuid not null,
      request_id uuid not null, received_cash int not null, received_transfer int not null, amount int not null,
      unique (business_id,request_id)
    );
    insert into private.unpaid_sale_change_receipts values
      ('${oldChangeSale}','${businessA}','${historyBuyer}','${randomUUID()}',1400,0,400);
    update private.business_customer_payment_gate set enabled=true where singleton;
    update private.legacy_write_scope_gate set enabled=true where singleton;
    commit;`);
  execFileSync("psql",[DB,"-X","-v","ON_ERROR_STOP=1","-f","validation/customer_money_position/checkout_change_lifecycle.sql"],{
    timeout:15000,stdio:"pipe",
  });
  sql(`insert into private.unpaid_sale_change_receipts values
    ('${newChangeSale}','${businessA}','${historyBuyer}','${randomUUID()}',1300,0,300);
    notify pgrst,'reload schema';`);
  // A real verified debt can remain collectible while historical change is
  // unresolved. Seed only this disposable ledger and keep the payment cap.
  sql(`begin;
    alter table public.money_owed disable trigger legacy_scope_business_write;
    insert into public.money_owed(customer_id,business_id,amount) values('${historyBuyer}','${businessA}',825);
    alter table public.money_owed enable trigger legacy_scope_business_write;
    commit;`);
  const changeEventsBefore=sql(`select count(*) from private.customer_change_events where customer_id='${historyBuyer}'`);
  const gross=page.getByRole("button",{name:/^They owe us/});
  for (let attempt=0;attempt<8;attempt++) {
    await page.goto(historyPath+"?open=payment");
    if (await gross.getByText("Outstanding debt only. Net balance unavailable until change is reviewed",{exact:true}).isVisible()) break;
    await delay(300);
  }
  await gross.getByText("₦825",{exact:true}).waitFor();
  await gross.getByText("Outstanding debt only. Net balance unavailable until change is reviewed",{exact:true}).waitFor();
  assert.equal(await page.getByLabel("Amount received (₦)",{exact:true}).getAttribute("max"),"825");
  await gross.click();
  await page.getByText("Confirm earlier change before this account can show a net balance.").waitFor();

  // Simulate an RPC failure without changing either ledger or the separate
  // authenticated debt read. Restore the exact function immediately.
  const positionDefinition=sql("select pg_get_functiondef('public.read_business_customer_money_position(uuid,uuid)'::regprocedure)");
  try {
    sql(`create or replace function public.read_business_customer_money_position(p_business_id uuid,p_customer_id uuid)
      returns jsonb language plpgsql security definer set search_path='' as $fixture$
      begin raise exception 'Synthetic position read failure' using errcode='22023'; end $fixture$;`);
    await page.goto(historyPath+"?open=payment");
    await gross.getByText("₦825",{exact:true}).waitFor();
    await gross.getByText("Outstanding debt only. Net balance unavailable",{exact:true}).waitFor();
    assert.equal(await page.getByLabel("Amount received (₦)",{exact:true}).getAttribute("max"),"825");
    await gross.click();
    await page.getByText("The two-way balance couldn’t load. Refresh to try again.").waitFor();
  } finally { sql(positionDefinition); }
  assert.equal(sql(`select amount from public.money_owed where business_id='${businessA}' and customer_id='${historyBuyer}'`),"825");
  assert.equal(sql(`select count(*) from private.customer_change_events where customer_id='${historyBuyer}'`),changeEventsBefore);
  sql(`begin;
    alter table public.money_owed disable trigger legacy_scope_business_write;
    delete from public.money_owed where business_id='${businessA}' and customer_id='${historyBuyer}';
    alter table public.money_owed enable trigger legacy_scope_business_write;
    commit;`);
  console.log("PASS: signed account shows verified gross debt and unchanged payment limit with unresolved change or failed net RPC.");
  const needsReview = page.getByRole("button",{name:/^Money balance unavailable/});
  for (let attempt=0;attempt<8;attempt++) {
    await page.goto(historyPath);
    if (await needsReview.isVisible()) break;
    await delay(300);
  }
  await needsReview.waitFor();
  await needsReview.click();
  await page.getByText("Confirm earlier change before this account can show a net balance.").waitFor();
  const earlier = page.getByRole("listitem").filter({hasText:"DF-HISTORY-CHANGE"}).filter({has:page.getByRole("button",{name:"Mark change paid",exact:true})});
  await earlier.getByLabel("We already gave the full change back. This only records it.").check();
  await earlier.getByRole("button",{name:"Mark change paid",exact:true}).click();
  const payable=page.getByRole("button",{name:/^We owe them/});
  await payable.getByText("₦300",{exact:true}).waitFor();
  assert.equal(await payable.getAttribute("data-balance-tone"),"payable");
  await page.reload();
  await payable.click();
  const current = page.getByRole("listitem").filter({hasText:"DF-NEW-CHANGE"}).filter({has:page.getByRole("button",{name:"Mark change paid",exact:true})});
  await current.getByLabel("We already gave the full change back. This only records it.").check();
  await current.getByRole("button",{name:"Mark change paid",exact:true}).click();
  await page.getByText("Nothing owed",{exact:true}).waitFor();
  assert.equal((await ownerBPage.goto(historyPath))?.status(),404);
  assert.equal(sql(`select count(*) from private.customer_change_events where customer_id='${historyBuyer}' and kind='paid'`),"2");
  assert.equal(sql(`select count(*) from public.money_owed where customer_id='${historyBuyer}'`),"0");
  assert.equal(sql(`select sum(amount) from private.unpaid_sale_change_receipts where customer_id='${historyBuyer}'`),"700");
  console.log("PASS: signed customer account withholds unreconciled history, shows change owed in red, and clears after recording payment.");

  await openingContext.close();
  await ownerBContext.close();
} finally {
  if (browser) await browser.close();
  if (app && app.exitCode === null) app.kill("SIGTERM");
  // Disposable stack is destroyed by the workflow even if this script fails.
}
