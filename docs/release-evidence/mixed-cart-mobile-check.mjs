import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

async function check() {
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM_BIN ? { executablePath: process.env.CHROMIUM_BIN } : {}),
    args: ["--no-sandbox"],
  });
  try {
    for (const width of [320, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 780 }, isMobile: true, hasTouch: true });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto("http://127.0.0.1:3721");
      await page.getByRole("button", { name: "Add line" }).click();
      await page.getByText("Retail bottles: 1", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Select wholesale" }).click();
      await page.getByRole("button", { name: "Add line" }).click();
      await page.getByText("Wholesale crates: 1", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Store test draft", exact: true }).click();
      await page.goto("http://127.0.0.1:3721/?depot=other");
      await page.getByRole("button", { name: "Restore test draft" }).click();
      await page.getByText("No test draft for this depot.", { exact: true }).waitFor();
      assert.equal(await page.getByText("Wholesale crates: 1", { exact: true }).count(), 0);
      await page.goto("http://127.0.0.1:3721/");
      await page.getByRole("button", { name: "Restore test draft" }).click();
      await page.getByText("Retail bottles: 1", { exact: true }).waitFor();
      await page.getByText("Wholesale crates: 1", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Edit retail" }).click();
      await page.getByRole("textbox", { name: "Retail bottles" }).fill("2");
      await page.getByRole("button", { name: "Update line" }).click();
      assert.match(await page.locator("p[role=alert]").textContent(), /stock|available|only/i);
      await page.getByText("Retail bottles: 1", { exact: true }).waitFor();
      await page.getByText("Wholesale crates: 1", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Review receipt" }).click();
      const table = page.getByRole("table", { name: "Drinks purchased" });
      assert.equal(await table.locator("tbody tr").count(), 2);
      assert.deepEqual(await table.locator("tbody tr").allTextContents(), ["Test 331 bottle₦500", "Test 331 crate₦8000"]);
      await page.getByText("₦8500", { exact: true }).waitFor();
      if (width === 390 && process.env.DEPOTFLOW_MIXED_BROWSER_CAPTURE) {
        const capture = await page.evaluate(() =>
          localStorage.getItem("depotflow:review-mixed-sale:v1:fixture-owner:fixture-depot"));
        assert.ok(capture, "Expected a locally captured synthetic mixed cart.");
        writeFileSync(process.env.DEPOTFLOW_MIXED_BROWSER_CAPTURE, capture, { flag: "wx", mode: 0o600 });
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByRole("button", { name: "Remove retail" }).click();
      assert.equal(await page.getByText("Retail bottles: 1", { exact: true }).count(), 0);
      await page.getByText("Wholesale crates: 1", { exact: true }).waitFor();
      assert.equal(await table.count(), 0);
      await page.getByRole("button", { name: "Review receipt" }).click();
      assert.equal(await table.locator("tbody tr").count(), 1);
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`${width}px: stock guard, two receipt lines, scoped reload, independent removal passed.`);
    }
  } finally {
    await browser.close();
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
