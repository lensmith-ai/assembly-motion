#!/usr/bin/env node
/* assembly-motion: smoke a served page that plays an assembly (the player, or any port of it).
   Usage: node smoke-player.mjs --url <http url> [--selector .am-machine] [--out <dir>] [--width 390]
          [--layer .am-layer] [--seat .am-seat] [--play-attr data-am-play] [--scroll <selector>]
   --scroll: an element to scroll into view first, for a page that mounts its picture only when it nears the screen
   Checks (one line each, then "smoke-player: PASS" or "smoke-player: FAIL"):
     decoded    every layer image loaded and decoded (complete, naturalWidth > 0); a missing file still
                "shows" at opacity 1, so opacity alone cannot see it
     plays      once in view, the picture runs its animations (count, last end time)
     props      every running keyframe animates only transform and opacity
     rest       after the last animation ends, every layer is at opacity 1 and untransformed, rings at 0
     reduced    with prefers-reduced-motion: no animation at all, every layer at opacity 1, rings at 0
     order      on the SEEKED timeline (every 10 ms of the run, one clock): whenever a seat ring is visible, its part's
                image is decoded, fully opaque and within 1 px of its seat (a ring that flashes
                before its part arrives fails)
     ready      with every layer request held back 1.5 s (a slow network): when the assembly starts playing, every
                layer image is already decoded, so no ring can run on an empty seat
     late       every layer held 5 s (past the player's 4 s wait): sampled live every 100 ms, no visible ring ever
                sits over a part that has not arrived (a ring never runs ahead of its part), AND the assembly does play once the layers
                are in, and its animations finish (a slow load must not skip the motion for good)
     broken     one layer fails: no ring over a missing part, and no assembly (the finished picture stays)
   Frames: the animations are SEEKED (pause + currentTime), never timed, at 0/25/50/75/100 % of the whole run (one clock),
   and saved as <out>/frame-<pct>.png (plus reduced-motion.png). Playwright from PLAYWRIGHT_MODULES/NODE_PATH. */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const URL_ = arg('url');
if (!URL_) {
  console.error('usage: smoke-player.mjs --url <http url> [--selector .am-machine] [--out <dir>]');
  process.exit(2);
}
const SEL = arg('selector', '.am-machine');
const LAYER = arg('layer', '.am-layer');
const SEAT = arg('seat', '.am-seat');
const OUT = arg('out') ? resolve(arg('out')) : null;
const WIDTH = Number(arg('width', '390'));
const SCROLL = arg('scroll');
const near = async (page) => { if (SCROLL) await page.locator(SCROLL).first().scrollIntoViewIfNeeded(); };
if (OUT) mkdirSync(OUT, { recursive: true });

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
  console.error('smoke-player: cannot find playwright: run npm install, or set PLAYWRIGHT_MODULES to a node_modules folder that holds it');
  process.exit(2);
}

