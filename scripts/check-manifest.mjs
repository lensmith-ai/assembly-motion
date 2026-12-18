#!/usr/bin/env node
/* assembly-motion: validate a layer manifest written by render-layers.mjs. No dependencies.

   Usage: node check-manifest.mjs <manifest.json> [--dir <layers dir>]   (default dir: the manifest's folder)

   Checks, each one named in the output:
     shape     frame width/height/scale are positive whole numbers; order and layers are present
     order     ids are unique, and layers are listed in exactly the manifest's paint order
     file      each layer's file exists; its byte count and sha256 match; the name carries the first 8 hex
     webp      each file is a RIFF/WEBP; its pixel size is the box times the scale (whole device px)
     box       whole CSS px, width and height > 0, inside the frame
     seat      0..100 % on both axes
     moves     when a choreography is present: every layer has one, at >= 0, from > 0; a lift (kind "lift")
               also needs open > at and must be a frame part (no ring)
     stale     (warning only) other <part>.<8 hex>.webp files for these parts in the folder
   Prints one line per failure and a last line "check-manifest: PASS ..." or "check-manifest: FAIL ...";
   exit 0 on PASS, 1 on FAIL, 2 on a usage error. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const argv = process.argv.slice(2);
const path = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--dir');
if (!path) {
  console.error('usage: check-manifest.mjs <manifest.json> [--dir <layers dir>]');
  process.exit(2);
}
const di = argv.indexOf('--dir');
const dir = di >= 0 ? resolve(argv[di + 1]) : dirname(resolve(path));

const fails = [];
const warns = [];
const fail = (check, msg) => fails.push(`FAIL ${check.padEnd(5)} ${msg}`);
let m;
try {
  m = JSON.parse(readFileSync(path, 'utf8'));
} catch (e) {
  console.error(`check-manifest: FAIL cannot read ${path}: ${e.message}`);
  process.exit(1);
}

/* A manifest of the wrong shape or with wrong-typed fields must end in FAIL lines and exit 1, never a stack trace. */
const stop = () => {
  for (const line of fails) console.log(line);
  console.log(`check-manifest: FAIL ${fails.length} problem(s) in ${path}`);
  process.exit(1);
};
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
if (!isObj(m)) {
  fail('shape', 'the manifest must be a JSON object');
  stop();
}
const isPosInt = (n) => Number.isInteger(n) && n > 0;
const F = isObj(m.frame) ? m.frame : {};
if (!isPosInt(F.width) || !isPosInt(F.height) || !isPosInt(F.scale)) fail('shape', `frame must have whole positive width/height/scale, got ${JSON.stringify(F)}`);
if (!Array.isArray(m.order) || !Array.isArray(m.layers) || m.layers.length === 0) {
  fail('shape', 'order and a non-empty layers list are required');
  stop();
}
const order = m.order;
const layers = m.layers;
layers.forEach((l, i) => {
  if (!isObj(l)) fail('shape', `layer ${i} must be an object, got ${JSON.stringify(l)}`);
});
if (!layers.every(isObj)) stop();
if (m.choreography && !isObj(m.choreography)) fail('moves', 'choreography must be an object keyed by part id');
const frameParts = Array.isArray(m.frameParts) ? m.frameParts : [];
if (m.frameParts != null && !Array.isArray(m.frameParts)) fail('shape', 'frameParts must be a list of part ids');

if (new Set(order).size !== order.length) fail('order', `paint order has duplicate ids: ${order.join(',')}`);
const ids = layers.map((l) => l.id);
if (new Set(ids).size !== ids.length) fail('order', `layers have duplicate ids: ${ids.join(',')}`);
if (ids.join(',') !== order.join(',')) fail('order', `layers are not in paint order:\n      order  ${order.join(',')}\n      layers ${ids.join(',')}`);

