// Select a local ADB server without scanning ports or confusing adb forward with a server.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const validPort = s => /^\d{1,5}$/.test(s) && +s >= 1 && +s <= 65535;
const validSerial = s => /^[a-zA-Z0-9._:][a-zA-Z0-9._:-]{0,159}$/.test(s);
const tcpPort = s => s?.match(/^tcp:(?:(?:localhost|127\.0\.0\.1|\[::1\]):)?(\d+)$/i)?.[1];

// Keep the command scoped to this computer even when the caller has configured remote ADB.
export function localAdbEnv(env = process.env) {
  const safe = { ...env };
  for (const k of ['ADB_SERVER_SOCKET','ANDROID_ADB_SERVER_ADDRESS','ANDROID_ADB_SERVER_PORT','ADB_SERVER_PORT','ANDROID_SERIAL']) delete safe[k];
  return safe;
}

async function serverCommands() {
  if (!['linux','darwin'].includes(process.platform)) return '';
  const read = async (cmd, args) => (await execute(cmd, args, { timeout: 2500, maxBuffer: 256 * 1024 })).stdout;
  try {
    const pids = (await read('pgrep', ['-x','adb'])).trim().split(/\s+/).filter(pid => /^\d+$/.test(pid));
    return pids.length ? await read('ps', ['-ww','-p',pids.join(','),'-o','command=']) : '';
  } catch { return ''; } // Process listing unavailable. Use local configuration or the default.
}

export function serverPorts(explicit, env, commands) {
  if (explicit !== undefined) {
    if (!validPort(explicit)) throw new Error('Invalid ADB server port.');
    return [String(+explicit)];
  }
  const socket = env.ADB_SERVER_SOCKET;
  const address = env.ANDROID_ADB_SERVER_ADDRESS;
  if ((socket && !tcpPort(socket)) || (address && !/^(localhost|127\.0\.0\.1|::1|\[::1\])$/i.test(address))) {
    throw new Error('Only local TCP ADB servers are supported. Specify a local --server-port.');
  }
  const configured = tcpPort(socket) || env.ANDROID_ADB_SERVER_PORT || env.ADB_SERVER_PORT;
  if (configured && !validPort(configured)) throw new Error('Invalid configured ADB port.');
  const ports = new Set();
  for (const line of commands.split('\n')) {
    if (!/(?:^|\s)(?:fork-server|nodaemon)\s+server(?:\s|$)/.test(line)) continue;
    const listener = line.match(/(?:^|\s)-L\s+(\S+)/)?.[1];
    const p = listener ? tcpPort(listener) : line.match(/(?:^|\s)-P\s+(\d+)(?:\s|$)/)?.[1] || '5037';
    if (validPort(p)) ports.add(String(+p));
  }
  // Do not start a competing daemon if a custom server is already running.
  if (!ports.size) ports.add(String(+(configured || 5037)));
  return [...ports];
}

async function adbQuery(bin, args) {
  const result = await execute(bin, args, { env: localAdbEnv(), timeout: 6000, maxBuffer: 256 * 1024, windowsHide: true });
  return result.stdout;
}

export async function discoverAdb(options, query = adbQuery, env = process.env, list = serverCommands) {
  if (options.serial !== undefined && !validSerial(options.serial)) throw new Error('Invalid device serial.');
  const explicit = options['server-port'];
  const ports = serverPorts(explicit, env, explicit === undefined ? await list() : '');
  const servers = [], devices = [];
  const call = (port,...args) => query(options.adb, ['-P', port, ...args]);
  for (const port of ports) {
    try {
      const lines = (await call(port, 'devices', '-l')).trim().split(/\r?\n/);
      if (lines.shift()?.trim() !== 'List of devices attached') throw new Error();
      const states = [];
      for (const line of lines.filter(s => s.trim())) {
        const [serial, raw] = line.trim().split(/\s+/);
        if (!raw) throw new Error();
        const state = ['device','offline','unauthorized'].includes(raw) ? raw : 'unavailable';
        states.push(state);
        devices.push({ serial, port, state });
      }
      servers.push({ port, states });
    } catch (e) {
      if (e.code === 'ENOENT') throw new Error('ADB executable not found. Supply --adb PATH.');
      servers.push({ port, unavailable: true });
    }
  }
  // Only summary is safe to print; target is used in memory for the scoped capture.
  const blocked = reason => ({ summary: { ready: false, servers, reason } });
  if (servers.some(s => s.unavailable)) return blocked('Cannot verify all local servers. Check ADB or specify --server-port.');
  const matches = devices.filter(d => !options.serial || d.serial === options.serial);
  if (!matches.length) return blocked(options.serial ? 'Specified device not found.' : 'No device detected. Check USB debugging, the cable and the local ADB server port.');
  if (matches.length > 1) return blocked('Multiple devices or servers. Select --server-port and --serial explicitly.');
  const target = matches[0];
  if (target.state !== 'device') return blocked('Device is not ready. Check the USB connection and debugging authorization.');
  if (!validSerial(target.serial)) return blocked('No usable device identifier. Check USB permissions.');
  if (!options.serial) {
    if (env.ANDROID_SERIAL && env.ANDROID_SERIAL !== target.serial) return blocked('Configured Android target differs. Confirm --serial explicitly.');
    if (/^emulator-|:|_adb-tls/i.test(target.serial)) return blocked('Automatic selection requires a USB phone.');
    // Some ADB builds omit usb: in devices -l. Ask this server for its sole USB transport.
    try {
      if ((await call(target.port,'-d','get-serialno')).trim() !== target.serial) return blocked('USB target changed or is ambiguous.');
    } catch { return blocked('Cannot verify a unique USB device. Check the cable and authorization.'); }
  }
  return { summary: { ready: true, servers, selectedPort: target.port, selection: options.serial ? 'explicit' : 'usb' }, target };
}