const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(8)} ${detail}`);
};

const chromium = await loadChromium();
const browser = await chromium.launch();

/* ---- normal motion */
{
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: 844 }, deviceScaleFactor: 3, reducedMotion: 'no-preference' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(URL_, { waitUntil: 'load' });
  await near(page);
  const el = page.locator(SEL).first();
  await el.waitFor({ state: 'attached', timeout: 10000 });
  await el.scrollIntoViewIfNeeded();
  await page.waitForFunction(
    ([s, l]) => {
      const imgs = [...document.querySelectorAll(`${s} ${l}`)];
      return imgs.length > 0 && imgs.every((i) => i.complete);
    },
    [SEL, LAYER],
    { timeout: 10000 },
  );
  const dec = await el.evaluate((m, l) => [...m.querySelectorAll(l)].map((i) => [i.dataset.part || i.src, i.complete && i.naturalWidth > 0]), LAYER);
  const bad = dec.filter(([, ok]) => !ok).map(([id]) => id);
  check('decoded', dec.length > 0 && bad.length === 0, `${dec.length - bad.length}/${dec.length} layer images decoded${bad.length ? `; not decoded: ${bad.join(',')}` : ''}`);
  await page.waitForTimeout(150); // let the in-view observer fire
  const info = await el.evaluate((m) => {
    const anims = m.getAnimations({ subtree: true });
    const props = new Set();
    for (const a of anims) for (const k of a.effect?.getKeyframes?.() ?? []) for (const p of Object.keys(k)) if (!['offset', 'easing', 'composite', 'computedOffset'].includes(p)) props.add(p);
    const end = Math.max(0, ...anims.map((a) => Number(a.effect?.getComputedTiming().endTime ?? 0)));
    return { n: anims.length, end, props: [...props] };
  });
  check('plays', info.n > 0, `${info.n} animations, last ends at ${Math.round(info.end)} ms`);
  const extra = info.props.filter((p) => !['transform', 'opacity'].includes(p));
  check('props', extra.length === 0, `animated properties: ${info.props.join(', ') || '(none)'}`);
  for (const f of [0, 0.25, 0.5, 0.75, 1]) {
    // one global clock: every animation is set to the same time, a fraction of the whole run
    await el.evaluate((m, t) => {
      for (const a of m.getAnimations({ subtree: true })) {
        a.pause();
        a.currentTime = t;
      }
    }, info.end * f);
    if (OUT) await el.locator('xpath=..').screenshot({ path: join(OUT, `frame-${String(f * 100).padStart(3, '0')}.png`) });
  }
  const rest = await el.evaluate(
    (m, [l, s]) => ({
      layers: [...m.querySelectorAll(l)].map((i) => [getComputedStyle(i).opacity, getComputedStyle(i).transform]),
      seats: [...m.querySelectorAll(s)].map((i) => getComputedStyle(i).opacity),
    }),
    [LAYER, SEAT],
  );
  const restOk = rest.layers.every(([o, t]) => o === '1' && (t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)')) && rest.seats.every((o) => o === '0');
  check('rest', restOk, `at 100 %: ${rest.layers.length} layers at opacity 1 and in place, ${rest.seats.length} rings at 0${restOk ? '' : ` (got ${JSON.stringify(rest)})`}`);
  // ring order on the seeked timeline: a visible ring always sits under a part that has arrived
  const order = await el.evaluate(
    (m, [l, s, end]) => {
      const anims = m.getAnimations({ subtree: true });
      const bad = [];
      let seen = 0;
      for (let t = 0; t <= end + 10; t += 10) {
        for (const a of anims) { a.pause(); a.currentTime = t; }
        for (const ring of m.querySelectorAll(s)) {
          if (Number(getComputedStyle(ring).opacity) <= 0.01) continue;
          seen++;
          const id = ring.dataset.seat;
          const img = [...m.querySelectorAll(l)].find((i) => i.dataset.part === id);
          const cs = img && getComputedStyle(img);
          const ty = cs && cs.transform !== 'none' ? Number(cs.transform.match(/matrix(?:3d)?\(([^)]+)\)/)[1].split(',')[cs.transform.startsWith('matrix3d') ? 13 : 5]) : 0;
          const ok = img && img.complete && img.naturalWidth > 0 && Number(cs.opacity) >= 0.99 && Math.abs(ty) <= 1.01;
          if (!ok && bad.length < 5) bad.push(`${id}@${t}ms opacity ${cs && cs.opacity} dy ${ty.toFixed ? ty.toFixed(2) : ty}`);
        }
      }
      return { seen, bad };
    },
    [LAYER, SEAT, info.end],
  );
  check('order', order.seen > 0 && order.bad.length === 0, `${order.seen} visible-ring samples, every one over a decoded part at its seat${order.bad.length ? `; EARLY: ${order.bad.join('; ')}` : ''}`);
  if (errors.length) console.log(`note console errors: ${JSON.stringify(errors)}`);
  await ctx.close();
}

/* ---- a slow network: layers arrive 1.5 s late; the assembly must not start before they are decoded */
{
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: 844 }, deviceScaleFactor: 3, reducedMotion: 'no-preference' });
  const page = await ctx.newPage();
  await page.route(/\.webp(\?.*)?$/, async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  await page.addInitScript(([s, l]) => {
    window.__amAtPlay = null;
    new MutationObserver((list) => {
      for (const mu of list) {
        const m = mu.target;
        if (mu.attributeName === 'data-am-play' && m.getAttribute('data-am-play') === 'on' && window.__amAtPlay === null && m.matches(s)) {
          const imgs = [...m.querySelectorAll(l)];
          window.__amAtPlay = { n: imgs.length, decoded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length };
        }
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-am-play'] });
  }, [SEL, LAYER]);
  await page.goto(URL_, { waitUntil: 'domcontentloaded' });
  await near(page);
  const el = page.locator(SEL).first();
  await el.waitFor({ state: 'attached', timeout: 10000 });
  await el.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => window.__amAtPlay !== null, null, { timeout: 15000 }).catch(() => {});
  const at = await page.evaluate(() => window.__amAtPlay);
  // A page that skips the assembly when layers are slow must fail here: its motion would never run on a slow
  // network, so "no assembly, the finished picture" is not accepted.
  check('ready', !!at && at.n > 0 && at.decoded === at.n,
    at ? `play started with ${at.decoded}/${at.n} layers decoded (layers held back 1.5 s)` : 'NO ASSEMBLY within 15 s (layers held back 1.5 s)');
  await ctx.close();
}

/* ---- late and broken layers: a ring must never run on a part that has not arrived, also
   after the player's wait runs out (every layer held 5 s, past the default 4 s limit) or when a layer fails */
for (const [label, route] of [
  ['late', async (page) => page.route(/\.webp(\?.*)?$/, async (r) => { await new Promise((x) => setTimeout(x, 5000)); await r.continue(); })],
  // the second layer request of EVERY drawing folder fails (the first is usually the base, which has no ring). The
  // count is per folder so that on a page with several drawings the one under test is broken too; a count across
  // the page could break another drawing's layer and leave the one under test healthy. A request whose address
  // contains "poster" (a still image a page may show beside the layers) is never counted as a layer.
  ['broken', async (page) => { const n = {}; await page.route(/\.webp(\?.*)?$/, async (r) => { const u = r.request().url(); const f = u.slice(0, u.lastIndexOf('/')); if (!/poster/.test(u) && (n[f] = (n[f] || 0) + 1) === 2) await r.abort(); else await r.continue(); }); }],
]) {
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: 844 }, deviceScaleFactor: 3, reducedMotion: 'no-preference' });
  const page = await ctx.newPage();
  await route(page);
  await page.goto(URL_, { waitUntil: 'domcontentloaded' });
  await near(page);
  const el = page.locator(SEL).first();
  await el.waitFor({ state: 'attached', timeout: 15000 });
  await el.scrollIntoViewIfNeeded();
  // sample the live page (real time) every 100 ms for 6.5 s: every visible ring must sit over a decoded part
  const bad = [];
  let rings = 0;
  for (let k = 0; k < 95; k++) {
    const r = await el.evaluate((m, [l, s2]) => {
      const out = [];
      let seen = 0;
      for (const ring of m.querySelectorAll(s2)) {
        if (Number(getComputedStyle(ring).opacity) <= 0.01) continue;
        seen++;
        const img = [...m.querySelectorAll(l)].find((i) => i.dataset.part === ring.dataset.seat);
        if (!img || !img.complete || !img.naturalWidth) out.push(ring.dataset.seat);
      }
      return { seen, out };
    }, [LAYER, SEAT]).catch(() => ({ seen: 0, out: [] }));
    rings += r.seen;
    if (r.out.length && bad.length < 5) bad.push(`${r.out.join(',')}@${k * 100}ms`);
    await page.waitForTimeout(100);
  }
  // then let any assembly finish, and read whether it ran: animations started and all of them finished
  await page.waitForTimeout(3500);
  const end = await el.evaluate((m) => { const a = m.getAnimations({ subtree: true }); return { play: m.getAttribute('data-am-play'), anims: a.length, finished: a.filter((x) => x.playState === 'finished').length }; });
  const ran = end.play === 'on' && end.anims > 0 && end.finished === end.anims && rings > 0;
  check(label, bad.length === 0 && (label === 'late' ? ran : end.play !== 'on' && rings === 0),
    `${label === 'late' ? 'every layer held 5 s' : 'one layer failed'}: ${rings} visible-ring samples, ${bad.length ? `EARLY over a missing part: ${bad.join('; ')}` : 'none over a missing part'}; ends with play=${end.play}, ${end.finished}/${end.anims} animations finished${label === 'late' ? (ran ? '; the assembly played once the layers were in' : '; the assembly NEVER played') : ''}`);
  await ctx.close();
}

/* ---- reduced motion */
{
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: 844 }, deviceScaleFactor: 3, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(URL_, { waitUntil: 'load' });
  await near(page);
  const el = page.locator(SEL).first();
  await el.waitFor({ state: 'attached', timeout: 10000 });
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const st = await el.evaluate(
    (m, [l, s]) => ({
      n: m.getAnimations({ subtree: true }).length,
      layers: [...m.querySelectorAll(l)].map((i) => getComputedStyle(i).opacity),
      seats: [...m.querySelectorAll(s)].map((i) => getComputedStyle(i).opacity),
    }),
    [LAYER, SEAT],
  );
  const ok = st.n === 0 && st.layers.length > 0 && st.layers.every((o) => o === '1') && st.seats.every((o) => o === '0');
  check('reduced', ok, `${st.n} animations, ${st.layers.filter((o) => o === '1').length}/${st.layers.length} layers at opacity 1, ${st.seats.filter((o) => o === '0').length}/${st.seats.length} rings at 0`);
  if (OUT) await el.locator('xpath=..').screenshot({ path: join(OUT, 'reduced-motion.png') });
  await ctx.close();
}
await browser.close();
const pass = results.every(Boolean);
console.log(`smoke-player: ${pass ? 'PASS' : 'FAIL'} (${results.filter(Boolean).length}/${results.length} checks)${OUT ? `, frames in ${OUT}` : ''}`);
process.exit(pass ? 0 : 1);
