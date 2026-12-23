#!/usr/bin/env node
/* assembly-motion: render the part groups of one SVG drawing as stacked transparent WebP layers.

   See ../README.md for how to run it. In short:
     1. Load the SVG (plus its stylesheets) in headless Chromium.
     2. Crop the viewBox to the union of the part groups' boxes plus a pad, at a fixed CSS height and the width
        that keeps the aspect, rendered at --scale device px per CSS px.
     3. For each part, in paint order, hide every other part and screenshot with a transparent background;
        crop to the ink, with the box snapped OUTWARD to whole CSS px of the shared frame; encode WebP in the page.
     4. Write <out>/<part>.<sha8>.webp (content-hashed; this tool's old files for these parts are removed) and
        <out>/manifest.json (frame, paint order, boxes, seats, hashes; choreography when the config gives one).
     5. Stack check: draw the shipped WebPs at their boxes and compare with a one-pass render (composite.png).

   Usage:
     node render-layers.mjs --config <config.json> [flags]
     node render-layers.mjs --svg <drawing.svg> --out <dir> [--parts a,b,c] [flags]
   Flags (each overrides the config):
     --css <file>[,<file>]   stylesheets the drawing needs        --part-attr <attr>  default data-part
     --root <selector>       the drawing's root svg (default: first svg in the page)
     --height <css px>       frame height, default 64              --scale <n>         default 3
     --quality <0-1>         default 1 (Chromium writes LOSSLESS WebP at 1)
     --pad <viewBox units>   default 6                            --src-prefix <url>  prefix for manifest src
     --scratch <dir>         composite.png and per-layer pngs     --paper <css color> stack-check paper, default #ffffff
                             (default: a new private temp folder, removed at the end)
     --max-over8 <n>         stack-check pixels allowed over 8 levels, a whole number, default 0
     --keep-scratch          keep the default scratch folder (it is private, and removed at the end otherwise)
     --emit-ts <file>        also write a TypeScript module (the manifest as a typed constant)
     --ts-name <NAME>        names in that module: NAME_FRAME, NAME_LAYERS, type <Name>Layer (default LAYER)
   Playwright: set PLAYWRIGHT_MODULES (or NODE_PATH) to a node_modules folder holding playwright or
   @playwright/test with its Chromium installed. No other dependency (no sharp, cwebp or PIL). */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const TOOL = 'assembly-motion/render-layers.mjs';
const die = (msg, rc = 2) => {
  console.error(`render-layers: ${msg}`);
  process.exit(rc);
};

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/* ---------- configuration: config file first, flags override; config paths resolve against the config's folder */
const cfgPath = arg('config');
let cfg = {};
let base = process.cwd();
if (cfgPath) {
  cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  base = dirname(resolve(cfgPath));
}
const fromCfg = (p) => (p == null ? undefined : resolve(base, p));
const list = (v) => (v == null ? undefined : Array.isArray(v) ? v : String(v).split(',').filter(Boolean));

