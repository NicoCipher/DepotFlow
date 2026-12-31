import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const candidateFiles = [
  "docs/release-evidence/candidate-checkout-older-empty-balances.sql",
  "docs/release-evidence/candidate-lock-checkout-older-empty-credits.sql",
  "docs/release-evidence/candidate-checkout-extra-empty-receipt-lines.sql",
  "docs/release-evidence/candidate-checkout-older-empty-credit-intents.sql",
  "docs/release-evidence/candidate-apply-checkout-older-empty-credits.sql",
  "docs/release-evidence/candidate-attach-checkout-older-empty-credit-receipt.sql",
  "docs/release-evidence/candidate-checkout-extra-empty-request-inputs.sql",
  "docs/release-evidence/candidate-attach-checkout-held-empty-receipt.sql",
  "docs/release-evidence/candidate-checkout-extra-empties-rpc.sql",
];

export async function checkExtraEmptiesPhone({
  env, sql, app, second, secondOwner, foreignOwner, phone, form, pickPrice,
}) {
  if (
    env.GITHUB_ACTIONS !== "true" ||
    env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY !== "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" ||
    env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE !== "I_VERIFY_SYNTHETIC_WRITES_ONLY" ||
    env.DB_URL !== "postgresql://postgres:postgres@127.0.0.1:54322/postgres" ||
    app !== "http://127.0.0.1:3000" ||
    second !== "a7300000-0000-4000-9000-000000000002"
  ) {
    throw new Error("Extra-empties phone proof requires exact disposable fixtures.");
  }

  assert.equal(
    sql("select to_regprocedure('private.deposit_reserved_empty_units(uuid,uuid,text,text)') is not null"),
    "t",
    "private.deposit_reserved_empty_units must be installed before extra-empties checkout",
  );

  const sqlParts = candidateFiles.map(file => {
    const raw = readFileSync(new URL("../../" + file, import.meta.url), "utf8");
    return raw.replace(/^begin;$/m, "").replace(/^commit;\s*$/m, "");
  });
  sql("begin;\n" + sqlParts.join("\n") + "\nnotify pgrst, 'reload schema';\ncommit;");

  // Verify paused-by-default before enrolling the disposable depot.
  let precheck;
  for (let i = 0; i < 12; i++) {
    precheck = await secondOwner.rpc("can_use_checkout_extra_empties", { p_business_id: second });
    if (!precheck.error) break;
    await delay(250);
  }
  assert.ifError(precheck?.error);
  assert.equal(precheck?.data, false, "Extra-empties checkout must start disabled before enrollment");

  const castleCrate = "a7300000-0000-4000-9000-00000000e131";
  const nbCrate = "a7300000-0000-4000-9000-00000000e132";
  const goldbergDrink = "a7300000-0000-4000-9000-00000000e142";
  const castleDrink = "a7300000-0000-4000-9000-00000000e143";
  const buyer = "a7300000-0000-4000-9000-00000000e121";

  sql(`begin;
    alter table public.crate_types disable trigger legacy_scope_business_write;
    alter table public.products disable trigger legacy_scope_business_write;
    alter table public.customers disable trigger legacy_scope_business_write;
    alter table public.crate_obligations disable trigger legacy_scope_business_write;
    alter table public.stock disable trigger legacy_scope_business_write;
    insert into public.crate_types(id, business_id, name, empty_family, pocket_count, is_legacy) values
      ('${castleCrate}', '${second}', 'Castle IB 12', 'International Breweries', 12, false),
      ('${nbCrate}', '${second}', 'Walnik NB 12', 'Nigerian Breweries', 12, false);
    insert into public.products(id, business_id, name, bottles_per_crate, full_crate_price, bottle_price, bottles_returnable, bottle_type, crate_type_id, empty_family) values
      ('${goldbergDrink}', '${second}', 'Goldberg', 12, 9000, 1000, true, 'Goldberg 60cl', '${nbCrate}', 'Nigerian Breweries'),
      ('${castleDrink}', '${second}', 'Castle Lite', 12, 12000, 1000, true, 'Castle Lite bottle', '${castleCrate}', 'International Breweries');
    insert into public.customers(id, business_id, name, phone, empties_deposit_required) values
      ('${buyer}', '${second}', 'Castle Lite Buyer', '+2348000000130', false);
    insert into public.crate_obligations(customer_id, business_id, crate_type_id, crate_type, quantity) values
      ('${buyer}', '${second}', '${nbCrate}', 'Walnik NB 12', 1);
    insert into public.stock(product_id, total_bottles, business_id) values
      ('${castleDrink}', 12, '${second}'),
      ('${goldbergDrink}', 0, '${second}');
    update private.checkout_extra_empty_pilot set enabled = true, business_id = '${second}' where singleton;
    alter table public.crate_types enable trigger legacy_scope_business_write;
    alter table public.products enable trigger legacy_scope_business_write;
    alter table public.customers enable trigger legacy_scope_business_write;
    alter table public.crate_obligations enable trigger legacy_scope_business_write;
    alter table public.stock enable trigger legacy_scope_business_write;
    notify pgrst, 'reload schema';
    commit;`);

  try {
    const enabled = await secondOwner.rpc("can_use_checkout_extra_empties", { p_business_id: second });
    assert.ifError(enabled.error);
    assert.equal(enabled.data, true);

    const foreignCap = await foreignOwner.rpc("can_use_checkout_extra_empties", { p_business_id: second });
    assert.ifError(foreignCap.error);
    assert.equal(foreignCap.data, false);

    const foreignPreview = await foreignOwner.rpc("preview_checkout_older_empty_balances", {
      p_business_id: second, p_customer_id: buyer, p_crate_ids: [nbCrate], p_bottle_types: ["Goldberg 60cl"],
    });
    assert.equal(foreignPreview.error?.code, "42501");

    const beforeSales = Number(sql(`select count(*) from public.sales where business_id='${second}'`));
    const beforeGoldbergStock = Number(sql(`select coalesce((select quantity from public.empty_bottle_stock where business_id='${second}' and bottle_type='Goldberg 60cl'),0)`));
    const beforeNbCrateStock = Number(sql(`select coalesce((select quantity from public.empty_crate_stock where business_id='${second}' and crate_type_id='${nbCrate}'),0)`));
    const route = `/businesses/${second}/sales`;

    await phone.goto(app + route);
    await form.getByRole("button", { name: /^Castle Lite Buyer\b/ }).click();
    await pickPrice(form, "Retail");
    await form.getByRole("list", { name: "Available drinks to choose" })
      .getByRole("button", { name: /^Castle Lite\b/ }).click();
    await form.locator("#sale-bottles").fill("2");
    await form.getByRole("button", { name: "Add to sale", exact: true }).click();
    await form.getByRole("button", { name: "Next: Empty returns", exact: true }).click();
    await form.getByRole("button", { name: /Something different/ }).click();
    // "Something different" prefills expected returns; clear Castle Lite bottles so only the 2 Goldberg bottles and 1 NB crate come back.
    await form.getByRole("textbox", { name: "Empty bottles · Castle Lite bottle", exact: true }).fill("0");
    await form.getByText("Add a different type", { exact: true }).click();
    await form.getByLabel("Different empty crate type", { exact: true }).selectOption(nbCrate);
    await form.getByLabel("Different empty bottle type", { exact: true }).selectOption("Goldberg 60cl");
    await form.getByRole("textbox", { name: "Walnik NB 12 empty crates", exact: true }).fill("1");
    await form.getByRole("textbox", { name: "Empty bottles · Goldberg 60cl", exact: true }).fill("2");

    // Apply the extra NB crate directly to eligible earlier NB crate debt.
    await form.getByRole("button", { name: "Apply 1 to earlier debt", exact: true }).click();
    // Hold the incompatible Goldberg bottles against today's Castle Lite bottle obligation.
    await form.getByRole("button", { name: "Kept aside · Customer still owes the correct type", exact: true }).click();
    await form.getByRole("button", { name: "Record what happened", exact: true }).click();
    await form.getByRole("button", { name: "Next: Enter payment", exact: true }).click();

    await form.getByRole("button", { name: "Multiple methods", exact: true }).click();
    const methods = form.getByRole("group", { name: "Select methods received" });
    for (const [method, amount] of [["Cash", 700], ["Transfer", 1300]]) {
      const option = methods.getByRole("button", { name: method, exact: true });
      if ((await option.getAttribute("aria-pressed")) !== "true") await option.click();
      await form.getByLabel(method + " received (₦)", { exact: true }).fill(String(amount));
    }

    await form.getByRole("button", { name: /^Review · Collect ₦2,000$/ }).click();
    const extraReview = form.getByRole("region", { name: "Extra empties on this sale", exact: true });
    await extraReview.getByText("1 Walnik NB 12 empty crate → applied to earlier debt", { exact: true }).waitFor();
    await form.getByText(/Castle Lite · 2 Goldberg 60cl empty bottles: held for customer/).waitFor();
    await form.getByRole("button", { name: "Continue to save", exact: true }).click();

    // Intercept & drop the save response AFTER the server commits HTTP 200.
    let dropped = false;
    let saveResponseBody = "";
    const atSale = url => url.pathname === route;
    await phone.route(atSale, async intercepted => {
      const req = intercepted.request();
      if (dropped || req.method() !== "POST" || !req.headers()["next-action"]) return intercepted.continue();
      dropped = true;
      const resp = await intercepted.fetch();
      assert.equal(resp.status(), 200);
      saveResponseBody = await resp.text();
      await intercepted.abort();
    });
    const failed = phone.waitForEvent("requestfailed", {
      predicate: req => new URL(req.url()).pathname === route && req.method() === "POST" && Boolean(req.headers()["next-action"]),
    });
    await form.getByRole("button", { name: "Confirm & save sale", exact: true }).click();
    await failed;
    await phone.unroute(atSale);

    // Recover strictly via Check Sale and open the saved receipt.
    await form.getByRole("region", { name: "Check interrupted sale", exact: true })
      .getByRole("button", { name: "Check Sale", exact: true }).click();
    try {
      await form.getByRole("heading", { name: "Sale already recorded", exact: true }).waitFor({ timeout: 10000 });
    } catch (cause) {
      const ui = await phone.evaluate(() => {
        const region = document.querySelector('[aria-label="Original depot checkout"]');
        return { text: region?.textContent?.slice(0, 1200) };
      });
      const dbState = sql(`select json_build_object(
        'sales', (select count(*) from public.sales where business_id='${second}' and customer_id='${buyer}'),
        'inputs', (select coalesce(json_agg(json_build_object('requestId', request_id, 'terms', terms)), '[]'::json) from private.checkout_extra_empty_request_inputs where business_id='${second}'),
        'lines', (select coalesce(json_agg(row_to_json(r)), '[]'::json) from private.checkout_extra_empty_receipt_lines r where r.business_id='${second}'),
        'crateOwed', (select quantity from public.crate_obligations where business_id='${second}' and customer_id='${buyer}' and crate_type_id='${nbCrate}')
      )`);
      const gates = sql(`select json_build_object(
        'legacy', (select enabled from private.legacy_write_scope_gate limit 1),
        'salesGate', (select enabled from private.business_sales_gate where singleton),
        'payGate', (select enabled from private.business_customer_payment_gate where singleton),
        'fullPilot', (select row_to_json(p) from private.full_checkout_pilot p where singleton),
        'extraPilot', (select row_to_json(p) from private.checkout_extra_empty_pilot p where singleton),
        'additional', (select coalesce(json_agg(row_to_json(a)), '[]'::json) from private.additional_depot_checkout a),
        'buyer', (select row_to_json(c) from public.customers c where id='${buyer}')
      )`);
      const probeLine = {
        productId: castleDrink,
        quantity: { crates: 0, fraction: 0, bottles: 2 },
        cratesTaken: 0,
        returnedCrates: 0,
        returnedBottles: 0,
        expected: {
          full: 12000,
          half: null,
          quarter: null,
          bottle: 1000,
          size: 12,
          crate: castleCrate,
          returnable: true,
          bottleType: "Castle Lite bottle",
          stock: 12,
        },
      };
      const probe = await secondOwner.rpc("save_business_sale_with_extra_empties", {
        p_business_id: second,
        p_customer_id: buyer,
        p_request_id: "a7300000-0000-4000-9000-00000000e199",
        p_business_date: "2026-12-31",
        p_paid: 2000,
        p_payment_method: "mixed",
        p_lines: [probeLine],
        p_reviewed: {
          currentReturns: { crates: [], bottles: [] },
          held: [{ kind: "bottle", type: "Goldberg 60cl", disposition: "hold", quantity: 2 }],
          credits: [{ kind: "crate", type: nbCrate, quantity: 1, expectedOutstanding: 1 }],
        },
        p_tenders: [{ method: "cash", amount: 700 }, { method: "transfer", amount: 1300 }],
      });
      console.error("SAVE_RECOVERY_DIAG:", JSON.stringify({ saveResponseBody: saveResponseBody.slice(0, 2000), ui, dbState, gates, probe }, null, 2));
      throw cause;
    }
    await form.getByRole("link", { name: "View original receipt", exact: true }).click();

    const receiptRegion = phone.getByRole("region", { name: "Extra empties returned", exact: true });
    await receiptRegion.waitFor();
    await receiptRegion.getByText("2 Goldberg 60cl empty bottles → held separately (not added to stock)", { exact: true }).waitFor();
    await receiptRegion.getByText("1 Walnik NB 12 empty crate → applied to earlier debt (was 1 owed, 0 left before today’s sale)", { exact: true }).waitFor();

    // Verify PostgreSQL state agrees with the receipt.
    const recorded = JSON.parse(sql(`select json_build_object(
      'salesCount', (select count(*) from public.sales where business_id='${second}'),
      'saleId', (select id from public.sales where business_id='${second}' and customer_id='${buyer}'),
      'total', (select total_amount from public.sales where business_id='${second}' and customer_id='${buyer}'),
      'paid', (select paid_amount from public.sales where business_id='${second}' and customer_id='${buyer}'),
      'method', (select payment_method from public.sales where business_id='${second}' and customer_id='${buyer}'),
      'castleStock', (select total_bottles from public.stock where business_id='${second}' and product_id='${castleDrink}'),
      'goldbergEmptyStock', coalesce((select quantity from public.empty_bottle_stock where business_id='${second}' and bottle_type='Goldberg 60cl'), 0),
      'nbEmptyCrateStock', coalesce((select quantity from public.empty_crate_stock where business_id='${second}' and crate_type_id='${nbCrate}'), 0),
      'castleOwed', (select quantity from public.bottle_obligations where business_id='${second}' and customer_id='${buyer}' and bottle_type='Castle Lite bottle'),
      'goldbergOwed', coalesce((select quantity from public.bottle_obligations where business_id='${second}' and customer_id='${buyer}' and bottle_type='Goldberg 60cl'), 0),
      'nbCrateOwed', (select quantity from public.crate_obligations where business_id='${second}' and customer_id='${buyer}' and crate_type_id='${nbCrate}'),
      'receiptLines', (select count(*) from private.checkout_extra_empty_receipt_lines r join public.sales s on s.id=r.sale_id where s.business_id='${second}' and s.customer_id='${buyer}')
    )`));
    assert.deepEqual(recorded, {
      salesCount: beforeSales + 1,
      saleId: recorded.saleId,
      total: 2000,
      paid: 2000,
      method: "mixed",
      castleStock: 10,
      goldbergEmptyStock: beforeGoldbergStock,
      nbEmptyCrateStock: beforeNbCrateStock,
      castleOwed: 2,
      goldbergOwed: 0,
      nbCrateOwed: 0,
      receiptLines: 2,
    });

    // Foreign owner cannot read the saved extra-empties receipt.
    const foreignReceipt = await foreignOwner.rpc("owner_read_checkout_extra_empties_receipt", {
      p_business_id: second, p_sale_id: recorded.saleId,
    });
    assert.equal(foreignReceipt.error?.code, "42501");

    // Receipt stays visible even after pausing the extra-empties checkout gate.
    sql("update private.checkout_extra_empty_pilot set enabled = false where singleton");
    await phone.reload();
    const pausedReceipt = phone.getByRole("region", { name: "Extra empties returned", exact: true });
    await pausedReceipt.waitFor();
    await pausedReceipt.getByText("1 Walnik NB 12 empty crate → applied to earlier debt (was 1 owed, 0 left before today’s sale)", { exact: true }).waitFor();

    console.log("PASS: signed phone Castle Lite checkout held 2 Goldberg bottles, applied 1 NB crate to earlier debt, survived a lost save response, and rendered both lines on the receipt even after pausing the gate.");
  } finally {
    sql("update private.checkout_extra_empty_pilot set enabled = false, business_id = null where singleton");
  }
}
