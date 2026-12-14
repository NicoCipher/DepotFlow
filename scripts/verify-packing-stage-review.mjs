// Offline review only. This script has no network or database client.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const sha1Blob = value => createHash('sha1').update("blob " + value.length + "\0").update(value).digest('hex');
const folder = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'release-evidence');
const [candidateRoot, recoveryRoot, ...extra] = process.argv.slice(2);
assert.ok(candidateRoot && recoveryRoot && !extra.length, 'Usage: node scripts/verify-packing-stage-review.mjs <candidate-tree-root> <pinned-count-tree-root>');
const review = JSON.parse(readFileSync(join(folder, 'packing-stage-review-manifest.json')));
const checkpoints = JSON.parse(readFileSync(join(folder, 'packing-stage-synthetic-checkpoints.json')));
assert.ok(review.format === 1 && review.rehearsalOnly === true);
assert.equal(review.steps.length, 24);
assert.equal(checkpoints.hashes.length, 25);
assert.ok(checkpoints.hashes.every(v => /^[0-9a-f]{64}$/.test(v)));

const checked = review.steps.map(({position, path, ref, blob, reservations}, i) => {
  assert.equal(position, i + 1);
  assert.match(path, /^docs\/release-evidence\/candidate-[a-z0-9-]+\.sql$/);
  const pinned = i === 13 || i === 14;
  assert.equal(ref, pinned ? '7d5b338b733ed386d3da97887ba3ae7124532f50' : '6cf357c3824c8991e94083acdd18bb543267a33c');
  const payload = readFileSync(join(pinned ? recoveryRoot : candidateRoot, path));
  assert.equal(sha1Blob(payload), blob, 'Changed source at position ' + position);
  const text = payload.toString('utf8');
  assert.equal((text.match(/^begin;$/gm) || []).length, 1);
  assert.equal((text.match(/^commit;\s*$/gim) || []).length, 1);
  const body = text.replace(/^begin;$/m, '').replace(/^commit;\s*$/im, '')
    .replace(/^set local (?:lock|statement)_timeout[^\n]*$/gim, '');
  const locks = Object.entries(reservations).sort(([a], [b]) => a.localeCompare(b)).map(([table, mode]) => {
    assert.match(table, /^(auth|private|public)\.[a-z_]+$/);
    assert.match(mode, /^(ACCESS EXCLUSIVE|SHARE ROW EXCLUSIVE)$/);
    return 'lock table ' + table + ' in ' + mode + ' mode nowait;';
  }).join('\n');
  const wrapped = "set local lock_timeout='200ms';\nset local statement_timeout='3s';\n" + locks + '\n' + body;
  return [path, ref, blob, sha256(wrapped)];
});
assert.equal(new Set(checked.map(r => r[0])).size, checked.length);
const digest = sha256(JSON.stringify(checked));
assert.equal(digest, '780657928a9f1b7a37e23a08ed74efd75d77844a87d649c0d4acfc6052e9a16b', 'Order, bytes or lock plan changed');
assert.equal(digest, checkpoints.manifest);
assert.equal(sha256(readFileSync(join(folder, 'packing-stage-synthetic-checkpoints.json'))),
  '2781b122e639a990d4186efd06c3b5e9d1be6962b59389a339a064f4d538d658', 'Synthetic expectations changed');
console.log('Verified 24 pinned source files and the exact rehearsal lock plan; no SQL executed.');
