import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import sharp from "sharp";
import { OPEN_BAY_IVORY, OPEN_BAY_PATH, OPEN_BAY_TERRACOTTA } from "./depotflow-brand.ts";

const root = new URL("../../", import.meta.url);

test("Open Bay launcher preserves installed app identity and has a separate maskable asset", async () => {
  const manifest = JSON.parse(await readFile(new URL("src/app/manifest.webmanifest", root), "utf8"));
  assert.equal(manifest.id, "/");
  assert.equal(manifest.start_url, "/sign-in");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.name, "DepotFlow");
  assert.equal(manifest.display, "standalone");

  const svg = await readFile(new URL("public/icons/depotflow.svg", root), "utf8");
  assert.ok(svg.includes(`d="${OPEN_BAY_PATH}"`));
  const small = manifest.icons.find((icon: { sizes: string; purpose: string }) => icon.sizes === "192x192" && icon.purpose === "any");
  const maskable = manifest.icons.find((icon: { purpose: string }) => icon.purpose === "maskable");
  const regular = manifest.icons.find((icon: { sizes: string; purpose: string }) => icon.sizes === "512x512" && icon.purpose === "any");
  assert.notEqual(maskable.src, regular.src);

  for (const icon of [small, regular, maskable]) {
    const path = new URL(icon.src, "https://example.test").pathname;
    const buffer = await readFile(new URL(`public${path}`, root));
    const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const size = Number(icon.sizes.split("x")[0]);
    assert.equal(info.width, size);
    assert.equal(info.height, size);
    const byte = (colour: string) => Buffer.from(colour.slice(1), "hex");
    const foreground = byte(OPEN_BAY_IVORY);
    const background = byte(OPEN_BAY_TERRACOTTA);
    let solidForeground = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const index = (y * size + x) * 4;
        if (icon === maskable) assert.equal(data[index + 3], 255);
        const pixel = data.subarray(index, index + 3);
        if (pixel.equals(foreground)) solidForeground++;
        if (icon === maskable && !pixel.equals(background)) {
          assert.ok(Math.hypot(x + .5 - size / 2, y + .5 - size / 2) <= size * .4,
            "maskable mark extends outside Android's safe zone");
        }
      }
    }
    assert.ok(solidForeground > size * size * .1, "launcher mark is missing or too small");
  }
});