const SVG = arg('svg') ? resolve(arg('svg')) : fromCfg(cfg.svg);
const OUT = arg('out') ? resolve(arg('out')) : fromCfg(cfg.out);
if (!SVG || !OUT) die('pass --svg and --out, or a --config that names "svg" and "out"');
const CSS = arg('css') ? list(arg('css')).map((p) => resolve(p)) : (list(cfg.css) ?? []).map(fromCfg);
const PARTS = arg('parts') ? list(arg('parts')) : list(cfg.parts);
const PART_ATTR = arg('part-attr') ?? cfg.partAttr ?? 'data-part';
const ROOT_SEL = arg('root') ?? cfg.rootSelector ?? 'svg';
const HEIGHT = Number(arg('height') ?? cfg.height ?? 64);
const SCALE = Number(arg('scale') ?? cfg.scale ?? 3);
const QUALITY = Number(arg('quality') ?? cfg.quality ?? 1);
const PAD = Number(arg('pad') ?? cfg.pad ?? 6);
const SRC_PREFIX = arg('src-prefix') ?? cfg.srcPrefix ?? '';
const PAPER = arg('paper') ?? cfg.paper ?? '#ffffff';
const MAX_OVER8_RAW = arg('max-over8') ?? cfg.maxOver8 ?? 0;
const EXTRA_CSS = cfg.extraCss ?? '';
const SEATS = cfg.seats ?? {}; // { id: [x, y] } in the drawing's viewBox units; default: the group's box centre
const GIVEN_SCRATCH = arg('scratch') ? resolve(arg('scratch')) : fromCfg(cfg.scratch);
const KEEP_SCRATCH = process.argv.includes('--keep-scratch') || cfg.keepScratch === true;
const EMIT_TS = arg('emit-ts') ? resolve(arg('emit-ts')) : fromCfg(cfg.emitTs);
const TS_NAME = arg('ts-name') ?? cfg.tsName ?? 'LAYER';
if (!Number.isInteger(HEIGHT) || HEIGHT <= 0) die('--height must be a whole number of CSS px');
if (!Number.isInteger(SCALE) || SCALE <= 0) die('--scale must be a whole number');
// a limit is a whole number of pixels, 0 or more: a number in the config, or digits only in a flag
if (!(typeof MAX_OVER8_RAW === 'number' ? Number.isSafeInteger(MAX_OVER8_RAW) && MAX_OVER8_RAW >= 0 : typeof MAX_OVER8_RAW === 'string' && /^[0-9]{1,15}$/.test(MAX_OVER8_RAW)))
  die(`--max-over8 (or "maxOver8") must be a whole number, 0 or more; got ${JSON.stringify(MAX_OVER8_RAW)}`);
const MAX_OVER8 = Number(MAX_OVER8_RAW);
if (!existsSync(SVG)) die(`no such svg: ${SVG}`);

/* ---------- names that reach a file name or the generated TypeScript are checked before anything is written.
   A part id becomes <id>.png and <id>.<hash>.webp, so it may not carry a slash, a dot or anything else that
   could leave the --out and --scratch folders. */
const PART_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const checkIds = (ids, where) => {
  for (const id of ids)
    if (!PART_ID.test(id))
      die(`part id ${JSON.stringify(id)} (${where}) is not allowed: an id becomes a file name, so use only letters, digits, "_" and "-", starting with a letter or digit`);
};
if (PARTS) checkIds(PARTS, 'in --parts or the config "parts"');
if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(TS_NAME)) die(`--ts-name ${JSON.stringify(TS_NAME)} is not allowed: use letters, digits and "_", starting with a letter`);
if (!/^[A-Za-z0-9._~\/:%@+=?&#-]*$/.test(SRC_PREFIX)) die(`--src-prefix ${JSON.stringify(SRC_PREFIX)} is not allowed: it is written into the manifest and may only hold URL characters without quotes or spaces`);

/* ---------- Playwright: PLAYWRIGHT_MODULES, then NODE_PATH, then normal resolution. ESM import ignores
   NODE_PATH, so the folders are tried through createRequire. */
async function loadChromium() {
  const dirs = [process.env.PLAYWRIGHT_MODULES, ...(process.env.NODE_PATH ?? '').split(':')].filter(Boolean);
  for (const d of dirs)
    for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
      try {
        const m = createRequire(join(resolve(d), 'noop.js'))(name);
        if (m.chromium) return m.chromium;
      } catch {}
    }
  for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
    try {
      const m = await import(name);
      if (m.chromium) return m.chromium;
    } catch {}
  }
  die('cannot find playwright: set PLAYWRIGHT_MODULES to a node_modules folder that holds it');
}

const svgText = readFileSync(SVG, 'utf8');
const css = CSS.map((p) => readFileSync(p, 'utf8')).join('\n');

