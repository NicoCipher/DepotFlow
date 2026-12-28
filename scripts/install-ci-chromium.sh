#!/usr/bin/env bash
set -euo pipefail

npm install --no-save --package-lock=false playwright@1.58.2
npx playwright install --only-shell chromium

# Use the runner's system libraries when the pinned browser can already render.
probe_chromium() {
  node --input-type=module <<'NODE'
import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true, timeout: 15_000 });
try {
  const page = await browser.newPage();
  await page.goto("data:text/html,<title>DepotFlow browser probe</title>", { timeout: 5_000 });
  if (await page.title() !== "DepotFlow browser probe") throw new Error("Chromium did not render");
} finally {
  await browser.close();
}
NODE
}

if probe_chromium; then
  echo "Chromium launch passed with runner libraries; skipping OS package install."
else
  echo "::notice::Chromium probe failed; installing Playwright's OS dependencies before retrying."
  npx playwright install-deps chromium
  probe_chromium
fi
