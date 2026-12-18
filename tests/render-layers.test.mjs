// A part id becomes a file name, so render-layers.mjs must refuse ids that could leave --out and --scratch.
// The first test needs only Node. The second drives a real browser and is skipped when none can be found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const renderer = join(root, 'scripts', 'render-layers.mjs');

const svg = (id) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect data-part="${id}" x="2" y="2" width="10" height="10" fill="#c00"/></svg>`;

function render(args) {
  return spawnSync(process.execPath, [renderer, ...args], { encoding: 'utf8' });
}

// Same lookup order as the renderer: PLAYWRIGHT_MODULES, NODE_PATH, then normal resolution.
function haveBrowser() {
  const dirs = [process.env.PLAYWRIGHT_MODULES, ...(process.env.NODE_PATH ?? '').split(':')].filter(Boolean);
  for (const d of dirs)
    for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
      try {
        const m = createRequire(join(resolve(d), 'noop.js'))(name);
        if (m.chromium && existsSync(m.chromium.executablePath())) return true;
      } catch {}
    }
  const req = createRequire(join(root, 'noop.js'));
  for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
    try {
      const m = req(name);
      if (m.chromium && existsSync(m.chromium.executablePath())) return true;
    } catch {}
  }
  return false;
}

test('a part id with a path in it is refused before anything is written (no browser needed)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    writeFileSync(join(tmp, 'd.svg'), svg('ok'));
    const out = join(tmp, 'work', 'out');
    const scratch = join(tmp, 'work', 'scratch');
    const r = render(['--svg', join(tmp, 'd.svg'), '--parts', '../../ESCAPED', '--out', out, '--scratch', scratch]);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /part id "\.\.\/\.\.\/ESCAPED"/);
    assert.deepEqual(readdirSync(tmp).sort(), ['d.svg'], 'nothing was created next to the drawing');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('a --ts-name that is not an identifier is refused before the browser opens', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    writeFileSync(join(tmp, 'd.svg'), svg('ok'));
    for (const bad of ["A';process.exit(9);//", '../A', '1A', 'A B']) {
      const r = render(['--svg', join(tmp, 'd.svg'), '--out', join(tmp, 'out'), '--scratch', join(tmp, 'scratch'), '--ts-name', bad, '--emit-ts', join(tmp, 'x.ts')]);
      assert.equal(r.status, 2, `${bad}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /--ts-name/, bad);
    }
    assert.deepEqual(readdirSync(tmp).sort(), ['d.svg'], 'nothing was created');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('a --src-prefix with a quote, space, backslash or newline is refused before the browser opens', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    writeFileSync(join(tmp, 'd.svg'), svg('ok'));
    for (const bad of ["a'b/", 'a b/', 'a\\b/', 'a\nb/', 'a"b/']) {
      const r = render(['--svg', join(tmp, 'd.svg'), '--out', join(tmp, 'out'), '--scratch', join(tmp, 'scratch'), '--src-prefix', bad]);
      assert.equal(r.status, 2, `${JSON.stringify(bad)}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /--src-prefix/, bad);
    }
    assert.deepEqual(readdirSync(tmp).sort(), ['d.svg'], 'nothing was created');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('a data-part attribute with a path in it is refused and nothing escapes --out (needs a browser)',
  { skip: haveBrowser() ? false : 'no Playwright with Chromium found: run npm install and npx playwright install chromium, or set PLAYWRIGHT_MODULES' },
  () => {
    const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
    try {
      writeFileSync(join(tmp, 'd.svg'), svg('../../ESCAPED'));
      const out = join(tmp, 'work', 'o', 'a');
      const scratch = join(tmp, 'work', 's', 'b');
      const r = render(['--svg', join(tmp, 'd.svg'), '--out', out, '--scratch', scratch, '--height', '20', '--scale', '1']);
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, /part id "\.\.\/\.\.\/ESCAPED"/);
      assert.deepEqual(readdirSync(tmp).sort(), ['d.svg'], 'nothing was created');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

test('a plain part id still renders (needs a browser)',
  { skip: haveBrowser() ? false : 'no Playwright with Chromium found: run npm install and npx playwright install chromium, or set PLAYWRIGHT_MODULES' },
  () => {
    const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
    try {
      writeFileSync(join(tmp, 'd.svg'), svg('part-1_a'));
      const out = join(tmp, 'out');
      const r = render(['--svg', join(tmp, 'd.svg'), '--out', out, '--scratch', join(tmp, 'scratch'), '--height', '20', '--scale', '1', '--pad', '1']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const m = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
      assert.deepEqual(m.order, ['part-1_a']);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

test('a valid --ts-name and --src-prefix are accepted and written (needs a browser)',
  { skip: haveBrowser() ? false : 'no Playwright with Chromium found: run npm install and npx playwright install chromium, or set PLAYWRIGHT_MODULES' },
  () => {
    const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
    try {
      writeFileSync(join(tmp, 'd.svg'), svg('p1'));
      const r = render(['--svg', join(tmp, 'd.svg'), '--out', join(tmp, 'out'), '--scratch', join(tmp, 'scratch'), '--height', '20', '--scale', '1', '--pad', '1',
        '--ts-name', 'SAMPLE', '--src-prefix', 'layers/', '--emit-ts', join(tmp, 'x.ts')]);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const ts = readFileSync(join(tmp, 'x.ts'), 'utf8');
      assert.match(ts, /SAMPLE_FRAME/);
      assert.match(ts, /src: 'layers\/p1\./);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
