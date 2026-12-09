// Pianificatore di Conoscermi, eseguito da GitHub Actions.
//   node scheduler/run.mjs select   -> sceglie le storie positive in arrivo e aggiorna stories.json
//   node scheduler/run.mjs send     -> pianifica/invia i push tramite l'API OneSignal
//   node scheduler/run.mjs test     -> invia un push di prova (PROVA_RITARDO_MIN minuti dopo)
// Nessun contenuto del diario passa da qui: il diario esiste solo, cifrato, sul telefono.
import { readFile, writeFile } from 'node:fs/promises';
import { CONFIG, romeParts, reminderSlots, storySlots, stableUuid, slotAction, REMINDER_TEXTS, GRATITUDE, parseFeed, isCandidate, chooseStory } from './lib.mjs';

const APP_ID = '57153709-52b4-466c-89a4-5af28d8aa46d';
const SITE = 'https://tagldani.github.io/Conoscermi/';
const STORIES = new URL('../stories.json', import.meta.url);
const FEEDS = [
  { source: 'Italia che Cambia', url: 'https://www.italiachecambia.org/feed/', excludePaths: ['/podcast/'] },
  { source: 'Corriere Buone Notizie', url: 'https://www.corriere.it/dynamic-feed/rss/section/buone-notizie.xml', excludePaths: [] },
];

const env = process.env;
const DRY = env.DRY_RUN === '1';
const NOW = env.NOW ? new Date(env.NOW) : new Date();
const KEY = env.ONESIGNAL_API_KEY?.trim();
const SUB = env.ONESIGNAL_SUBSCRIPTION_ID?.trim();
const SALT = env.SCHEDULE_SALT?.trim() || SUB || 'conoscermi';
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function api(method, path, body) {
  if (DRY) { log('[dry-run]', method, path, body ? JSON.stringify(body) : ''); return { id: 'dry-run' }; }
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch('https://api.onesignal.com' + path, { method, headers: { Authorization: 'Key ' + KEY, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    } catch (e) { if (attempt < 3) { await new Promise(r => setTimeout(r, attempt * 3000)); continue; } throw e; }
    const text = await res.text();
    let json = {}; try { json = JSON.parse(text); } catch { }
    if (res.ok && !json.errors?.length) return json;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) { await new Promise(r => setTimeout(r, attempt * 5000)); continue; }
    throw new Error(`OneSignal ${method} ${path.split('?')[0]} -> ${res.status} ${text.slice(0, 300)}`);
  }
}

async function loadArchive() {
  try { return JSON.parse(await readFile(STORIES, 'utf8')); } catch { return { version: 1, stories: [] }; }
}

// Preferenze lette dai tag OneSignal della sola iscrizione autorizzata (impostati dalla pagina /push/).
async function preferences() {
  if (DRY) return { reminders: env.PREF_RICHIAMI !== '0', stories: env.PREF_STORIE !== '0', active: true };
  const ident = await api('GET', `/apps/${APP_ID}/subscriptions/${SUB}/user/identity`);
  const user = await api('GET', `/apps/${APP_ID}/users/by/onesignal_id/${ident.identity.onesignal_id}`);
  const tags = user.properties?.tags || {};
  const sub = (user.subscriptions || []).find(s => s.id === SUB);
  return { reminders: tags.richiami === '1', stories: tags.storie === '1', active: sub ? sub.enabled !== false : true, tags };
}

function notification({ kind, key, heading, text, url, at, action, ttl }) {
  const body = {
    app_id: APP_ID,
    target_channel: 'push',
    include_subscription_ids: [SUB],
    idempotency_key: stableUuid(SALT, kind, key),
    headings: { en: heading, it: heading },
    contents: { en: text, it: text },
    url, ttl, priority: 10,
    web_push_topic: 'conoscermi-' + kind,
    data: { kind, key },
  };
  if (action === 'schedule') body.send_after = at.toISOString();
  return body;
}

async function cancelPending(kind) {
  const list = await api('GET', `/notifications?app_id=${APP_ID}&kind=1&limit=50`);
  for (const n of list.notifications || []) {
    const due = typeof n.send_after === 'number' ? n.send_after * 1000 : Date.parse(n.send_after);
    if (n.data?.kind === kind && !n.canceled && !n.completed_at && due > Date.now()) {
      await api('DELETE', `/notifications/${n.id}?app_id=${APP_ID}`);
      log('annullato', kind, n.id);
    }
  }
}