const chromium = await loadChromium();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 1000 }, deviceScaleFactor: SCALE });
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:transparent}
${css}
/* assembly-motion: the page under the layers is transparent; the host page supplies its own paper */
[data-am-root]{background:none!important;display:block}
[data-am-off]{display:none!important}
${EXTRA_CSS}
</style></head><body>${svgText}</body></html>`;
await page.setContent(html, { waitUntil: 'load' });

/* ---------- find the part groups; the paint-order rule: the given order must BE the document order */
const found = await page.evaluate(
  ({ rootSel, attr }) => {
    const svg = document.querySelector(rootSel);
    if (!svg) return { error: `no element matches ${rootSel}` };
    svg.setAttribute('data-am-root', '');
    const parts = [...svg.children].filter((c) => c.hasAttribute(attr)).map((c) => c.getAttribute(attr));
    const nested = [...svg.querySelectorAll(`[${attr}]`)].filter((c) => c.parentElement !== svg).length;
    const keep = new Set(['defs', 'style', 'title', 'desc', 'metadata', 'script']);
    const loose = [...svg.children]
      .filter((c) => !c.hasAttribute(attr) && !keep.has(c.tagName.toLowerCase()))
      .map((c) => c.tagName.toLowerCase());
    return { parts, nested, loose };
  },
  { rootSel: ROOT_SEL, attr: PART_ATTR },
);
if (found.error) die(found.error);
checkIds(found.parts, `in the drawing's ${PART_ATTR} attributes`);
if (new Set(found.parts).size !== found.parts.length) die(`duplicate part ids in the drawing: ${found.parts.join(',')}`);
const order = PARTS ?? found.parts;
if (order.join(',') !== found.parts.join(',')) {
  console.error(`render-layers: the part list is not the drawing's paint order:
  found    ${found.parts.join(',')}
  expected ${order.join(',')}
Stacking order must equal document order. Fix the config's "parts" (and the choreography), then run again.`);
  process.exit(1);
}
if (order.length === 0) die(`no direct child of ${ROOT_SEL} carries ${PART_ATTR}`);
if (found.nested) console.warn(`warn: ${found.nested} nested element(s) carry ${PART_ATTR}; only direct children are parts`);
if (found.loose.length)
  console.warn(`warn: ${found.loose.length} drawable top-level element(s) sit outside every part (${[...new Set(found.loose)].join(',')}); they are hidden in every layer and in the composite`);

/* ---------- the shared frame */
const frame = await page.evaluate(
  ({ height, pad, attr }) => {
    const svg = document.querySelector('[data-am-root]');
    for (const c of svg.children)
      if (!c.hasAttribute(attr) && !['defs', 'style', 'title', 'desc', 'metadata', 'script'].includes(c.tagName.toLowerCase()))
        c.setAttribute('data-am-off', '');
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const g of svg.querySelectorAll(`:scope > [${attr}]`)) {
      const b = g.getBBox();
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
    }
    x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    // whole CSS px; the crop is widened (centred) so the aspect is exact and no axis is stretched
    const vh = y1 - y0;
    const width = Math.ceil((height * (x1 - x0)) / vh);
    const vw = (width * vh) / height;
    const vx = (x0 + x1) / 2 - vw / 2;
    const vb = [vx, y0, vw, vh].map((n) => Math.round(n * 1000) / 1000);
    svg.setAttribute('viewBox', vb.join(' '));
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.style.width = `${width}px`;
    svg.style.height = `${height}px`;
    const centres = {};
    for (const g of svg.querySelectorAll(`:scope > [${attr}]`)) {
      const b = g.getBBox();
      centres[g.getAttribute(attr)] = [b.x + b.width / 2, b.y + b.height / 2];
    }
    return { width, height, viewBox: vb, centres };
  },
  { height: HEIGHT, pad: PAD, attr: PART_ATTR },
);
if (frame.width > 1200 || frame.height > 1000) await page.setViewportSize({ width: frame.width + 8, height: frame.height + 8 });
console.log(`frame ${frame.width}x${frame.height} CSS px @${SCALE}x, viewBox ${frame.viewBox.join(' ')}`);

const root = page.locator('[data-am-root]');
mkdirSync(OUT, { recursive: true });
/* Without a scratch folder of your own, each run makes a fresh private one (mode 0700, random name) and removes it
   at the end, unless --keep-scratch is given or the stack check fails (then it stays so you can look). A folder you
   name is used as it is and never removed. */
