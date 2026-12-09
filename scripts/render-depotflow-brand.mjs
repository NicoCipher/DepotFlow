// Regenerate committed branding assets with Node 22.18+ and Next's existing
// optional sharp dependency. No renderer is needed at application runtime.
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import {
  OPEN_BAY_IVORY,
  OPEN_BAY_PATH,
  OPEN_BAY_SIZE,
  OPEN_BAY_TERRACOTTA,
} from "../src/domain/depotflow-brand.ts";

function tile(width, maskable) {
  // Keep all foreground pixels within Android's central 80%-diameter mask.
  const inset = maskable ? ' transform="translate(6.4 6.4) scale(.8)"' : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width}" viewBox="0 0 ${OPEN_BAY_SIZE} ${OPEN_BAY_SIZE}">
  <rect width="64" height="64" ${maskable ? "" : 'rx="14" '}fill="${OPEN_BAY_TERRACOTTA}"/>
  <path d="${OPEN_BAY_PATH}" fill="${OPEN_BAY_IVORY}"${inset}/>
</svg>\n`;
}

await writeFile("public/icons/depotflow.svg", tile(512, false));
for (const [name, size, maskable] of [
  ["depotflow-192.png", 192, false],
  ["depotflow-512.png", 512, false],
  ["depotflow-maskable-512.png", 512, true],
]) {
  await sharp(Buffer.from(tile(size, maskable))).png().toFile(`public/icons/${name}`);
}

// ICO directory entries wrap PNG frames; preserve /favicon.ico for existing bookmarks.
const sizes = [16, 32, 48];
const frames = await Promise.all(
  sizes.map((size) => sharp(Buffer.from(tile(size, false))).png().toBuffer()),
);
const header = Buffer.alloc(6 + 16 * frames.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(frames.length, 4);
let offset = header.length;
for (const [i, frame] of frames.entries()) {
  const entry = 6 + i * 16;
  header[entry] = header[entry + 1] = sizes[i];
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(frame.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += frame.length;
}
await writeFile("src/app/favicon.ico", Buffer.concat([header, ...frames]));
