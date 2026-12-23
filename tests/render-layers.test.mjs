// A part id becomes a file name, so render-layers.mjs must refuse ids that could leave --out and --scratch.
// The first test needs only Node. The second drives a real browser and is skipped when none can be found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, statSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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

const needBrowser = { skip: haveBrowser() ? false : 'no Playwright with Chromium found: run npm install and npx playwright install chromium, or set PLAYWRIGHT_MODULES' };
const small = ['--height', '20', '--scale', '1', '--pad', '1'];

test('a malformed --max-over8 is refused before anything is written (no browser needed)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    writeFileSync(join(tmp, 'd.svg'), svg('ok'));
    for (const bad of ['invalid', '-1', '1.5', '', ' ', '1e3', '0x10', 'NaN', 'Infinity', '99999999999999999999']) {
      const r = render(['--svg', join(tmp, 'd.svg'), '--out', join(tmp, 'out'), '--scratch', join(tmp, 'scratch'), ...small, '--max-over8', bad]);
      assert.equal(r.status, 2, `${JSON.stringify(bad)}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /max-over8/, bad);
    }
    assert.deepEqual(readdirSync(tmp).sort(), ['d.svg'], 'nothing was created');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('a malformed "maxOver8" in the config is refused before anything is written (no browser needed)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    writeFileSync(join(tmp, 'd.svg'), svg('ok'));
    for (const bad of ['invalid', -1, 1.5, '', '1e3', true, [], {}, 1e300]) {
      writeFileSync(join(tmp, 'c.json'), JSON.stringify({ svg: 'd.svg', out: 'out', scratch: 'scratch', height: 20, scale: 1, pad: 1, maxOver8: bad }));
      const r = render(['--config', join(tmp, 'c.json')]);
      assert.equal(r.status, 2, `${JSON.stringify(bad)}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /maxOver8/, JSON.stringify(bad));
    }
    assert.deepEqual(readdirSync(tmp).sort(), ['c.json', 'd.svg'], 'nothing was created');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('a valid max-over8 is accepted from the flag and from the config (needs a browser)', needBrowser, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    writeFileSync(join(tmp, 'd.svg'), svg('ok'));
    for (const good of ['0', '7', '1000000']) {
      const r = render(['--svg', join(tmp, 'd.svg'), '--out', join(tmp, 'out'), '--scratch', join(tmp, 'scratch'), ...small, '--max-over8', good]);
      assert.equal(r.status, 0, `flag ${good}: ${r.stdout}${r.stderr}`);
    }
    for (const good of [0, 7, '12']) {
      writeFileSync(join(tmp, 'c.json'), JSON.stringify({ svg: 'd.svg', out: 'out2', scratch: 'scratch2', height: 20, scale: 1, pad: 1, maxOver8: good }));
      const r = render(['--config', join(tmp, 'c.json')]);
      assert.equal(r.status, 0, `config ${good}: ${r.stdout}${r.stderr}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

function renderAsync(args, env) {
  return new Promise((done) => {
    const p = spawn(process.execPath, [renderer, ...args], { env: { ...process.env, ...env } });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (status) => done({ status, out }));
  });
}

test('with no scratch folder, a render uses a private temporary folder and removes it (needs a browser)', needBrowser, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    writeFileSync(join(tmp, 'd.svg'), svg('ok'));
    mkdirSync(join(tmp, 'tmp'));
    const r = spawnSync(process.execPath, [renderer, '--svg', join(tmp, 'd.svg'), '--out', join(tmp, 'out'), ...small], { encoding: 'utf8', env: { ...process.env, TMPDIR: join(tmp, 'tmp') } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(readdirSync(join(tmp, 'tmp')), [], 'the scratch folder is gone');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('--keep-scratch keeps a private (0700) folder with a fresh name (needs a browser)', needBrowser, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    writeFileSync(join(tmp, 'd.svg'), svg('ok'));
    mkdirSync(join(tmp, 'tmp'));
    const r = spawnSync(process.execPath, [renderer, '--svg', join(tmp, 'd.svg'), '--out', join(tmp, 'out'), ...small, '--keep-scratch'], { encoding: 'utf8', env: { ...process.env, TMPDIR: join(tmp, 'tmp') } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const kept = readdirSync(join(tmp, 'tmp'));
    assert.equal(kept.length, 1);
    assert.notEqual(kept[0], 'assembly-motion-render', 'the name is not the old fixed one');
    assert.equal(statSync(join(tmp, 'tmp', kept[0])).mode & 0o777, 0o700);
    assert.ok(existsSync(join(tmp, 'tmp', kept[0], 'composite.png')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('two renders at the same time share no scratch file (needs a browser)', needBrowser, async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    writeFileSync(join(tmp, 'a.svg'), svg('ok'));
    writeFileSync(join(tmp, 'b.svg'), svg('ok'));
    mkdirSync(join(tmp, 'tmp'));
    const env = { TMPDIR: join(tmp, 'tmp') };
    const [a, b] = await Promise.all(['a', 'b'].map((n) => renderAsync(['--svg', join(tmp, `${n}.svg`), '--out', join(tmp, `out-${n}`), ...small, '--keep-scratch'], env)));
    assert.equal(a.status, 0, a.out);
    assert.equal(b.status, 0, b.out);
    const dirs = readdirSync(join(tmp, 'tmp'));
    assert.equal(dirs.length, 2, 'each render has its own scratch folder');
    for (const d of dirs) assert.deepEqual(readdirSync(join(tmp, 'tmp', d)).sort(), ['composite.png', 'ok.png']);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('a scratch folder you name is used as it is and kept (needs a browser)', needBrowser, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    writeFileSync(join(tmp, 'd.svg'), svg('ok'));
    const r = render(['--svg', join(tmp, 'd.svg'), '--out', join(tmp, 'out'), '--scratch', join(tmp, 'mine', 's'), ...small]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(readdirSync(join(tmp, 'mine', 's')).sort(), ['composite.png', 'ok.png']);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
