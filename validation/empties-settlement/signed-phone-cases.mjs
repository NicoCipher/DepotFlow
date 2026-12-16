import assert from "node:assert/strict";

function requireDisposable(env, appUrl, depot) {
  const url = new URL(appUrl);
  if (env.GITHUB_ACTIONS !== "true" ||
      env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY !== "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" ||
      env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE !== "I_VERIFY_SYNTHETIC_WRITES_ONLY" ||
      env.DB_URL !== "postgresql://postgres:postgres@127.0.0.1:54322/postgres" ||
      url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      depot !== "a7300000-0000-4000-9000-000000000001" ||
      env.DEPOTFLOW_OPTIONAL_DEPOSIT_PILOT_DEPOT !== depot) {
    throw new Error("Empties browser proof requires the exact disposable test depot");
  }
}

// Called by the existing signed mobile harness after preparing one crate
// against an isolated named customer and refreshing the exact depot route.
// read() must snapshot only that fixture's sale/deposit/obligation counts,
// selected product stock and customer settings, never production.
export async function checkShortageChoices({
  env, appUrl, depot, openEmpties, read, enabled,
}) {
  requireDisposable(env, appUrl, depot);
  for (const mode of ["All returned", "Nothing returned", "Something different"]) {
    const before = await read();
    const { page, surface } = await openEmpties();
    try {
      const actual = new URL(page.url());
      assert.equal(actual.origin, new URL(appUrl).origin);
      assert.equal(actual.pathname, `/businesses/${depot}/sales`);
      const owe = surface.getByRole("button", { name: "Let customer owe the empties", exact: true });
      const deposit = surface.getByRole("button", { name: "Continue with deposit", exact: true });
      const answer = name => surface.getByRole("group", { name: "Empties returned", exact: true })
        .getByRole("button", { name, exact: true });
      await surface.getByRole("heading", { name: "Empties", exact: true }).waitFor();
      assert.equal(await owe.count(), 0);
      assert.equal(await deposit.count(), 0);
      await answer(mode).click();
      const edited = mode === "Something different";
      const counted = surface.getByRole("region", { name: "Count what came back", exact: true });
      if (edited) {
        await counted.waitFor();
        assert.equal(await owe.count(), 0, "Opening the count editor alone does not make a shortage");
        assert.equal(await deposit.count(), 0);
        const input = counted.getByRole("textbox", { name: /^Empty bottles · / });
        assert.equal(await input.count(),1,"One returnable drink is required in this fixture");
        const expected = Number(await input.inputValue());
        assert.ok(Number.isInteger(expected) && expected >= 2);
        await input.fill(String(expected - 1));
      }
      if (mode !== "All returned" && enabled) {
        try {
          await owe.waitFor({timeout:7000});
          await deposit.waitFor({timeout:7000});
        } catch(cause) {
          const phase={
            mode,
            chosen:await answer(mode).getAttribute("aria-pressed"),
            depositSection:await surface.getByRole("region",{name:"Refundable deposit",exact:true}).count(),
            oweOptions:await owe.count(),
            depositOptions:await deposit.count(),
          };
          throw new Error("Signed synthetic shortage did not show both choices: "+JSON.stringify(phase),{cause});
        }
        assert.equal(await owe.isEnabled(), true);
        assert.equal(await deposit.isEnabled(), true);
        if (edited) {
          const [editor,choice] = await Promise.all([counted.boundingBox(),deposit.boundingBox()]);
          assert.ok(editor && choice && choice.y >= editor.y + editor.height - 1,
            "The choice must come below the actual-return editor");
        }
      } else {
        assert.equal(await owe.count(), 0);
        assert.equal(await deposit.count(), 0);
      }
      assert.deepEqual(await read(), before, "Choosing what came back must not write anything");
    } finally {
      await page.context().close();
    }
  }
}

// These tests snapshot across viewing, saving, and recovering the original
// reference. A submitted writer is proven by the persisted receipt and
// exact row-level deltas, not by matching success copy.
export function assertShortageReceipt(before, after, choice, {
  saleTotal, salePaid, depositAmount, stockDelta, crateDelta, bottleDelta,
}) {
  assert.ok(choice === "deposit" || choice === "owe");
  assert.equal(after.saleCount, before.saleCount + 1);
  assert.equal(after.depositCount, before.depositCount + (choice === "deposit" ? 1 : 0));
  assert.equal(after.depositAmount - before.depositAmount, choice === "deposit" ? depositAmount : 0);
  assert.equal(after.stock - before.stock, stockDelta);
  assert.equal(after.cratesOwed - before.cratesOwed, crateDelta);
  assert.equal(after.bottlesOwed - before.bottlesOwed, bottleDelta);
  assert.equal(after.savedCustomerTerms, before.savedCustomerTerms);
  assert.deepEqual(after.receipt, { total: saleTotal, paid: salePaid, owing: saleTotal - salePaid });
}
