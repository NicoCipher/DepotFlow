import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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
  const canDrink = "a7300000-0000-4000-9000-00000000e144";
  const canBuyer = "a7300000-0000-4000-9000-00000000e122";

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
      ('${castleDrink}', '${second}', 'Castle Lite', 12, 12000, 1000, true, 'Castle Lite bottle', '${castleCrate}', 'International Breweries'),
      ('${canDrink}', '${second}', 'Nonreturnable Test Can', 12, 12000, 1000, false, null, '${castleCrate}', 'International Breweries');
    insert into public.customers(id, business_id, name, phone, empties_deposit_required) values
      ('${buyer}', '${second}', 'Castle Lite Buyer', '+2348000000130', false),
      ('${canBuyer}', '${second}', 'Can Buyer With Earlier Debt', '+2348000000131', false);
    insert into public.crate_obligations(customer_id, business_id, crate_type_id, crate_type, quantity) values
      ('${buyer}', '${second}', '${nbCrate}', 'Walnik NB 12', 1),
      ('${canBuyer}', '${second}', '${nbCrate}', 'Walnik NB 12', 1);
    insert into public.stock(product_id, total_bottles, business_id) values
      ('${castleDrink}', 12, '${second}'),
      ('${goldbergDrink}', 0, '${second}'),
      ('${canDrink}', 12, '${second}');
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
    await form.getByText("Kept aside stays out of empty stock. Accepted instead adds the returned type to empty stock when you save.", {exact:true}).waitFor();
    await form.getByRole("button", { name: "Kept aside · Customer still owes the correct type", exact: true }).click();
    await form.getByRole("button", { name: "Record what happened", exact: true }).click();
    await form.getByText(/kept separately · not added to stock; correct type still owed/).waitFor();
    await form.getByRole("button", { name: "Next: Enter payment", exact: true }).click();

    await form.getByRole("button", { name: "Multiple methods", exact: true }).click();
    const methods = form.getByRole("group", { name: "Select methods received" });
    for (const [method, amount] of [["Cash", 700], ["Transfer", 1300]]) {
      const option = methods.getByRole("button", { name: method, exact: true });
      if ((await option.getAttribute("aria-pressed")) !== "true") await option.click();
      await form.getByLabel(method + " received (₦)", { exact: true }).fill(String(amount));
    }

    const reviewButton = form.getByRole("button", { name: /^Review · Collect ₦2,000$/ });
    await reviewButton.waitFor();
    // Reopen two incompatible drafts in the disposable browser. These model
    // a resumed/older draft after independent outgoing and incoming choices;
    // not a second writer or a real sale. Neither path may discard a choice.
    const readStored = () => phone.evaluate(depot => {
      const key = Object.keys(localStorage).find(value => value.startsWith("depotflow:depot-sale-drafts:v1:") && value.endsWith(":" + depot));
      if (!key) throw new Error("Expected a stored synthetic checkout draft");
      return { key, raw: localStorage.getItem(key) };
    }, second);
    const restoreStored = async (snapshot, patch) => {
      await phone.evaluate(({ snapshot, patch }) => {
        const state = JSON.parse(snapshot.raw);
        if (patch) Object.assign(state.active.draft, patch);
        localStorage.setItem(snapshot.key, JSON.stringify(state));
      }, { snapshot, patch });
      await phone.reload();
    };
    const originalPayment = await readStored();
    const originalState = JSON.parse(originalPayment.raw);
    assert.equal(originalState.active.draft.step, "payment");
    const incoming = originalState.active.draft.extraEmpties;
    assert.equal(incoming.length, 1);
    const incompatibleChoices = [
      { issuedCrate: { crateTypeId: castleCrate, pocketCount: 12, family: "International Breweries", observedStock: 2,
        cashReceived: "900", transferReceived: "1300", changeStillOwed: true, emptiesKey: '["owe-empties-this-sale-v1","synthetic"]' } },
      { bareCrates: [{ crateTypeId: castleCrate, pocketCount: 12, family: "International Breweries", observedAvailable: 2, quantity: 1 }] },
    ];
    for (const patch of incompatibleChoices) {
      await restoreStored(originalPayment, patch);
      const checkChoices = form.getByRole("button", { name: "Check crate and return choices", exact: true });
      await checkChoices.waitFor();
      await checkChoices.click();
      await checkChoices.waitFor();
      const blocked = JSON.parse((await readStored()).raw);
      assert.equal(blocked.active.draft.step, "payment");
      assert.deepEqual(blocked.active.draft.extraEmpties, incoming);
      for (const [key, value] of Object.entries(patch)) assert.deepEqual(blocked.active.draft[key], value);
      assert.equal(Number(sql(`select count(*) from public.sales where business_id='${second}'`)), beforeSales);
    }
    await restoreStored(originalPayment, null);
    await reviewButton.click();
    const extraReview = form.getByRole("region", { name: "Extra empties on this sale", exact: true });
    await extraReview.getByText("1 Walnik NB 12 empty crate → applied to earlier debt", { exact: true }).waitFor();
    await form.getByText(/Castle Lite · 2 Goldberg 60cl empty bottles: held for customer; not added to empty stock; correct type is still owed/).waitFor();
    const originalReview = await readStored();
    assert.equal(JSON.parse(originalReview.raw).active.draft.step, "review");
    for (const patch of incompatibleChoices) {
      await restoreStored(originalReview, patch);
      const conflict = form.locator("#sale-extra-empties-combination-issue");
      await conflict.waitFor();
      await conflict.getByRole("button", { name: "Edit outgoing crate", exact: true }).waitFor();
      assert.equal(await form.getByRole("button", { name: "Continue to save", exact: true }).isDisabled(), true);
      const blocked = JSON.parse((await readStored()).raw);
      assert.deepEqual(blocked.active.draft.extraEmpties, incoming);
      for (const [key, value] of Object.entries(patch)) assert.deepEqual(blocked.active.draft[key], value);
      assert.equal(Number(sql(`select count(*) from public.sales where business_id='${second}'`)), beforeSales);
    }
    await restoreStored(originalReview, null);
    await form.getByRole("button", { name: "Continue to save", exact: true }).click();
    console.log("PASS: conflicting outgoing and incoming choices remain intact and cannot advance or save from a restored phone draft.");

    // Intercept & drop the save response AFTER the server commits HTTP 200.
    let dropped = false;
    const atSale = url => url.pathname === route;
    await phone.route(atSale, async intercepted => {
      const req = intercepted.request();
      if (dropped || req.method() !== "POST" || !req.headers()["next-action"]) return intercepted.continue();
      dropped = true;
      assert.equal((await intercepted.fetch()).status(), 200);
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
    await form.getByRole("heading", { name: "Sale already recorded", exact: true }).waitFor();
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
      nbEmptyCrateStock: beforeNbCrateStock + 1,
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

    console.log("PASS: signed phone Castle Lite checkout held 2 Goldberg bottles separately, applied 1 NB crate to earlier debt and added it to depot empty stock once, survived a lost save response, and rendered both lines on the receipt even after pausing the gate.");

    // Restore only the existing disposable capability after proving the first paused receipt.
    // A named customer with cans takes the normal Payment shortcut, and enters Empties only on request.
    sql("update private.checkout_extra_empty_pilot set enabled = true where singleton");
    let extraPreviewPosts=0;
    const watchExtraPreview=request=>{
      if (request.method()==="POST" && new URL(request.url()).pathname===route &&
          request.postData()?.includes(canBuyer) && request.postData()?.includes(nbCrate)) extraPreviewPosts++;
    };
    phone.on("request",watchExtraPreview);
    await phone.goto(app+route);
    await form.getByRole("button",{name:/^Can Buyer With Earlier Debt/}).click();
    await pickPrice(form,"Retail");
    await form.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:/^Nonreturnable Test Can/}).click();
    await form.locator("#sale-bottles").fill("2");
    await form.getByRole("button",{name:"Add to sale",exact:true}).click();
    await form.getByRole("button",{name:"Next: Payment",exact:true}).click();
    const earlierButton=form.getByRole("button",{name:"Customer returned earlier empties",exact:true});
    await earlierButton.waitFor();
    await form.getByRole("group",{name:"How the customer paid"}).waitFor();
    assert.equal(extraPreviewPosts,0,"Can-only Payment must not look up earlier empty debt before selection");
    assert.equal(Number(sql(`select count(*) from public.sales where business_id='${second}'`)),beforeSales+1);
    const evidence=join(env.RUNNER_TEMP,"depotflow-pricing-clarity-proof");
    mkdirSync(evidence,{recursive:true});
    await earlierButton.scrollIntoViewIfNeeded();
    assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await phone.screenshot({path:join(evidence,"can-only-payment.png")});

    const addEarlierCrate=async()=>{
      await earlierButton.click();
      await form.getByRole("button",{name:/Something different/}).click();
      await form.getByText("Add a different type",{exact:true}).click();
      await form.getByLabel("Different empty crate type",{exact:true}).selectOption(nbCrate);
      await form.getByRole("textbox",{name:"Walnik NB 12 empty crates",exact:true}).fill("1");
      await form.getByRole("button",{name:"Apply 1 to earlier debt",exact:true}).click();
      await form.getByRole("button",{name:"Next: Enter payment",exact:true}).click();
      await form.getByRole("button",{name:"Edit earlier empty returns",exact:true}).waitFor();
    };
    await addEarlierCrate();
    assert.ok(extraPreviewPosts>0,"Explicit earlier-return selection must perform its existing balance lookup");
    await form.getByRole("button",{name:"Change",exact:true}).click();
    await form.getByRole("button",{name:/^Castle Lite Buyer/}).click();
    await form.getByRole("button",{name:"Yes, change customer",exact:true}).click();
    await form.getByRole("button",{name:"Next: Payment",exact:true}).waitFor();
    const changed=JSON.parse((await readStored()).raw).active.draft;
    assert.equal(changed.customerId,buyer);
    assert.equal(changed.extraEmpties,undefined);
    assert.deepEqual(changed.emptiesV2.returnedCrates,{});
    assert.deepEqual(changed.emptiesV2.returnedBottles,{});
    assert.equal(changed.lines.length,1);
    await form.getByRole("button",{name:"Change",exact:true}).click();
    await form.getByRole("button",{name:/^Can Buyer With Earlier Debt/}).click();
    await form.getByRole("button",{name:"Yes, change customer",exact:true}).click();
    await form.getByRole("button",{name:"Next: Payment",exact:true}).click();
    await earlierButton.waitFor();
    await addEarlierCrate();
    phone.off("request",watchExtraPreview);

    await form.getByRole("group",{name:"How the customer paid"}).getByRole("button",{name:"Cash",exact:true}).click();
    await form.getByRole("button",{name:"Full",exact:true}).click();
    const canReview=form.getByRole("button",{name:/^Review · Collect ₦2,000$/});
    await canReview.click();
    await form.getByRole("region",{name:"Extra empties on this sale",exact:true})
      .getByText("1 Walnik NB 12 empty crate → applied to earlier debt",{exact:true}).waitFor();
    await form.getByText("This shows empties for today's drinks. Returns from past sales are shown separately. Nothing changes until you save.",{exact:true}).waitFor();
    assert.equal(await form.getByText(/Any older empty returns owed remain on the customer account/).count(),0);
    const originalReviewViewport=phone.viewportSize();
    assert.ok(originalReviewViewport);
    for (const width of [320,393,768]) {
      await phone.setViewportSize({width,height:originalReviewViewport.height});
      await phone.evaluate(()=>{window.scrollTo(0,0);return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
      const metrics=await phone.evaluate(()=>{
        const draft=document.querySelector("[data-sale-draft]");
        if(!draft||!draft.parentElement) throw new Error("Review fieldset missing");
        const bounds=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width};};
        return {viewport:document.documentElement.clientWidth,innerWidth:window.innerWidth,scroll:document.documentElement.scrollWidth,
          bodyScroll:document.body.scrollWidth,visual:window.visualViewport?{width:window.visualViewport.width,height:window.visualViewport.height,offsetLeft:window.visualViewport.offsetLeft,scale:window.visualViewport.scale}:null,
          fieldset:bounds(draft),parent:bounds(draft.parentElement),
          minWidth:getComputedStyle(draft).minWidth,minInlineSize:getComputedStyle(draft).minInlineSize};
      });
      const diagnostic=JSON.stringify({width,...metrics});
      assert.ok(metrics.viewport<=width+1&&metrics.innerWidth<=width+1&&metrics.scroll<=width+1&&metrics.bodyScroll<=width+1&&
        (!metrics.visual||(Math.abs(metrics.visual.width-width)<=1&&Math.abs(metrics.visual.offsetLeft)<=1&&Math.abs(metrics.visual.scale-1)<=0.01)),
        "Review must fit the viewport: "+diagnostic);
      assert.ok(metrics.fieldset.width>0&&metrics.fieldset.left>=metrics.parent.left-1&&
        metrics.fieldset.right<=metrics.parent.right+1&&metrics.fieldset.right<=width+1,
        "Review must fit the sale container: "+diagnostic);
      for(const [label,locator] of [
        ["header",form.locator("[data-sale-draft] > header")],
        ["progress",form.getByRole("navigation",{name:"Sale progress"})],
        ["cancel",form.getByRole("group",{name:"Unfinished sale actions"}).getByRole("button",{name:"Cancel",exact:true})],
        ["customer",form.getByRole("region",{name:"Current customer",exact:true})],
        ["overview",form.getByRole("region",{name:"Sale overview",exact:true})],
        ["extra returns",form.getByRole("region",{name:"Extra empties on this sale",exact:true})],
        ["continue",form.getByRole("button",{name:"Continue to save",exact:true})],
      ]) {
        const box=await locator.boundingBox();
        assert.ok(box&&box.width>0&&box.x>=-1&&box.x+box.width<=width+1,
          "Review "+label+" must fit the viewport: "+diagnostic+" "+JSON.stringify(box));
      }
      await form.getByRole("region",{name:"Extra empties on this sale",exact:true}).scrollIntoViewIfNeeded();
      await phone.screenshot({path:join(evidence,"earlier-return-review-"+width+".png")});
    }
    await phone.setViewportSize(originalReviewViewport);
    await phone.evaluate(()=>window.scrollTo(0,0));
    console.log("PASS: signed Review fits 320, 393 and 768px including the earlier return and final action.");
    await phone.screenshot({path:join(evidence,"can-plus-earlier-return.png")});
    await form.getByRole("button",{name:"Continue to save",exact:true}).click();
    // Simulate an exact earlier-balance conflict in this authorized synthetic fixture.
    sql(`begin;
      alter table public.crate_obligations disable trigger legacy_scope_business_write;
      update public.crate_obligations set quantity=0 where business_id='${second}' and customer_id='${canBuyer}' and crate_type_id='${nbCrate}';
      alter table public.crate_obligations enable trigger legacy_scope_business_write;
      commit;`);
    await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
    await form.getByText("Earlier empties owed changed or use a different physical type.",{exact:true}).waitFor();
    assert.equal(Number(sql(`select count(*) from public.sales where business_id='${second}' and customer_id='${canBuyer}'`)),0);
    assert.equal(Number(sql(`select total_bottles from public.stock where business_id='${second}' and product_id='${canDrink}'`)),12);
    assert.equal(Number(sql(`select quantity from public.empty_crate_stock where business_id='${second}' and crate_type_id='${nbCrate}'`)),beforeNbCrateStock+1);
    const heldCan=JSON.parse((await readStored()).raw).active;
    assert.equal(heldCan.draft.step,"payment","A definitive non-save must return to Payment");
    assert.equal(Boolean(heldCan.saveUncertain),false);
    assert.equal(heldCan.draft.extraEmpties.length,1,"Stale return choice must remain available for review");
    // Restore synthetic debt, explicitly reopen the existing payment/returns flow, then save.
    sql(`begin;
      alter table public.crate_obligations disable trigger legacy_scope_business_write;
      update public.crate_obligations set quantity=1 where business_id='${second}' and customer_id='${canBuyer}' and crate_type_id='${nbCrate}';
      alter table public.crate_obligations enable trigger legacy_scope_business_write;
      commit;`);
    await form.getByRole("group",{name:"How the customer paid"}).waitFor();
    await form.getByRole("button",{name:"Edit earlier empty returns",exact:true}).click();
    await form.getByRole("button",{name:"Next: Enter payment",exact:true}).click();
    await canReview.click();
    await form.getByRole("region",{name:"Extra empties on this sale",exact:true})
      .getByText("1 Walnik NB 12 empty crate → applied to earlier debt",{exact:true}).waitFor();
    await form.getByRole("button",{name:"Continue to save",exact:true}).click();
    let canDropped=false;
    await phone.route(atSale,async intercepted=>{
      const req=intercepted.request();
      if (canDropped||req.method()!=="POST"||!req.headers()["next-action"]) return intercepted.continue();
      canDropped=true;
      assert.equal((await intercepted.fetch()).status(),200);
      await intercepted.abort();
    });
    const canFailed=phone.waitForEvent("requestfailed",{predicate:req=>new URL(req.url()).pathname===route&&req.method()==="POST"&&Boolean(req.headers()["next-action"])});
    await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
    await canFailed;
    await phone.unroute(atSale);
    await form.getByRole("region",{name:"Check interrupted sale",exact:true}).getByRole("button",{name:"Check Sale",exact:true}).click();
    await form.getByRole("heading",{name:"Sale already recorded",exact:true}).waitFor();
    await form.getByRole("link",{name:"View original receipt",exact:true}).click();
    await phone.getByRole("region",{name:"Extra empties returned",exact:true})
      .getByText("1 Walnik NB 12 empty crate → applied to earlier debt (was 1 owed, 0 left before today’s sale)",{exact:true}).waitFor();
    await phone.screenshot({path:join(evidence,"can-and-old-crate-receipt.png")});
    const savedCan=JSON.parse(sql(`select json_build_object(
      'salesCount',(select count(*) from public.sales where business_id='${second}' and customer_id='${canBuyer}'),
      'total',(select total_amount from public.sales where business_id='${second}' and customer_id='${canBuyer}'),
      'paid',(select paid_amount from public.sales where business_id='${second}' and customer_id='${canBuyer}'),
      'stock',(select total_bottles from public.stock where business_id='${second}' and product_id='${canDrink}'),
      'emptyStock',(select quantity from public.empty_crate_stock where business_id='${second}' and crate_type_id='${nbCrate}'),
      'crateOwed',coalesce((select sum(quantity) from public.crate_obligations where business_id='${second}' and customer_id='${canBuyer}'),0),
      'bottlesOwed',coalesce((select sum(quantity) from public.bottle_obligations where business_id='${second}' and customer_id='${canBuyer}'),0),
      'depositCount',(select count(*) from private.sale_deposit_liabilities l join public.sales s on s.id=l.sale_id where s.business_id='${second}' and s.customer_id='${canBuyer}'),
      'receiptLines',(select count(*) from private.checkout_extra_empty_receipt_lines r join public.sales s on s.id=r.sale_id where s.business_id='${second}' and s.customer_id='${canBuyer}')
    )`));
    assert.deepEqual(savedCan,{salesCount:1,total:2000,paid:2000,stock:10,emptyStock:beforeNbCrateStock+2,crateOwed:0,bottlesOwed:0,depositCount:0,receiptLines:1});
    console.log("PASS: signed can-only Payment shortcut, optional earlier return, customer-change clearance, stale debt refusal and one recovered sale/stock/receipt.");

  } finally {
    sql("update private.checkout_extra_empty_pilot set enabled = false, business_id = null where singleton");
  }
}