let SCRATCH = GIVEN_SCRATCH;
let keepForInspection = false;
if (SCRATCH) mkdirSync(SCRATCH, { recursive: true });
else {
  SCRATCH = mkdtempSync(join(tmpdir(), 'assembly-motion-'));
  console.log(`scratch folder ${SCRATCH}${KEEP_SCRATCH ? ' (kept)' : ' (removed at the end)'}`);
  process.on('exit', () => {
    if (!KEEP_SCRATCH && !keepForInspection) rmSync(SCRATCH, { recursive: true, force: true });
  });
}
// remove only this tool's earlier files for these parts: <part>.<8 hex>.webp
const mine = new RegExp(`^(${order.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\.[0-9a-f]{8}\\.webp$`);
for (const f of readdirSync(OUT)) if (mine.test(f)) rmSync(join(OUT, f));

const compositePng = await root.screenshot({ omitBackground: true });
writeFileSync(join(SCRATCH, 'composite.png'), compositePng);

/* crop one layer to its ink, the box snapped OUTWARD to whole CSS px (so every layer lands on whole device
   pixels at 1x, 2x and 3x and the stack never drifts by a resampled half pixel), then WebP in the page */
async function toWebp(png) {
  return page.evaluate(
    async ({ b64, quality, scale }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const W = img.naturalWidth, H = img.naturalHeight;
      const full = document.createElement('canvas');
      full.width = W; full.height = H;
      const fx = full.getContext('2d');
      fx.drawImage(img, 0, 0);
      const a = fx.getImageData(0, 0, W, H).data;
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (a[(y * W + x) * 4 + 3] > 0) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
      if (x1 < 0) return { empty: true };
      x0 = Math.floor(x0 / scale) * scale;
      y0 = Math.floor(y0 / scale) * scale;
      x1 = Math.min(W, Math.ceil((x1 + 1) / scale) * scale);
      y1 = Math.min(H, Math.ceil((y1 + 1) / scale) * scale);
      const c = document.createElement('canvas');
      c.width = x1 - x0; c.height = y1 - y0;
      c.getContext('2d').drawImage(full, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
      const url = c.toDataURL('image/webp', quality);
      if (!url.startsWith('data:image/webp')) return { error: 'this Chromium cannot encode WebP' };
      return { b64: url.slice(url.indexOf(',') + 1), w: c.width, h: c.height, box: [x0, y0, c.width, c.height].map((n) => n / scale) };
    },
    { b64: png.toString('base64'), quality: QUALITY, scale: SCALE },
  );
}

const [vx, vy, vw, vh] = frame.viewBox;
const pct = (v, o, s) => Math.round(((v - o) / s) * 1000) / 10;
const layers = [];
let total = 0;
for (const id of order) {
  await page.evaluate(
    ({ keep, attr }) => {
      for (const g of document.querySelectorAll(`[data-am-root] > [${attr}]`))
        g.toggleAttribute('data-am-off', g.getAttribute(attr) !== keep);
    },
    { keep: id, attr: PART_ATTR },
  );
  const png = await root.screenshot({ omitBackground: true });
  writeFileSync(join(SCRATCH, `${id}.png`), png);
  const webp = await toWebp(png);
  if (webp.empty) die(`part "${id}" has no ink in the frame`, 1);
  if (webp.error) die(webp.error, 1);
  const bytes = Buffer.from(webp.b64, 'base64');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const file = `${id}.${sha256.slice(0, 8)}.webp`;
  writeFileSync(join(OUT, file), bytes);
  total += bytes.length;
  const [ax, ay] = SEATS[id] ?? frame.centres[id];
  layers.push({ id, file, src: `${SRC_PREFIX}${file}`, sha256, bytes: bytes.length, box: webp.box, px: [webp.w, webp.h], seat: [pct(ax, vx, vw), pct(ay, vy, vh)] });
  console.log(`${id.padEnd(13)} ${String(bytes.length).padStart(7)} B  ${webp.w}x${webp.h} at ${webp.box.join(',')} (CSS px)  ${file}`);
}
console.log(`total ${total} B (${(total / 1024).toFixed(1)} KiB) in ${layers.length} layers`);

/* ---------- stack check: the shipped files, drawn at their boxes on plain paper, against the one-pass render */
const stack = await page.evaluate(
  async ({ composite, files, W, H, scale, paper }) => {
    const load = async (src) => {
      const i = new Image();
      i.src = src;
      await i.decode();
      return i;
    };
    const canvas = (draw) => {
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const x = c.getContext('2d');
      x.fillStyle = paper;
      x.fillRect(0, 0, W, H);
      draw(x);
      return x.getImageData(0, 0, W, H).data;
    };
    const one = await load(`data:image/png;base64,${composite}`);
    const imgs = [];
    for (const f of files) imgs.push([await load(`data:image/webp;base64,${f.b64}`), f.box]);
    const a = canvas((x) => x.drawImage(one, 0, 0));
    const b = canvas((x) => {
      for (const [img, box] of imgs) x.drawImage(img, box[0] * scale, box[1] * scale);
    });
    let over8 = 0, max = 0;
    for (let p = 0; p < a.length; p += 4) {
      const d = Math.max(Math.abs(a[p] - b[p]), Math.abs(a[p + 1] - b[p + 1]), Math.abs(a[p + 2] - b[p + 2]));
      if (d > 8) over8++;
      if (d > max) max = d;
    }
    return { pixels: W * H, over8, max };
  },
  {
    composite: compositePng.toString('base64'),
    files: layers.map((l) => ({ b64: readFileSync(join(OUT, l.file)).toString('base64'), box: l.box })),
    W: frame.width * SCALE,
    H: frame.height * SCALE,
    scale: SCALE,
    paper: PAPER,
  },
);
await browser.close();
console.log(`stack check: ${stack.over8} of ${stack.pixels} pixels over 8 levels (max ${stack.max}) against composite.png on ${PAPER}`);

/* ---------- manifest */
const manifest = {
  tool: TOOL,
  version: 1,
  source: { svg: basename(SVG), svgSha256: createHash('sha256').update(svgText).digest('hex'), partAttr: PART_ATTR },
  settings: { height: HEIGHT, scale: SCALE, quality: QUALITY, pad: PAD },
  frame: { width: frame.width, height: frame.height, scale: SCALE, viewBox: frame.viewBox },
  order,
  frameParts: cfg.frameParts ?? [],
  ...(cfg.choreography ? { choreography: cfg.choreography } : {}),
  layers,
  totalBytes: total,
  stackCheck: stack,
};
writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote ${join(OUT, 'manifest.json')}`);

if (EMIT_TS) {
  const Name = TS_NAME.charAt(0) + TS_NAME.slice(1).toLowerCase();
  const ts = `/* GENERATED by ${TOOL}: do not edit by hand; run it again when the drawing changes.
   One transparent WebP per part group, rendered in one shared frame and cropped to its ink, listed in the
   drawing's paint order (back to front).
   box = where the layer's (ink-cropped) image sits in the frame, [left, top, width, height] in whole CSS px.
   seat = the part's anchor point as [left %, top %] of the frame. */
export const ${TS_NAME}_FRAME = { width: ${frame.width}, height: ${frame.height}, scale: ${SCALE} } as const;
export type ${Name}Layer = {
  id: string;
  src: string;
  box: readonly [number, number, number, number];
  seat: readonly [number, number];
};
export const ${TS_NAME}_LAYERS: readonly ${Name}Layer[] = [
${layers.map((l) => `  {\n    id: '${l.id}',\n    src: '${l.src}',\n    box: [${l.box.join(', ')}],\n    seat: [${l.seat[0]}, ${l.seat[1]}],\n  },`).join('\n')}
];
`;
  writeFileSync(EMIT_TS, ts);
  console.log(`wrote ${EMIT_TS}`);
}
if (stack.over8 > MAX_OVER8) {
  keepForInspection = true;
  console.error(`render-layers: FAIL stack check (${stack.over8} > ${MAX_OVER8} pixels over 8 levels); see ${SCRATCH}`);
  process.exit(1);
}
console.log('render-layers: OK');
