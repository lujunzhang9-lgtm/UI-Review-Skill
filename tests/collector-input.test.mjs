import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../scripts/collector-cli.mjs', import.meta.url));

test('reject invalid mixed sample descriptions before contacting ADB or writing a capture', t => {
  const dir = mkdtempSync(join(tmpdir(), 'collector-input-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'output');
  for (const note of [undefined, '  ', 'two\nlines', 'x'.repeat(301)]) {
    const run = spawnSync(process.execPath, [cli, 'capture', '--adb', join(dir, 'absent'),
      '--package', 'org.example.app', '--page', 'List', '--state', 'Default', '--output', out,
      '--data-source', 'mixed', ...(note === undefined ? [] : ['--data-note', note])], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr.split('\n')[0], /data.note/i);
    assert.equal(existsSync(out), false);
  }
});
