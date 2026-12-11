#!/usr/bin/env node
// Creates the .env that `docker compose up` needs for running OMNI on this computer
// and trying it from a phone on the same Wi-Fi.
//
//   npm run setup:local                      first run: detect this computer's Wi-Fi/LAN address
//   npm run setup:local -- --ip 192.168.1.20 set the address (on an existing .env, only the
//                                            addresses change; passwords and secrets are kept)
//   npm run setup:local -- --force           start over with new secrets. Only on a fresh install:
//                                            an existing database keeps its old password
//
// No dependencies; works the same on Windows, macOS and Linux.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env');
const args = process.argv.slice(2);
const force = args.includes('--force');
const ipArg = args.includes('--ip') ? args[args.indexOf('--ip') + 1] : undefined;

/** Hex only: these values end up inside a database URL and a YAML file, where / + = can break things. */
const secret = () => randomBytes(32).toString('hex');

const VIRTUAL = /vethernet|wsl|docker|virtualbox|vmware|hyper-v|loopback|tailscale|zerotier|utun|bridge|veth|vbox|br-/i;
function lanAddresses() {
  const found = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const priv = /^192\.168\./.test(a.address) ? 0 : /^10\./.test(a.address) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a.address) ? 2 : 3;
      found.push({ name, address: a.address, rank: priv + (VIRTUAL.test(name) ? 10 : 0) });
    }
  }
  return found.sort((a, b) => a.rank - b.rank);
}

const addressValues = (ip) => ({
  PUBLIC_URL: `http://${ip}:4000`,
  WEB_URL: `http://${ip}:8081`,
  LIVEKIT_PUBLIC_URL: `ws://${ip}:7880`,
  LIVEKIT_NODE_IP: ip,
  LIVEKIT_USE_EXTERNAL_IP: 'false',
});
const isIPv4 = (v) => /^\d{1,3}(\.\d{1,3}){3}$/.test(v ?? '');

/** Replaces KEY=... lines in `text`, appending keys that aren't there yet. */
function fill(text, values) {
  const seen = new Set();
  const lines = text.split(/\r?\n/).map((line) => {
    const m = /^([A-Z0-9_]+)=/.exec(line);
    if (!m || !(m[1] in values)) return line;
    seen.add(m[1]);
    return `${m[1]}=${values[m[1]]}`;
  });
  for (const [k, v] of Object.entries(values)) if (!seen.has(k)) lines.push(`${k}=${v}`);
  return lines.join('\n');
}

if (existsSync(envPath) && !force) {
  if (!ipArg) {
    console.log('.env already exists, so nothing was changed. To change the address: npm run setup:local -- --ip <address>');
    process.exit(0);
  }
  if (!isIPv4(ipArg)) {
    console.error(`"${ipArg}" doesn't look like an IPv4 address.`);
    process.exit(1);
  }
  writeFileSync(envPath, fill(readFileSync(envPath, 'utf8'), addressValues(ipArg)));
  console.log(`Updated the addresses in .env to ${ipArg} (passwords and secrets unchanged).`);
  console.log('Apply it with: docker compose up -d');
  process.exit(0);
}

let ip = ipArg;
if (!ip) {
  const candidates = lanAddresses();
  if (!candidates.length) {
    console.error('Could not find a network address. Connect to Wi-Fi, or pass one: npm run setup:local -- --ip 192.168.1.20');
    process.exit(1);
  }
  ip = candidates[0].address;
  if (candidates.length > 1) {
    console.log(`Network addresses found: ${candidates.map((c) => `${c.address} (${c.name})`).join(', ')}`);
    console.log(`Using ${ip}. If your phone can't connect, rerun with: npm run setup:local -- --ip <the right one>`);
  }
}
if (!isIPv4(ip)) {
  console.error(`"${ip}" doesn't look like an IPv4 address.`);
  process.exit(1);
}

const values = {
  POSTGRES_PASSWORD: secret(),
  JWT_SECRET: secret(),
  MEDIA_SECRET: secret(),
  LIVEKIT_API_KEY: 'omni',
  LIVEKIT_API_SECRET: secret(),
  ...addressValues(ip),
};
// Start from .env.example so every documented setting is present, then fill in ours.
writeFileSync(envPath, fill(readFileSync(path.join(root, '.env.example'), 'utf8'), values));

console.log(`Wrote .env for ${ip}.`);
console.log('Next: docker compose up -d --build');
console.log(`Then check http://${ip}:4000/health shows "ok":true.`);
