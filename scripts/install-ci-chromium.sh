#!/usr/bin/env bash
set -euo pipefail

SECONDS=0
npm install --no-save --package-lock=false playwright@1.58.2
printf 'Playwright package ready in %ss\n' "$SECONDS"
SECONDS=0
# Both disposable suites launch with headless defaults and no browser channel.
# Keep the pinned Chromium headless shell; do not also unpack headed Chromium.
npx playwright install --only-shell chromium
printf 'Chromium headless shell ready in %ss\n' "$SECONDS"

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
