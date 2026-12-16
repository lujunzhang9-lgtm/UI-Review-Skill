#!/usr/bin/env node
// Read-only, device-scoped capture for a single Android screen. Evidence stays local.
import { discoverAdb, localAdbEnv } from './adb-discovery.mjs';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const usage = `Usage: node scripts/collector-cli.mjs discover [--adb PATH] [--server-port PORT] [--serial SERIAL]
       node scripts/collector-cli.mjs capture [--adb PATH] [--server-port PORT] [--serial SERIAL] --package PACKAGE --output NEW_DIRECTORY --page PAGE --state STATE --data-source real|simulated|mixed|unknown [--data-note DESCRIPTION]
Mixed data requires a short --data-note describing the sample groups without private details.
Discover local ADB servers and check for one authorized USB phone without printing serial numbers.
Use --server-port and --serial to select an explicit target. Default executable: adb on PATH.
Capture a full Android screen and UI hierarchy locally; this does not measure or approve a UI.`;

function parseArgs(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return null;
  const command = args.shift();
  if (!['discover','capture'].includes(command)) throw new Error('Expected discover or capture command.');
  const out = { command };
  const required = command === 'capture' ? ['package', 'output', 'page', 'state', 'data-source'] : [];
  const allowed = new Set(['adb', 'server-port', 'serial', ...required]);
  if (command === 'capture') allowed.add('data-note');
  while (args.length) {
    const option = args.shift();
    if (!option?.startsWith('--') || !allowed.has(option.slice(2)) || !args.length || args[0].startsWith('--')) throw new Error('Invalid option or missing value.');
    const key = option.slice(2);
    if (Object.hasOwn(out, key)) throw new Error(`Duplicate option: --${key}`);
    out[key] = args.shift();
  }
  for (const key of required) if (!out[key]) throw new Error(`Missing required option: --${key}`);
  out.adb ??= 'adb';
  if (!out.adb) throw new Error('Invalid ADB path.');
  if (command === 'discover') return out;
  if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(out.package)) throw new Error('Invalid Android package.');
  if (!['real', 'simulated', 'mixed', 'unknown'].includes(out['data-source'])) throw new Error('Invalid data source.');
  const note = out['data-note'];
  if (out['data-source'] === 'mixed' && !note?.trim()) throw new Error('Mixed data requires --data-note describing real and simulated groups.');
  if (note !== undefined) {
    if (!note.trim() || note.length > 300 || /[\x00-\x1f]/.test(note)) throw new Error('Invalid data note (use 1-300 characters on a single line).');
    out['data-note'] = note.trim();
  }
  for (const key of ['page', 'state']) if (out[key].length > 160 || /[\x00-\x1f]/.test(out[key])) throw new Error(`Invalid ${key}.`);
  return out;
}
const now = () => new Date().toISOString();
const hash = data => createHash('sha256').update(data).digest('hex');
function focusValue(output) {
  const text = output.toString('utf8');
  // Keep only the focused component; do not persist full dumpsys output with possible intent data.
  const line = text.split('\n').find(line => /mCurrentFocus|mFocusedApp/.test(line));
  return line?.match(/\b([a-zA-Z][\w]*(?:\.[\w]+)+\/[\w.$]+)/)?.[1] ?? null;
}
function versionValue(output) {
  const text = output.toString('utf8');
  const versionCode = text.match(/\bversionCode=(\d+)/)?.[1] ?? null;
  const versionName = text.match(/\bversionName=([^\s]+)/)?.[1] ?? null;
  return versionCode || versionName ? { versionCode, versionName } : null;
}
function screenLock(output) {
  const text = output.toString('utf8');
  // Only explicit keyguard/lock-screen fields count. Conflicting values fail closed.
  const states = [...text.matchAll(/\b(mShowingLockscreen|mDreamingLockscreen|mKeyguardShowing|isKeyguardShowing|KeyguardShowing|isStatusBarKeyguard)\s*[=:]\s*(true|false)\b/gi)];
  if (states.some(m => m[2].toLowerCase() === 'true')) return 'locked';
  // Not dreaming alone does not establish that the screen is unlocked.
  return states.some(m => m[1].toLowerCase() !== 'mdreaminglockscreen' && m[2].toLowerCase() === 'false') ? 'unlocked' : 'unknown';
}
function windowPolicyLock(output) {
  const text = output.toString('utf8');
  const start = text.indexOf('KeyguardServiceDelegate');
  if (start < 0) return screenLock(output);
  // Limit the generic "showing" key to the delegate section; similarly named
  // keys elsewhere in dumpsys do not establish device unlock state.
  const section = text.slice(start).split(/\n\s{0,4}(?:Looper state:|WindowOrientationListener|mDexKeyguard)/)[0];
  const showing = section.match(/^\s+showing=(true|false)\s*$/m)?.[1];
  const monitor = section.match(/^\s+mIsShowing=(true|false)\s*$/m)?.[1];
  const screen = section.match(/^\s+screenState=(\S+)/m)?.[1];
  const interactive = section.match(/^\s+interactiveState=(\S+)/m)?.[1];
  if (showing === 'true' || monitor === 'true' || (screen && screen !== 'SCREEN_STATE_ON') || (interactive && interactive !== 'INTERACTIVE_STATE_AWAKE')) return 'locked';
  return showing === 'false' && monitor === 'false' && screen === 'SCREEN_STATE_ON' && interactive === 'INTERACTIVE_STATE_AWAKE' ? 'unlocked' : 'unknown';
}
function validPng(buffer) {
  return buffer.length >= 24 && buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && buffer.toString('ascii', 12, 16) === 'IHDR' && buffer.readUInt32BE(16) > 0 && buffer.readUInt32BE(20) > 0;
}
function xmlValue(buffer) {
  const text = buffer.toString('utf8');
  const begin = text.indexOf('<?xml');
  const end = text.lastIndexOf('</hierarchy>');
  if (begin < 0 || end < begin) throw new Error('UI hierarchy missing or invalid.');
  return Buffer.from(text.slice(begin, end + '</hierarchy>'.length), 'utf8');
}
async function main() {
  let options;
  try { options = parseArgs(process.argv.slice(2)); } catch (e) { console.error(`${e.message}\n${usage}`); process.exitCode = 1; return; }
  if (!options) { console.log(usage); return; }
  let discovery;
  try { discovery = await discoverAdb(options); }
  catch (e) { console.error(e.message); process.exitCode = 1; return; }
  if (options.command === 'discover' || !discovery.target) {
    console.log(JSON.stringify(discovery.summary, null, 2));
    if (!discovery.target) process.exitCode = 2;
    return;
  }
  const { port, serial } = discovery.target;
  const output = resolve(options.output);
  // A newly created private directory avoids overwriting previous evidence.
  try { await mkdir(output, { mode: 0o700 }); } catch (e) { console.error(`Cannot create new output directory (${e.code || 'error'}).`); process.exitCode = 1; return; }
  const manifest = { schemaVersion: 1, startedAt: now(), finishedAt: null, source: 'android-adb', page: options.page, state: options.state, dataSource: options['data-source'], package: options.package, steps: {}, consistency: 'not_verified', coverage: 'not_checked', notes: ['Evidence is private local data; a screenshot alone does not verify a UI state or pass a check.', 'UI hierarchy may contain visible private text.'] };
  if (options['data-note']) manifest.dataNote = options['data-note'];
  const command = async (...args) => {
    const r = await execute(options.adb, ['-P', port, '-s', serial, ...args], { env: localAdbEnv(), encoding: 'buffer', maxBuffer: 40 * 1024 * 1024, timeout: 20000, windowsHide: true });
    return r.stdout;
  };
  const step = async (name, action) => {
    const start = now();
    try { const result = await action(); manifest.steps[name] = { status: 'ok', startedAt: start, finishedAt: now(), ...result }; return result; }
    catch (error) { manifest.steps[name] = { status: 'failed', startedAt: start, finishedAt: now(), reason: error.killed ? 'ADB command timed out.' : (error.code === 'ENOENT' ? 'ADB executable not found.' : 'Command or data unavailable.') }; return null; }
  };
  const device = await step('device', async () => { const state = (await command('get-state')).toString('utf8').trim(); if (state !== 'device') throw new Error('Device unavailable'); return { state }; });
  if (device) {
    await step('model', async () => ({ value: (await command('shell', 'getprop', 'ro.product.model')).toString('utf8').trim() || 'unknown' }));
    await step('displaySize', async () => ({ value: (await command('shell', 'wm', 'size')).toString('utf8').trim() }));
    await step('density', async () => ({ value: (await command('shell', 'wm', 'density')).toString('utf8').trim() }));
    await step('fontScale', async () => ({ value: (await command('shell', 'settings', 'get', 'system', 'font_scale')).toString('utf8').trim() || 'unknown' }));
    await step('packageVersion', async () => { const version = versionValue(await command('shell', 'dumpsys', 'package', options.package)); if (!version) throw new Error('Version unavailable'); return version; });
    // Require agreement from activity keyguard and window policy; never persist
    // their full output, which may contain intents and other private details.
    const readLock = async () => {
      const activity = screenLock(await command('shell', 'dumpsys', 'activity', 'activities'));
      const policy = windowPolicyLock(await command('shell', 'dumpsys', 'window', 'policy'));
      return { value: activity === 'locked' || policy === 'locked' ? 'locked' : activity === 'unlocked' && policy === 'unlocked' ? 'unlocked' : 'unknown', activity, policy };
    };
    const lock = await step('lockState', readLock);
    const before = await step('foregroundBefore', async () => { const component = focusValue(await command('shell', 'dumpsys', 'window')); if (!component) throw new Error('Focus unavailable'); return { component }; });
    const captureGate = (lockResult, focusResult) => {
      if (!lockResult || lockResult.value === 'unknown') return 'Lock state not verified; capture withheld.';
      if (lockResult.value === 'locked') return 'Device locked; capture withheld.';
      if (!focusResult) return 'Foreground window unavailable; capture withheld.';
      if (!focusResult.component.startsWith(`${options.package}/`)) return 'Foreground is not the requested app; capture withheld.';
      return null;
    };
    const reasonBefore = captureGate(lock, before);
    if (reasonBefore) {
      manifest.steps.screenshot = { status: 'not_attempted', reason: reasonBefore };
      manifest.steps.hierarchy = { status: 'not_attempted', reason: reasonBefore };
    } else {
      await step('screenshot', async () => { const data = await command('exec-out', 'screencap', '-p'); if (!validPng(data)) throw new Error('Invalid screenshot'); await writeFile(`${output}/screen.png`, data, { mode: 0o600, flag: 'wx' }); return { file: 'screen.png', sha256: hash(data) }; });
      // Re-check immediately before the second capture. Each capture still has an
      // unavoidable race with user actions; matching windows do not prove stable state.
      const lockAgain = await step('lockBeforeHierarchy', readLock);
      const focusAgain = await step('foregroundBeforeHierarchy', async () => { const component = focusValue(await command('shell', 'dumpsys', 'window')); if (!component) throw new Error('Focus unavailable'); return { component }; });
      const hierarchyReason = captureGate(lockAgain, focusAgain);
      if (hierarchyReason) manifest.steps.hierarchy = { status: 'not_attempted', reason: hierarchyReason };
      else await step('hierarchy', async () => { const data = xmlValue(await command('exec-out', 'uiautomator', 'dump', '/dev/stdout')); await writeFile(`${output}/hierarchy.xml`, data, { mode: 0o600, flag: 'wx' }); return { file: 'hierarchy.xml', sha256: hash(data) }; });
    }
    const after = await step('foregroundAfter', async () => { const component = focusValue(await command('shell', 'dumpsys', 'window')); if (!component) throw new Error('Focus unavailable'); return { component }; });
    const during = manifest.steps.foregroundBeforeHierarchy?.component;
    if (before && after && during) manifest.consistency = before.component === after.component && before.component === during ? 'same_window_state_unverified' : 'window_changed';
    else if (before && after && before.component !== after.component) manifest.consistency = 'window_changed';
    if (manifest.steps.lockState?.value === 'locked') manifest.notes.push('Device appears locked; capture cannot establish the requested app state.');
    if (before && !before.component.startsWith(`${options.package}/`)) manifest.notes.push('Foreground component does not match the requested app package.');
    if (manifest.consistency === 'same_window_state_unverified') manifest.notes.push('The same foreground window before and after capture does not prove the page state was stable.');
  } else {
    for (const name of ['model','displaySize','density','fontScale','packageVersion','lockState','foregroundBefore','screenshot','hierarchy','foregroundAfter']) manifest.steps[name] = { status: 'not_attempted', reason: 'Device unavailable.' };
  }
  manifest.finishedAt = now();
  manifest.result = Object.values(manifest.steps).every(s => s.status === 'ok') && manifest.consistency === 'same_window_state_unverified' && manifest.steps.lockState?.value === 'unlocked' && manifest.steps.foregroundBefore?.component?.startsWith(`${options.package}/`) ? 'captured_state_unverified' : 'partial';
  try { await writeFile(`${output}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600, flag: 'wx' }); }
  catch { console.error('Cannot write manifest; inspect the private output directory.'); process.exitCode = 1; return; }
  console.log(JSON.stringify({ result: manifest.result, manifest: `${output}/manifest.json`, consistency: manifest.consistency, failedSteps: Object.entries(manifest.steps).filter(([,v]) => v.status !== 'ok').map(([k]) => k) }, null, 2));
  if (manifest.result === 'partial') process.exitCode = 2;
}
await main();
