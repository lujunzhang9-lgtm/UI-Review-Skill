import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverAdb, localAdbEnv, serverPorts } from '../scripts/adb-discovery.mjs';

const commands = 'adb -L tcp:5037 fork-server server --reply-fd 4\nadb -L tcp:localhost:6401 fork-server server --reply-fd 7';
const title = 'List of devices attached\n';
const usb = 'DEMO_ONE device product:demo model:Demo transport_id:10';

test('uses only server listeners, deduplicates local ports, and avoids starting an extra default server', () => {
  const forwarded = '\nadb forward tcp:7999 tcp:7999\nadb -L tcp:example.invalid:6666 fork-server server';
  assert.deepEqual(serverPorts(undefined, {}, commands + forwarded + '\n' + commands), ['5037', '6401']);
  assert.deepEqual(serverPorts(undefined, {}, 'adb -P 6401 nodaemon server'), ['6401']);
  assert.deepEqual(serverPorts(undefined, {}, ''), ['5037']);
  assert.deepEqual(serverPorts(undefined, { ANDROID_ADB_SERVER_PORT: '6403' }, ''), ['6403']);
  assert.deepEqual(serverPorts(undefined, { ADB_SERVER_SOCKET: 'tcp:127.0.0.1:6404' }, ''), ['6404']);
  assert.throws(() => serverPorts(undefined, { ADB_SERVER_SOCKET: 'tcp:example.invalid:6401' }, commands));
  assert.throws(() => serverPorts('70000', {}, commands));
  assert.deepEqual(localAdbEnv({ PATH: 'ok', ADB_SERVER_SOCKET: 'remote', ANDROID_SERIAL: 'DEMO_ONE', ANDROID_ADB_SERVER_ADDRESS: 'remote' }), { PATH: 'ok' });
});

test('a single authorized USB phone on a second server is selected without printing its identifier', async () => {
  const calls = [];
  const result = await discoverAdb({}, async (_, args) => {
    calls.push(args);
    if (args[2] === '-d') return 'DEMO_ONE\n';
    return title + (args[1] === '5037' ? '' : usb);
  }, {}, () => commands);
  assert.equal(result.target.serial, 'DEMO_ONE');
  assert.equal(result.summary.selectedPort, '6401');
  assert.doesNotMatch(JSON.stringify(result.summary), /DEMO_ONE|transport_id/);
  assert.deepEqual(calls.at(-1), ['-P', '6401', '-d', 'get-serialno']);
});

test('manual port takes precedence; manual serial must match an authorized device', async () => {
  const query = async (_, args) => {
    assert.deepEqual(args, ['-P', '6410', 'devices', '-l']);
    return title + usb + '\nDEMO_TWO unauthorized';
  };
  for (const serial of ['DEMO_ONE', 'DEMO_TWO', 'DEMO_MISSING']) {
    const result = await discoverAdb({ 'server-port': '6410', serial }, query, { ANDROID_ADB_SERVER_PORT: '6411' }, () => assert.fail('unexpected process lookup'));
    assert.equal(result.summary.ready, serial === 'DEMO_ONE');
    assert.doesNotMatch(JSON.stringify(result.summary), /DEMO_/);
  }
});

test('empty, ambiguous, unauthorized, offline, emulator and wireless targets are never auto-selected', async () => {
  for (const rows of ['', usb + '\nDEMO_TWO device', usb + '\nDEMO_TWO offline', 'DEMO_ONE unauthorized', 'DEMO_ONE offline', 'emulator-5554 device', 'localhost:5555 device', 'adb-DEMO._adb-tls-connect._tcp device']) {
    const result = await discoverAdb({}, async () => title + rows, {}, () => '');
    assert.equal(result.summary.ready, false, rows);
    assert.equal(result.target, undefined);
    assert.doesNotMatch(JSON.stringify(result.summary), /DEMO_|555[45]/);
  }
});

test('fail closed on transport changes, unreachable servers, and conflicting target hints', async () => {
  const query = async (_, args) => args[2] === '-d' ? 'DEMO_TWO' : title + usb;
  for (const [env, list] of [[{}, ''], [{ ANDROID_SERIAL:'DEMO_TWO' }, ''], [{}, commands]]) {
    assert.equal((await discoverAdb({}, query, env, () => list)).summary.ready, false);
  }
  const result = await discoverAdb({}, async (_, args) => {
    if (args[1] === '6401') throw new Error('private error DEMO_ONE');
    return title + usb;
  }, {}, () => commands);
  assert.equal(result.summary.ready, false);
  assert.doesNotMatch(JSON.stringify(result.summary), /DEMO_ONE/);
});

test('CLI uses a synthetic ADB only, preserves mixed notes, withholds locked captures and serials', { skip: process.platform === 'win32' }, t => {
  const root = mkdtempSync(join(tmpdir(), 'ui-review-test-'));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  const adb = join(root, 'mock-adb');
  const cli = fileURLToPath(new URL('../scripts/collector-cli.mjs', import.meta.url));
  const out = join(root, 'capture');
  writeFileSync(adb, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] !== '-P' || args[1] !== '6401') process.exit(1);
const op = args.slice(2).join(' ');
if (op === 'devices -l') console.log('List of devices attached\\nDEMO_ONE device');
else if (op === '-d get-serialno') console.log('DEMO_ONE');
else if (op === '-s DEMO_ONE get-state') console.log('device');
else if (op.includes('dumpsys activity') || op.includes('window policy')) console.log('mKeyguardShowing=true');
else if (op.includes('dumpsys window')) console.log('mCurrentFocus=Window{u0 demo.app/.Main}');
else if (op.includes('dumpsys package')) console.log('versionCode=1 versionName=1');
else if (op.includes('exec-out')) process.exit(5);
else console.log('demo');
`, { mode: 0o700 });
  const common = ['--adb', adb, '--server-port', '6401'];
  const options = { env:localAdbEnv(), encoding:'utf8' };
  const output = execFileSync(process.execPath, [cli, 'discover', ...common], options);
  assert.equal(JSON.parse(output).ready, true);
  assert.doesNotMatch(output, /DEMO_ONE/);
  const capture = [cli, 'capture', ...common, '--package','demo.app','--page','Demo','--state','List','--output',out,'--data-source','mixed'];
  const noNote = spawnSync(process.execPath, capture, options);
  assert.equal(noNote.status, 1);
  assert.equal(existsSync(out), false);
  const run = spawnSync(process.execPath, [...capture, '--data-note', 'Local fixture plus test server results'], options);
  assert.equal(run.status, 2);
  const raw = readFileSync(join(out, 'manifest.json'), 'utf8');
  assert.doesNotMatch(raw + run.stdout + run.stderr, /DEMO_ONE/);
  const m = JSON.parse(raw);
  assert.equal(m.steps.lockState.value, 'locked');
  assert.equal(m.steps.screenshot.status, 'not_attempted');
  assert.equal(m.steps.hierarchy.status, 'not_attempted');
  assert.equal(m.dataNote, 'Local fixture plus test server results');
  assert.equal(m.dataSource, 'mixed');
});
