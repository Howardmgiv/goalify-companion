'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const MAX_CONFIG = 16 * 1024 * 1024;
const FIELDS = {
  vendors: ['npc_id', 'npc_name', 'item_id', 'item_name', 'pack_size', 'pack_copper', 'extended_cost', 'available', 'icon_id', 'last_seen', 'build', 'locations'],
  loot: ['npc_id', 'npc_name', 'item_id', 'method', 'sightings', 'icon_id', 'last_seen', 'build', 'locations'],
  trainers: ['npc_id', 'npc_name', 'profession', 'faction', 'last_seen', 'build', 'locations'],
  services: ['npc_id', 'npc_name', 'category', 'value', 'detail', 'faction', 'last_seen', 'build', 'locations'],
  directions: ['poi_id', 'name', 'reporter_npc', 'reporter_name', 'service', 'detail', 'last_seen', 'build', 'locations'],
  training: ['npc_id', 'npc_name', 'name', 'rank', 'cost', 'spell_id', 'required_level', 'last_seen', 'locations'],
  flights: ['node_id', 'name', 'last_seen', 'build', 'locations'],
};
function cursor(state) {
  if (!object(state) || state.watermark != null && (!Number.isSafeInteger(state.watermark) || state.watermark < 0) ||
      state.partialTime != null && (!Number.isSafeInteger(state.partialTime) || state.partialTime < 0) ||
      state.partialHashes != null && (!Array.isArray(state.partialHashes) ||
        state.partialHashes.some(h => typeof h !== 'string' || !/^[a-f0-9]{64}$/.test(h))))
    throw new Error('Invalid earlier upload cursor');
  if (state.sourceBackfill != null) cursor(state.sourceBackfill);
}
function pendingBatch(pending) {
  const envelope = new Set(['schema', 'batch_id', 'addon_version', 'companion_version', 'interface', 'locale', ...Object.keys(FIELDS)]);
  for (const field of Object.keys(pending.payload)) if (!envelope.has(field)) throw new Error('Retained batch contains an unsupported field');
  let count = 0;
  for (const [type, allowed] of Object.entries(FIELDS)) {
    const rows = pending.payload[type];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) throw new Error('Invalid retained observations');
    count += rows.length;
    for (const row of rows) {
      if (!object(row) || Object.keys(row).some(k => !allowed.includes(k)) ||
          !Array.isArray(row.locations) || row.locations.some(l => !object(l) ||
            Object.keys(l).some(k => !['map_id', 'zone', 'x', 'y'].includes(k))))
        throw new Error('Retained batch contains unsupported or private observation fields');
    }
  }
  if (count !== pending.count) throw new Error('Retained batch count does not match its observations');
  cursor(pending.next);
  if (Object.keys(pending.next).some(k => !['watermark', 'partialTime', 'partialHashes', 'sourceVersion', 'sourceBackfill'].includes(k)))
    throw new Error('Unsupported retained cursor fields');
}

function validate(data) {
  if (!object(data) || (data.root != null && (typeof data.root !== 'string' || !path.isAbsolute(data.root) || data.root.startsWith('\\\\'))))
    throw new Error('Invalid earlier settings or WoW folder');
  if (data.roots != null && (!Array.isArray(data.roots) || data.roots.length > 20 ||
      data.roots.some(p => typeof p !== 'string' || !path.isAbsolute(p) || p.startsWith('\\\\')))) throw new Error('Invalid earlier folder selections');
  if (data.install_id != null && !UUID.test(data.install_id)) throw new Error('Invalid earlier install identity');
  if (data.encrypted_token != null && (typeof data.encrypted_token !== 'string' ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data.encrypted_token) || data.encrypted_token.length > 16384))
    throw new Error('Invalid encrypted credential');
  if (!!data.install_id !== !!data.encrypted_token) throw new Error('Earlier install identity and credential must both be present');
  if (data.stopped != null && typeof data.stopped !== 'boolean') throw new Error('Invalid sharing pause preference');
  if (data.sendMode != null && !['auto', 'manual'].includes(data.sendMode)) throw new Error('Invalid sending preference');
  if (!object(data.accounts)) throw new Error('Invalid earlier account settings');
  for (const [id, state] of Object.entries(data.accounts)) {
    if (!/^[a-f0-9]{64}$/.test(id) || !object(state) ||
        (state.consent != null && typeof state.consent !== 'boolean') ||
        (state.watermark != null && (!Number.isSafeInteger(state.watermark) || state.watermark < 0)))
      throw new Error('Invalid earlier account consent or cursor');
    if (Object.keys(state).some(k => !['consent', 'approved', 'watermark', 'partialTime', 'partialHashes', 'lastSync',
      'pending', 'sourceVersion', 'sourceBackfill', 'batchLimit'].includes(k))) throw new Error('Unsupported earlier account settings');
    cursor(state);
    if (state.pending && (!object(state.pending) || !object(state.pending.payload) ||
        state.pending.payload.schema !== 1 || state.pending.payload.interface !== 16001 ||
        !UUID.test(state.pending.payload.batch_id) || !object(state.pending.next) ||
        !Number.isSafeInteger(state.pending.count) || state.pending.count < 1 ||
        state.pending.count > 5000 || Buffer.byteLength(JSON.stringify(state.pending.payload)) > 2 * 1024 * 1024))
      throw new Error('Unsupported retained batch; do not remove the earlier installation');
    if (state.pending) pendingBatch(state.pending);
  }
  return data;
}
async function readProfile(file, destination) {
  const actual = await fs.realpath(file);
  if (path.resolve(actual).toLowerCase() === path.resolve(destination).toLowerCase())
    throw new Error('These are this installation’s settings, not an earlier installation');
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_CONFIG) throw new Error('Unsafe or oversized settings file');
  const raw = await fs.readFile(actual, 'utf8');
  if (Buffer.byteLength(raw) > MAX_CONFIG) throw new Error('Settings file exceeds the size limit');
  const data = validate(JSON.parse(raw));
  return { file: actual, digest: crypto.createHash('sha256').update(raw).digest('hex'), data };
}
async function prepareMigration(source, current, safeStorage, api) {
  if (current.encrypted_token || Object.values(current.accounts || {}).some(a => a.consent || a.pending || a.watermark))
    throw new Error('This installation already has sharing history. Migration will not overwrite or merge separate install identities.');
  const data = validate(source.data);
  let encrypted = null, creditName = data.creditName ?? null;
  if (data.encrypted_token) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage unavailable; migration was not applied');
    let token;
    try { token = safeStorage.decryptString(Buffer.from(data.encrypted_token, 'base64')); }
    catch { throw new Error('Cannot unlock the earlier credential. Keep the earlier app and settings intact.'); }
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Earlier credential format is unsupported');
    const profile = await api.profile(token);
    if (profile.install_id !== data.install_id) throw new Error('Service identity does not match the earlier settings');
    creditName = profile.display_name;
    encrypted = safeStorage.encryptString(token).toString('base64');
  }
  return { root: data.root ?? null, roots: data.roots, install_id: data.install_id ?? null,
    encrypted_token: encrypted, stopped: true, sendMode: data.sendMode || 'manual',
    accounts: structuredClone(data.accounts), creditName, setupComplete: false,
    migration: { source: source.file, digest: source.digest, priorStopped: data.stopped === true,
      verified: true, awaitingSetup: true } };
}
module.exports = { readProfile, prepareMigration, validate };
