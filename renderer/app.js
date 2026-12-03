'use strict';
const $ = id => document.getElementById(id);
const AUTO_EVERY = 10 * 60 * 1000, CARD_LIMIT = 100;
let selected = null, busy = false, mode = 'auto', setupStep = 1, setupComplete = true;
const message = text => { $('message').textContent = text; };
const clean = e => String(e.message || e).replace(/^Error invoking remote method '[^']+': Error: /, '');
async function action(fn) {
  if (busy) return; busy = true;
  try { await fn(); } catch (e) { message(clean(e)); }
  finally { busy = false; }
}
function clearPreview() { selected = null; $('preview-section').hidden = true; $('preview').textContent = ''; $('preview-cards').replaceChildren(); }
const el = (tag, text, className) => { const n = document.createElement(tag); if (text != null) n.textContent = String(text); if (className) n.className = className; return n; };
const money = c => { if (!Number.isInteger(c) || c < 0) return ''; const g = Math.floor(c / 10000), s = Math.floor(c / 100) % 100, k = c % 100; return [g && `${g}g`, s && `${s}s`, (k || (!g && !s)) && `${k}c`].filter(Boolean).join(' '); };
const where = r => (Array.isArray(r.locations) ? r.locations : []).slice(0, 3).map(l => `${l.zone || `map ${l.map_id}`}${Number.isFinite(l.x) ? ` ${l.x}, ${l.y}` : ''}`).join('; ');
const npc = r => `${r.npc_name || 'Unnamed NPC'} (NPC ${r.npc_id})`;
// Plain-language cards built with textContent only; the raw JSON stays available below them.
function renderCards(payload) {
  const groups = [
    ['Vendors', payload.vendors, r => [`${r.item_name || `Item ${r.item_id}`}${r.pack_size > 1 ? ` x${r.pack_size}` : ''} for ${money(r.pack_copper)}${r.extended_cost ? ' + other currency' : ''}`, `Sold by ${npc(r)} · ${where(r)}`]],
    ['Loot', payload.loot, r => [`Item ${r.item_id} from ${r.method}`, `${npc(r)} · seen ${r.sightings}x · ${where(r)}`]],
    ['Trainers', payload.trainers, r => [`${r.profession} trainer (${r.faction})`, `${npc(r)} · ${where(r)}`]],
    ['NPC services and guard questions', payload.services, r => [`${r.category}: ${r.value}${r.detail ? ` — ${r.detail}` : ''}`, `${npc(r)} · ${where(r)}`]],
    ['Guard directions', payload.directions, r => [`${r.name}${r.service ? ` · ${r.service}` : ''}${r.detail ? `: ${r.detail}` : ''}`, `Reported by ${r.reporter_name} (NPC ${r.reporter_npc}) · destination ${where(r)}`]],
    ['Training offers', payload.training, r => [`${r.name}${r.rank ? ` (${r.rank})` : ''} · ${money(r.cost)}`, `${npc(r)} · ${where(r)}`]],
    ['Flight nodes', payload.flights, r => [`${r.name} (node ${r.node_id})`, where(r)]],
  ];
  const box = el('div', null, 'cards');
  for (const [title, rows, describe] of groups) {
    if (!Array.isArray(rows) || !rows.length) continue;
    box.append(el('h3', `${title} (${rows.length})`));
    const list = el('ul');
    for (const r of rows.slice(0, CARD_LIMIT)) { const [main, meta] = describe(r); const li = el('li'); li.append(el('div', main), el('div', meta, 'meta')); list.append(li); }
    if (rows.length > CARD_LIMIT) list.append(el('li', `…and ${rows.length - CARD_LIMIT} more (see the exact data below).`, 'meta'));
    box.append(list);
  }
  $('preview-cards').replaceChildren(box);
}
async function refresh() {
  const data = await window.goalify.list();
  setupComplete = data.setupComplete !== false;
  $('setup-wizard').hidden = setupComplete;
  $('setup-step').textContent = `Step ${setupStep} of 3: ${['Import earlier settings (optional)', 'Find WoW folders and the addon', 'Review sharing and optional credit'][setupStep - 1]}`;
  $('setup-back').disabled = setupStep === 1;
  $('setup-next').hidden = setupStep === 3;
  $('setup-finish').hidden = setupStep !== 3;
  $('migration-section').hidden = !setupComplete && setupStep !== 1;
  $('folders-section').hidden = !setupComplete && setupStep !== 2;
  $('accounts-section').hidden = !setupComplete && setupStep !== 3;
  $('settings-section').hidden = !setupComplete && setupStep !== 3;
  $('removal-controls').hidden = !data.migrated || !setupComplete;
  $('earlier-settings').textContent = data.earlierSettings ? `Earlier settings detected locally: ${data.earlierSettings}` : '';
  if (document.activeElement !== $('credit')) $('credit').value = data.creditName || '';
  mode = data.sendMode === 'manual' ? 'manual' : 'auto';
  $('mode-auto').checked = mode === 'auto'; $('mode-manual').checked = mode === 'manual';
  $('root-status').textContent = data.hasRoot ? 'Selected folders below. Account folder names are masked.' : 'No folders selected. Add a WoW parent folder.';
  const roots = $('roots'); roots.replaceChildren();
  for (const [index, folder] of (data.roots || []).entries()) {
    const row = el('p', null, 'folder-path'); row.append(el('span', folder + ' '));
    const remove = el('button', 'Remove folder'); remove.addEventListener('click', () => action(async () => { await window.goalify.removeRoot(index); clearPreview(); await refresh(); }));
    row.append(remove); roots.append(row);
  }
  const games = $('game-status'); games.replaceChildren();
  for (const game of data.games || []) {
    games.append(el('p', `${game.path} · ${game.client} · ${game.addon.found ? `Goalify addon found (${game.addon.version}; Interface ${game.addon.interface})` : 'Goalify addon NOT found'} · ${game.reason}`, 'folder-path'));
  }
  for (const error of data.scanErrors || []) games.append(el('p', error, 'warning folder-path'));
  $('stop').checked = data.stopped;
  $('install-id').textContent = data.installId ? `Install ID: ${data.installId} (quote it if you ask us by email to delete your data).` : 'Not registered yet; an anonymous install ID is created on your first send.';
  const container = $('accounts'); container.replaceChildren();
  if (!data.accounts.length) { container.textContent = 'No Goalify account files found. Log out of WoW or use /reload, then refresh.'; return; }
  for (const account of data.accounts) {
    const box = el('div', null, 'account');
    box.append(el('h3', account.label));
    if (account.gamePath) box.append(el('p', account.gamePath, 'folder-path'));
    box.append(el('p', account.error || (account.enabled ? 'In-game sharing enabled' : 'In-game sharing NOT enabled — enable Community Sharing in Goalify first.'), account.enabled ? 'good' : 'warning'));
    box.append(el('p', `${account.count} new valid records · Last sync: ${account.lastSync ? new Date(account.lastSync).toLocaleString() : 'Never'}${account.pending ? ' · Failed batch retained for retry' : ''}`));
    if (account.savedAt) box.append(el('p', `Game file last saved: ${new Date(account.savedAt).toLocaleString()}. Use /reload or log out to save current interactions.`, 'meta'));
    if (account.totals) box.append(el('p', `Eligible saved observations: ${Object.entries(account.totals).map(([type, count]) => `${type}: ${count}`).join(' · ')}. These are source facts, not a count of visits.`, 'meta'));
    if (account.backfill) box.append(el('p', 'Source upgrade: historical observations will be rechecked once; your old upload watermark will not hide guard/training data.', 'warning'));
    const label = el('label'), check = document.createElement('input'); check.type = 'checkbox'; check.checked = account.consent;
    label.append(check, document.createTextNode(mode === 'auto' ? ' I consent to share this account’s anonymous observations, sent automatically while this app is open' : ' I consent to share this account’s anonymous observations after I preview them'));
    box.append(label);
    check.addEventListener('change', () => action(async () => { await window.goalify.consent(account.id, check.checked); if (!check.checked) clearPreview(); await refresh(); if (check.checked) await autoSend(); }));
    const button = el('button', account.pending ? 'Preview retained batch' : 'Preview'); button.disabled = !account.enabled;
    button.addEventListener('click', () => action(async () => {
      const p = await window.goalify.preview(account.id); selected = account.id;
      $('preview').textContent = p.json; renderCards(JSON.parse(p.json));
      $('preview-description').textContent = `${p.count} records${p.remaining ? `; ${p.remaining} more remain after this batch` : ''}${p.retry ? ' · Retry of previous batch (same ID)' : ''}.`;
      $('preview-section').hidden = false; $('preview-section').scrollIntoView();
      message(account.consent ? 'Review the batch, then select Send.' : 'Review the batch, tick account consent, then select Send.');
    }));
    box.append(button); container.append(box);
  }
}
async function autoSend() {
  if (!setupComplete || mode !== 'auto') return;
  const result = await window.goalify.auto();
  if (!result.ran) return;
  if (result.batches) { clearPreview(); await refresh(); }
  if (result.error) message(`Automatic send stopped: ${result.error}${result.batches ? ` (${result.records} records sent first)` : ''}. It will retry later.`);
  else if (result.batches) message(`Service confirmed ${result.records} records in ${result.batches} batch${result.batches === 1 ? '' : 'es'}.${result.rejected ? ` ${result.rejected} records were rejected and NOT stored; review the data before assuming sharing is complete.` : ''}`);
}
$('updates').addEventListener('click', () => action(async () => {
  await window.goalify.updates();
  message('Opened Microsoft Store. Check update availability there; this app has not checked whether a newer version is available.');
}));
$('choose').addEventListener('click', () => action(async () => { await window.goalify.choose(); clearPreview(); await refresh(); await autoSend(); }));
for (const [id, delta] of [['setup-back', -1], ['setup-next', 1]])
  $(id).addEventListener('click', () => action(async () => { setupStep = Math.max(1, Math.min(3, setupStep + delta)); await refresh(); }));
