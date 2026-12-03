'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

const CLIENTS = new Map([['_forever_', 'Forever'], ['_retail_', 'Retail'], ['_classic_', 'Classic'],
  ['_classic_era_', 'Classic Era'], ['forever', 'Unverified'], ['classic', 'Classic'], ['live', 'Retail']]);
const MAX_DIRECTORIES = 2000, MAX_DEPTH = 4;
const key = p => process.platform === 'win32' ? p.toLowerCase() : p;

async function directory(p) {
  try { const s = await fs.lstat(p); return s.isDirectory() && !s.isSymbolicLink(); }
  catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return false; throw e; }
}
async function addonAt(root) {
  const folder = path.join(root, 'Interface', 'AddOns', 'Goalify');
  for (const part of [path.join(root, 'Interface'), path.join(root, 'Interface', 'AddOns'), folder])
    if (!await directory(part)) return { found: false };
  const file = path.join(folder, 'Goalify.toc');
  try {
    const s = await fs.lstat(file);
    if (!s.isFile() || s.isSymbolicLink() || s.size > 64 * 1024) throw new Error('Unsafe or oversized Goalify.toc');
    const text = await fs.readFile(file, 'utf8');
    return { found: true, version: text.match(/^##\s*Version:\s*([0-9A-Za-z.+-]{1,32})\s*$/im)?.[1] || 'unknown',
      interface: text.match(/^##\s*Interface:\s*(\d+)\s*$/im)?.[1] || 'unknown' };
  } catch (e) { if (e.code === 'ENOENT') return { found: false }; throw e; }
}
async function discover(roots) {
  const games = [], errors = [], seen = new Set(); let visited = 0, limited = false;
  for (const selected of roots) {
    try {
      if (typeof selected !== 'string' || !path.isAbsolute(selected) || selected.startsWith('\\\\')) throw new Error('Select a folder on a local drive');
      const root = await fs.realpath(selected), queue = [{ folder: root, depth: 0 }];
      while (queue.length) {
        if (visited >= MAX_DIRECTORIES) { limited = true; break; }
        const { folder, depth } = queue.shift();
        if (seen.has(key(folder))) continue;
        seen.add(key(folder)); visited++;
        try {
          if (!await directory(folder)) continue;
          const client = CLIENTS.get(path.basename(folder).toLowerCase());
          const hasWtf = await directory(path.join(folder, 'WTF'));
          const addon = client || hasWtf ? await addonAt(folder) : null;
          if ((client || addon?.found) && hasWtf) {
            const info = addon || await addonAt(folder);
            const supported = client === 'Forever' && (!info.found || info.interface === '16001');
            games.push({ path: folder, client: client || 'Unverified', addon: info, supported,
              reason: supported ? 'Forever observations only' : 'Uploads blocked: this client is not verified as supported WoW Forever.' });
            continue;
          }
          if (depth < MAX_DEPTH) {
            let entries = 0;
            for await (const entry of await fs.opendir(folder)) {
              if (++entries > 10000 || visited + queue.length >= MAX_DIRECTORIES) { limited = true; break; }
              if (entry.isDirectory() && !entry.isSymbolicLink() && !['node_modules', '.git', 'WTF', 'Data', 'Cache'].includes(entry.name))
                queue.push({ folder: path.join(folder, entry.name), depth: depth + 1 });
            }
          }
        } catch (e) { errors.push(`${folder}: ${e.message}`); }
      }
    } catch (e) { errors.push(`${selected}: ${e.message}`); }
  }
  if (limited) errors.push(`Search reached its ${MAX_DIRECTORIES}-directory or 10000-entry limit. Choose a more specific WoW parent folder.`);
  return { games, errors: errors.slice(0, 20), visited, maxDepth: MAX_DEPTH };
}
module.exports = { discover, addonAt, key };