/* pixel size from the WebP header: VP8X (extended), VP8L (lossless) or VP8 (lossy) */
function webpSize(b) {
  if (b.length < 30 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return null;
  const t = b.toString('ascii', 12, 16);
  if (t === 'VP8X') return { kind: 'VP8X', w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  if (t === 'VP8L') {
    const v = b.readUInt32LE(21);
    return { kind: 'VP8L', w: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff) };
  }
  if (t === 'VP8 ') return { kind: 'VP8', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  return null;
}

let total = 0;
for (const l of layers) {
  const tag = String(l.id);
  const file = l.file ?? String(l.src ?? '').split('/').pop();
  if (typeof file !== 'string' || file === '') {
    fail('file', `${tag}: file must be a non-empty string, got ${JSON.stringify(l.file ?? l.src)}`);
  } else if (/[\\/]/.test(file) || file.includes('..')) {
    fail('file', `${tag}: ${JSON.stringify(file)} must be a plain file name in ${dir}, with no slash or ".."`);
  } else if (!existsSync(join(dir, file))) {
    fail('file', `${tag}: ${file} is not in ${dir}`);
  } else {
    const b = readFileSync(join(dir, file));
    total += b.length;
    const sha = createHash('sha256').update(b).digest('hex');
    const nameHash = (file.match(/\.([0-9a-f]{8})\.webp$/) ?? [])[1];
    if (!nameHash) fail('file', `${tag}: ${file} does not carry an 8-hex content hash (<part>.<hash>.webp)`);
    else if (!sha.startsWith(nameHash)) fail('file', `${tag}: ${file} name hash ${nameHash} != content ${sha.slice(0, 8)}`);
    if (l.sha256 && l.sha256 !== sha) fail('file', `${tag}: manifest sha256 ${String(l.sha256).slice(0, 12)}... != content ${sha.slice(0, 12)}...`);
    if (l.bytes != null && l.bytes !== b.length) fail('file', `${tag}: manifest bytes ${l.bytes} != file ${b.length}`);
    const s = webpSize(b);
    if (!s) fail('webp', `${tag}: ${file} is not a WebP`);
    else if (Array.isArray(l.box) && isPosInt(F.scale) && (s.w !== l.box[2] * F.scale || s.h !== l.box[3] * F.scale))
      fail('webp', `${tag}: pixel size ${s.w}x${s.h} != box ${l.box[2]}x${l.box[3]} at ${F.scale}x`);
  }
  const bx = l.box;
  if (!Array.isArray(bx) || bx.length !== 4 || !bx.every(Number.isInteger)) fail('box', `${tag}: box must be 4 whole CSS px, got ${JSON.stringify(bx)}`);
  else {
    const [x, y, w, h] = bx;
    if (w <= 0 || h <= 0) fail('box', `${tag}: empty box ${bx}`);
    if (x < 0 || y < 0 || x + w > F.width || y + h > F.height) fail('box', `${tag}: box ${bx} leaves the ${F.width}x${F.height} frame`);
  }
  if (l.seat != null) {
    if (!Array.isArray(l.seat) || l.seat.length !== 2) fail('seat', `${tag}: seat must be [x, y] in percent, got ${JSON.stringify(l.seat)}`);
    else {
      const [sx, sy] = l.seat;
      if (!(sx >= 0 && sx <= 100 && sy >= 0 && sy <= 100)) fail('seat', `${tag}: seat ${JSON.stringify(l.seat)} is outside 0..100 %`);
    }
  }
  if (isObj(m.choreography)) {
    const mv = m.choreography[l.id];
    if (!mv) fail('moves', `${tag}: no move in the choreography (it would sit still while the rest assemble)`);
    else if (!isObj(mv)) fail('moves', `${tag}: move must be an object with at and from, got ${JSON.stringify(mv)}`);
    else if (!(mv.at >= 0) || !(mv.from > 0)) fail('moves', `${tag}: move needs at >= 0 and from > 0, got ${JSON.stringify(mv)}`);
    else if (mv.kind !== undefined && (mv.kind !== 'lift' || !(mv.open > mv.at) || !frameParts.includes(l.id)))
      fail('moves', `${tag}: a lift needs kind "lift", open > at, and a frame part (no ring), got ${JSON.stringify(mv)}`);
  }
}
if (m.totalBytes != null && fails.every((f) => !f.includes(' file ')) && m.totalBytes !== total) fail('file', `totalBytes ${m.totalBytes} != files ${total}`);

const listed = new Set(layers.map((l) => l.file ?? String(l.src ?? '').split('/').pop()));
if (existsSync(dir))
  for (const f of readdirSync(dir)) {
    const mm = f.match(/^(.+)\.[0-9a-f]{8}\.webp$/);
    if (mm && order.includes(mm[1]) && !listed.has(f)) warns.push(`warn stale ${f} is a layer file for "${mm[1]}" that the manifest does not list`);
  }

for (const line of [...fails, ...warns]) console.log(line);
if (fails.length) {
  console.log(`check-manifest: FAIL ${fails.length} problem(s) in ${path}`);
  process.exit(1);
}
console.log(`check-manifest: PASS ${layers.length} layers, ${total} B, frame ${F.width}x${F.height} @${F.scale}x (${path})`);