async function fetchCandidates() {
  const out = [];
  for (const f of FEEDS) {
    try {
      let r;
      for (let a = 1; ; a++) {
        try { r = await fetch(f.url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Conoscermi/1.0; +' + SITE + ')' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status); break; }
        catch (e) { if (a >= 3) throw e; await new Promise(ok => setTimeout(ok, a * 4000)); }
      }
      const all = parseFeed(await r.text(), f.source);
      const items = all.filter(i => isCandidate(i, { now: NOW, excludePaths: f.excludePaths }));
      log('feed', f.source, all.length, 'voci,', items.length, 'candidate');
      out.push(...items);
    } catch (e) { log('feed non disponibile', f.source, e.message, e.cause?.code || e.cause?.message || ''); }
  }
  return out;
}

async function preview() {
  if (env.DIAG === '1') for (const f of FEEDS) { try { const r = await fetch(f.url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Conoscermi/1.0)' } }); const t = await r.text(); const all = parseFeed(t, f.source); log('diag', f.source, r.status, t.length, 'byte', all.length, 'voci; date:', all.map(i => (i.published || '-').slice(0, 10)).slice(0, 12).join(',')); } catch (e) { log('diag errore', f.source, e.message, e.cause?.code || '', e.cause?.message || ''); } }
  for (const i of await fetchCandidates()) log('candidata', i.source, '|', i.title, '|', i.link, '|', i.excerpt.slice(0, 120));
}

async function select() {
  const archive = await loadArchive();
  const days = [romeParts(NOW), romeParts(new Date(NOW.getTime() + 86400000))];
  let feedItems = null, changed = false;
  for (const d of days) for (const slot of storySlots(d.date, d.weekday)) {
    if (!slotAction(slot.at, NOW)) continue;
    if (archive.stories.some(s => s.date === d.date && s.slot === slot.name)) continue;
    if (!feedItems) feedItems = await fetchCandidates();
    const story = chooseStory(feedItems, archive.stories, d.date + slot.name);
    if (!story) { log('nessuna storia nuova per', d.date, slot.name, '- salto, nessuna ripetizione'); continue; }
    const question = GRATITUDE[archive.stories.length % GRATITUDE.length];
    archive.stories.push({ date: d.date, slot: slot.name, title: story.title, excerpt: story.excerpt, link: story.link, source: story.source, published: story.published, question });
    log('scelta', d.date, slot.name, story.source, story.title);
    changed = true;
  }
  if (changed) {
    archive.stories = archive.stories.slice(-400);
    archive.updated = NOW.toISOString();
    await writeFile(STORIES, JSON.stringify(archive, null, 1) + '\n');
  }
}

async function send() {
  if (!KEY || !SUB) { console.log('::warning::Segreti ONESIGNAL_API_KEY o ONESIGNAL_SUBSCRIPTION_ID mancanti: nessun push inviato.'); return; }
  const prefs = await preferences();
  log('preferenze', JSON.stringify({ richiami: prefs.reminders, storie: prefs.stories, iscrizione_attiva: prefs.active }));
  if (!prefs.active) { console.log('::warning::L’iscrizione autorizzata risulta disattivata in OneSignal.'); return; }
  const days = [romeParts(NOW), romeParts(new Date(NOW.getTime() + 86400000))];

  if (prefs.reminders) {
    for (const d of days) for (const s of reminderSlots(d.date, SALT)) {
      const action = slotAction(s.at, NOW);
      if (!action) continue;
      const text = REMINDER_TEXTS[(s.index + Number(d.date.slice(-2))) % REMINDER_TEXTS.length];
      const r = await api('POST', '/notifications?c=push', notification({ kind: 'richiamo', key: `${d.date}#${s.index}`, heading: 'Un istante per me', text, url: SITE + '?apri=istante', at: s.at, action, ttl: CONFIG.reminderTtlSec }));
      log(action === 'now' ? 'inviato' : 'pianificato', 'richiamo', d.date, s.at.toISOString(), r.id || '');
    }
  } else await cancelPending('richiamo');

  if (prefs.stories) {
    const archive = await loadArchive();
    for (const d of days) for (const slot of storySlots(d.date, d.weekday)) {
      const action = slotAction(slot.at, NOW);
      const story = archive.stories.find(s => s.date === d.date && s.slot === slot.name);
      if (!action || !story) continue;
      const r = await api('POST', '/notifications?c=push', notification({ kind: 'storia', key: `${d.date}#${slot.name}`, heading: 'Il bello che esiste', text: story.title, url: SITE + '?apri=bello', at: slot.at, action, ttl: CONFIG.storyTtlSec }));
      log(action === 'now' ? 'inviata' : 'pianificata', 'storia', d.date, slot.name, r.id || '');
    }
  } else await cancelPending('storia');
}

async function test() {
  if (!KEY || !SUB) throw new Error('Segreti ONESIGNAL_API_KEY / ONESIGNAL_SUBSCRIPTION_ID mancanti.');
  const delay = Math.max(0, Number(env.PROVA_RITARDO_MIN || 0));
  const at = new Date(NOW.getTime() + delay * 60000);
  const r = await api('POST', '/notifications?c=push', notification({ kind: 'prova', key: 'prova-' + NOW.toISOString(), heading: 'Un istante per me', text: 'Notifica di prova automatica: toccala per aprire Un istante.', url: SITE + '?apri=istante', at, action: delay ? 'schedule' : 'now', ttl: 3600 }));
  log('prova', delay ? 'pianificata per ' + at.toISOString() : 'inviata', r.id || '');
}

const mode = process.argv[2];
const fn = { select, send, test, preview }[mode];
if (!fn) { console.error('Uso: node scheduler/run.mjs select|send|test|preview'); process.exit(2); }
fn().catch(e => { console.error('::error::' + e.message); process.exit(1); });
