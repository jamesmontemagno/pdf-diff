import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import { jsPDF } from 'jspdf';

const fixtures = JSON.parse(readFileSync(new URL('./page-alignment-fixtures.json', import.meta.url)));
const temp = mkdtempSync(join(tmpdir(), 'pdf-diff-test-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const bundled = await build({
  entryPoints: ['src/utils/pageAlignment.ts'],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  write: false,
});
const { alignPages } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

function pdf(path, texts) {
  const doc = new jsPDF();
  texts.forEach((text, i) => {
    if (i) doc.addPage();
    if (text) doc.text(text, 20, 20);
  });
  doc.save(path);
}

function runCli(original, modified, ...options) {
  return spawnSync(process.execPath, [
    'dist-cli/cli.mjs', original, modified, '--report', 'html', '--no-open',
    '--out', join(temp, 'report'), '--format', 'json', ...options,
  ], { encoding: 'utf8' });
}

function json(result) {
  const start = result.stdout.indexOf('{\n');
  const end = result.stdout.indexOf('\n}', start);
  assert.ok(start >= 0 && end >= 0, result.stdout + result.stderr);
  return JSON.parse(result.stdout.slice(start, end + 2));
}

for (const fixture of fixtures) {
  test(`shared browser and CLI fixture: ${fixture.name}`, () => {
    const pages = texts => texts.map(text => ({ text }));
    const matches = alignPages(pages(fixture.original), pages(fixture.modified), true);
    assert.deepEqual(matches.map(m => [m.originalPage, m.modifiedPage]), fixture.pairs);
    const original = join(temp, `${fixture.name}-original.pdf`);
    const modified = join(temp, `${fixture.name}-modified.pdf`);
    pdf(original, fixture.original);
    pdf(modified, fixture.modified);
    const result = runCli(original, modified, '--align-pages');
    assert.equal(result.status, 0, result.stderr);
    const output = json(result);
    assert.deepEqual(output.pages.map(p => [p.originalPage, p.modifiedPage]), fixture.pairs);
    assert.deepEqual(output.pages.map(p => p.hasChanges), fixture.changed);
    assert.deepEqual(output.pages.map(p => p.uncertain), matches.map(m => m.uncertain));
  });
}

test('default positional output and aligned selection and threshold', () => {
  const original = join(temp, 'cover insertion-original.pdf');
  const modified = join(temp, 'cover insertion-modified.pdf');
  const positional = json(runCli(original, modified));
  assert.equal(positional.pages.length, 4);
  assert.ok(positional.pages.every(p => !('originalPage' in p)));
  assert.ok(positional.pages.every(p => p.hasChanges));
  const selected = json(runCli(original, modified, '--align-pages', '--pages', '2-3'));
  assert.deepEqual(selected.pages.map(p => [p.originalPage, p.modifiedPage]), [[1, 2], [2, 3]]);
  assert.equal(runCli(original, modified, '--align-pages', '--fail-on-diff', '--threshold', '100').status, 0);
  assert.equal(runCli(original, modified, '--align-pages', '--fail-on-diff', '--threshold', '0').status, 1);
  const blankOriginal = join(temp, 'blank page insertion-original.pdf');
  const blankModified = join(temp, 'blank page insertion-modified.pdf');
  assert.equal(runCli(blankOriginal, blankModified, '--align-pages', '--fail-on-diff').status, 1);
  assert.equal(runCli(blankOriginal, blankModified, '--align-pages', '--fail-on-diff', '--threshold', '0').status, 0);
});

test('aligned labels reach text, JUnit and HTML reports', () => {
  const original = join(temp, 'cover insertion-original.pdf');
  const modified = join(temp, 'cover insertion-modified.pdf');
  const text = runCli(original, modified, '--align-pages', '--format', 'text');
  assert.match(text.stdout, /Possible insertion: Original — \/ Modified 1/);
  assert.match(text.stdout, /Original 1 \/ Modified 2/);
  const junit = runCli(original, modified, '--align-pages', '--format', 'junit');
  assert.match(junit.stdout, /tests="4" failures="1"/);
  assert.match(junit.stdout, /Original 1 \/ Modified 2/);
  const html = readFileSync(join(temp, 'report', 'report.html'), 'utf8');
  assert.match(html, /Possible insertion: Original — \/ Modified 1/);
  assert.match(html, /Original 3 \/ Modified 4/);
});

test('normalization, duplicate and textless pages never become anchors', () => {
  const pages = texts => texts.map(text => ({ text }));
  const result = alignPages(pages(['  Alpha\npage ', '', 'Repeat', 'Repeat']), pages(['Alpha page', '', 'Repeat', 'Repeat']), true);
  assert.deepEqual(result.map(p => p.uncertain), [false, true, true, true]);
});
