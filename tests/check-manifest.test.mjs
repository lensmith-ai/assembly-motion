// Runs scripts/check-manifest.mjs on the sample layers (must pass) and on a copy with one layer file
// renamed (must fail). Needs only Node: no browser, no install.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const checker = join(root, 'scripts', 'check-manifest.mjs');
const sample = join(root, 'example', 'sample', 'layers');

function run(manifest) {
  const r = spawnSync(process.execPath, [checker, manifest], { encoding: 'utf8' });
  const lines = r.stdout.trim().split('\n');
  return { status: r.status, last: lines[lines.length - 1], out: r.stdout, err: r.stderr };
}

// Copies the sample layers to a temp folder, lets `edit` change the parsed manifest (or returns raw text), runs the checker.
function runEdited(edit) {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    const copy = join(tmp, 'layers');
    cpSync(sample, copy, { recursive: true });
    const m = JSON.parse(readFileSync(join(copy, 'manifest.json'), 'utf8'));
    const raw = edit(m);
    writeFileSync(join(copy, 'manifest.json'), raw ?? JSON.stringify(m));
    return run(join(copy, 'manifest.json'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// A bad manifest must end in a normal FAIL line and exit 1, with nothing on stderr (no stack trace).
function assertCleanFail(r, what) {
  assert.equal(r.status, 1, `${what}: ${r.out}${r.err}`);
  assert.equal(r.err, '', `${what}: stderr must be empty, got ${r.err}`);
  assert.match(r.last, /^check-manifest: FAIL /, what);
}

test('the sample layers pass', () => {
  const r = run(join(sample, 'manifest.json'));
  assert.equal(r.status, 0, r.out);
  assert.match(r.last, /^check-manifest: PASS /);
});

test('a copy with one layer file renamed fails', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'assembly-motion-test-'));
  try {
    const copy = join(tmp, 'layers');
    cpSync(sample, copy, { recursive: true });
    const webp = readdirSync(copy).find((f) => f.endsWith('.webp'));
    assert.ok(webp, 'the sample has a layer file to rename');
    renameSync(join(copy, webp), join(copy, `renamed-${webp}`));
    const r = run(join(copy, 'manifest.json'));
    assert.equal(r.status, 1, r.out);
    assert.match(r.last, /^check-manifest: FAIL /);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

for (const [name, file] of [
  ['a slash', '../layers/arm.c886b98e.webp'],
  ['a backslash', '..\\arm.c886b98e.webp'],
  ['an absolute path', '/etc/passwd'],
  ['two dots', 'arm..c886b98e.webp'],
]) {
  test(`a layer file name with ${name} is refused`, () => {
    const r = runEdited((m) => { m.layers[0].file = file; });
    assertCleanFail(r, name);
    assert.match(r.out, /plain file name/);
  });
}

for (const [name, value] of [['a number', 5], ['a list', ['../secret.webp']], ['an object', {}], ['null with no src', null], ['an empty string', '']]) {
  test(`a layer file that is ${name} gives a clean FAIL`, () => {
    const r = runEdited((m) => { delete m.layers[0].src; m.layers[0].file = value; });
    assertCleanFail(r, name);
  });
}

for (const [name, edit] of [
  ['a manifest that is null', () => 'null'],
  ['a manifest that is a list', () => '[]'],
  ['layers that is a string', (m) => { m.layers = 'x'; }],
  ['a layer that is null', (m) => { m.layers[1] = null; }],
  ['a layer that is a number', (m) => { m.layers[1] = 5; }],
  ['a seat that is a number', (m) => { m.layers[0].seat = 5; }],
  ['a box that is a string', (m) => { m.layers[0].box = 'x'; }],
  ['a choreography that is a string', (m) => { m.choreography = 'x'; }],
  ['a move that is a number', (m) => { m.choreography[m.order[0]] = 5; }],
  ['frameParts that is a number', (m) => { m.frameParts = 5; }],
  ['order that is missing', (m) => { delete m.order; }],
  ['a frame that is missing', (m) => { delete m.frame; }],
]) {
  test(`${name} gives a clean FAIL`, () => {
    assertCleanFail(runEdited(edit), name);
  });
}