$('setup-finish').addEventListener('click', () => action(async () => { await window.goalify.finishSetup(); await refresh(); message('Setup saved. Sharing follows your selected consent and sending mode.'); await autoSend(); }));
$('setup-open').addEventListener('click', () => action(async () => { await window.goalify.openSetup(); setupStep = 1; clearPreview(); await refresh(); }));
$('migrate').addEventListener('click', () => action(async () => { const result = await window.goalify.migrate(); if (result.migrated && !result.setupComplete) setupStep = 2; clearPreview(); await refresh(); message(result.migrated ? 'Earlier settings verified and imported. Complete setup before sharing or removing the old app.' : 'Import canceled; settings unchanged.'); }));
$('installed-apps').addEventListener('click', () => action(() => window.goalify.installedApps()));
$('refresh').addEventListener('click', () => action(async () => { clearPreview(); await refresh(); message('Accounts refreshed.'); await autoSend(); }));
$('send').addEventListener('click', () => action(async () => { if (!selected) return; let result; try { result = await window.goalify.send(selected); } catch (e) { await refresh(); throw e; } message(`Batch ${result.status}${result.rejected ? `; ${result.rejected} records rejected by the service` : ''}${result.remaining ? `; ${result.remaining} records remain` : ''}.`); clearPreview(); await refresh(); }));
$('stop').addEventListener('change', () => action(async () => { await window.goalify.stop($('stop').checked); clearPreview(); await refresh(); if (!$('stop').checked) await autoSend(); }));
for (const radio of [$('mode-auto'), $('mode-manual')]) radio.addEventListener('change', () => action(async () => { await window.goalify.mode(radio.value); await refresh(); message(radio.value === 'auto' ? 'New observations will be sent automatically while this app is open.' : 'Nothing will be sent until you preview a batch and select Send.'); await autoSend(); }));
$('privacy').addEventListener('click', () => action(() => window.goalify.external('https://goalify.griffify.com/privacy-policy.html')));
$('support').addEventListener('click', () => action(() => window.goalify.external('https://buymeacoffee.com/griffifystudios')));
$('save-credit').addEventListener('click', () => action(async () => { await window.goalify.credit($('credit').value); message('Contributor display name saved.'); }));
$('clear-credit').addEventListener('click', () => action(async () => { await window.goalify.credit(null); $('credit').value = ''; message('Contributor credit removed.'); }));
$('delete').addEventListener('click', () => action(async () => { if (!window.confirm('Delete this install and all observations it shared? This cannot be undone.')) return; await window.goalify.deleteData(); clearPreview(); await refresh(); message('Shared data deleted and local credentials cleared.'); }));
action(async () => {
  const about = await window.goalify.about();
  const store = about.distribution === 'store';
  const channel = store ? 'Microsoft Store / MSIX' : about.distribution === 'development' ? 'Development build' : 'Standalone installation';
  $('app-version').textContent = `Version ${about.version}`;
  $('about-version').textContent = `Version ${about.version} · ${channel}`;
  $('about-updates').textContent = store
    ? 'Microsoft Store manages updates. Enable app updates in Store settings, or open Store updates below. Update availability is checked by the Store, not by this app.'
    : 'This installation is not managed by Microsoft Store. Standalone updates keep the existing profile. For EXE-to-Store migration, import and verify earlier settings in the Store app before removing this copy.';
  $('updates').textContent = store ? 'Open Microsoft Store updates' : 'View Microsoft Store listing';
  await refresh();
  await autoSend();
});
setInterval(() => action(autoSend), AUTO_EVERY);
