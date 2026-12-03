'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { discover } = require('../lib/gameDiscovery');
const { readProfile, prepareMigration, validate } = require('../lib/profileMigration');

test('selected parents discover multiple clients, deduplicate overlaps and block copied Retail addons', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'goalify-discovery-'));
  try {
    for (const [relative, version] of [[path.join('DiskC', 'WoW', '_forever_'), '0.41.3'],
      [path.join('DiskD', 'WoW', '_forever_'), '0.41.1'], [path.join('DiskD', 'WoW', '_retail_'), '0.41.3']]) {
      const game = path.join(base, relative), addon = path.join(game, 'Interface', 'AddOns', 'Goalify');
      await fs.mkdir(addon, { recursive: true }); await fs.mkdir(path.join(game, 'WTF'));
      await fs.writeFile(path.join(addon, 'Goalify.toc'), `## Interface: 16001\n## Version: ${version}\n`);
    }
    const parent = path.join(base, 'DiskC'), child = path.join(parent, 'WoW', '_forever_');
    const scan = await discover([parent, path.join(base, 'DiskD'), child]);
    assert.equal(scan.games.length, 3);
    assert.equal(scan.games.filter(g => g.supported).length, 2);
    assert.equal(scan.games.find(g => g.client === 'Retail').supported, false);
    assert.equal(scan.games.find(g => g.path === child).addon.version, '0.41.3');
    assert.deepEqual(scan.errors, []);
    const invalid = await discover([path.join(base, 'missing')]);
    assert.equal(invalid.games.length, 0); assert.match(invalid.errors[0], /ENOENT/);
    assert.match((await discover(['\\\\untrusted\\share'])).errors[0], /local drive/);
  } finally { await fs.rm(base, { recursive: true, force: true }); }
});

test('migration preserves consent, credit, cursors and the exact retained batch, but starts paused', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'goalify-migration-'));
  try {
    const id = '00000000-0000-4000-8000-000000000001', account = crypto.createHash('sha256').update('account').digest('hex');
    const pending = { payload: { schema: 1, interface: 16001, batch_id: crypto.randomUUID(),
      addon_version: '0.41.1', companion_version: '0.1.6', locale: 'enUS',
      vendors: [{ npc_id: 10, item_id: 20, locations: [{ map_id: 1, zone: 'Town' }] }], loot: [], trainers: [] },
      count: 1, next: { watermark: 250, partialTime: null, partialHashes: [] }, remaining: 0, attempted: true };
    const data = { root: path.join(base, '_forever_'), install_id: id, encrypted_token: Buffer.from('old').toString('base64'),
      sendMode: 'manual', stopped: false, accounts: { [account]: { consent: true, approved: true, watermark: 200,
        partialTime: 201, partialHashes: ['b'.repeat(64)], lastSync: '2026-11-20T00:00:00Z', pending } } };
    const file = path.join(base, 'earlier.json'), destination = path.join(base, 'store.json');
    await fs.writeFile(file, JSON.stringify(data));
    const source = await readProfile(file, destination);
    let profileCalls = 0;
    const storage = { isEncryptionAvailable: () => true, decryptString: () => 'a'.repeat(43),
      encryptString: token => { assert.equal(token, 'a'.repeat(43)); return Buffer.from('new'); } };
    const api = { profile: async token => { profileCalls++; assert.equal(token, 'a'.repeat(43)); return { install_id: id, display_name: 'SyntheticCredit' }; } };
    const migrated = await prepareMigration(source, { accounts: {} }, storage, api);
    assert.equal(profileCalls, 1);
    assert.deepEqual(migrated.accounts, data.accounts);
    assert.equal(JSON.stringify(migrated.accounts[account].pending.payload), JSON.stringify(pending.payload));
    assert.equal(migrated.root, data.root); assert.equal(migrated.creditName, 'SyntheticCredit');
    assert.equal(migrated.install_id, id); assert.equal(migrated.encrypted_token, Buffer.from('new').toString('base64'));
    assert.equal(migrated.stopped, true); assert.equal(migrated.setupComplete, false);
    assert.equal(migrated.migration.priorStopped, false);
    assert.equal(await fs.readFile(file, 'utf8'), JSON.stringify(data), 'source settings are never changed');
    await assert.rejects(prepareMigration(source, { encrypted_token: 'existing', accounts: {} }, storage, api), /overwrite/);
    await assert.rejects(prepareMigration(source, { accounts: {} }, { ...storage, decryptString() { throw Error('locked'); } }, api), /unlock/);
    await assert.rejects(prepareMigration(source, { accounts: {} }, storage,
      { profile: async () => ({ install_id: crypto.randomUUID(), display_name: null }) }), /does not match/);
    await assert.rejects(readProfile(file, file), /this installation/);
    const unsafe = structuredClone(data);
    unsafe.accounts[account].pending.payload.vendors[0].character_name = 'Do not export';
    assert.throws(() => validate(unsafe), /private observation/);
    unsafe.accounts[account].pending.payload = { ...pending.payload, interface: 120000 };
    assert.throws(() => validate(unsafe), /Unsupported retained batch/);
  } finally { await fs.rm(base, { recursive: true, force: true }); }
});

