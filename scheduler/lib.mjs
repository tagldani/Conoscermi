// Logica pura (senza rete) del pianificatore di Conoscermi: orari, fuso, feed, selezione storie.
import { createHash } from 'node:crypto';

export const TZ = 'Europe/Rome';
export const CONFIG = {
  reminders: { from: 8 * 60, to: 20 * 60, firstOffset: [5, 30], gap: [150, 180] },
  stories: { slots: [7 * 60 + 15, 18 * 60 + 15], weekdays: [1, 2, 3, 4, 5] },
  lookaheadMin: 30 * 60, // pianifica in OneSignal tutto ciò che cade nelle prossime 30 ore: basta una sola esecuzione al giorno, anche se il cron di GitHub salta
  graceMin: 20,       // un richiamo saltato da un ritardo del cron si invia ancora se ha meno di 20 minuti
  reminderTtlSec: 45 * 60, // un richiamo non consegnato entro 45 minuti scade
  storyTtlSec: 6 * 3600,
};

// Parti locali (Europe/Rome) di un istante.
export function romeParts(date) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(date).map(x => [x.type, x.value]));
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: wd };
}

// Converte "YYYY-MM-DD" + minuti locali Europe/Rome in un Date UTC (gestisce l'ora legale).
export function romeToDate(dateStr, minutes) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const naive = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  let guess = naive;
  for (let i = 0; i < 3; i++) {
    const p = romeParts(new Date(guess));
    const [py, pm, pd] = p.date.split('-').map(Number);
    const seen = Date.UTC(py, pm - 1, pd, Math.floor(p.minutes / 60), p.minutes % 60);
    guess += naive - seen;
  }
  return new Date(guess);
}

const rand = (salt, ...parts) => parseInt(createHash('sha256').update([salt, ...parts].join('|')).digest('hex').slice(0, 12), 16) / 2 ** 48;
const between = (r, [a, b]) => a + Math.floor(r * (b - a + 1));

// Orari dei richiami del giorno: deterministici dato (salt, data), così ogni esecuzione calcola gli stessi.
export function reminderSlots(dateStr, salt, cfg = CONFIG.reminders) {
  const out = [];
  let t = cfg.from + between(rand(salt, dateStr, 'first'), cfg.firstOffset);
  for (let i = 0; t <= cfg.to; i++) {
    out.push({ index: i, minutes: t, at: romeToDate(dateStr, t) });
    t += between(rand(salt, dateStr, 'gap', i), cfg.gap);
  }
  return out;
}

export function storySlots(dateStr, weekday, cfg = CONFIG.stories) {
  if (!cfg.weekdays.includes(weekday)) return [];
  return cfg.slots.map((m, i) => ({ index: i, minutes: m, at: romeToDate(dateStr, m), name: i === 0 ? 'mattina' : 'sera' }));
}

// UUID deterministico (formato RFC 9562 v5-like) per l'idempotenza OneSignal.
export function stableUuid(...parts) {
  const h = createHash('sha1').update(parts.join('|')).digest();
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

// Decide cosa fare per uno slot: 'schedule' (futuro entro lookahead), 'now' (appena passato, entro grace), oppure null.
export function slotAction(at, now, cfg = CONFIG) {
  const diff = (at - now) / 60000;
  if (diff > 1 && diff <= cfg.lookaheadMin) return 'schedule';
  if (diff <= 1 && diff >= -cfg.graceMin) return 'now';
  return null;
}

export const REMINDER_TEXTS = [
  'Come ti senti, proprio adesso?',
  'Quale emozione ti accompagna in questo momento?',
  'Un respiro. Cosa senti nel corpo?',
  'Fermati un istante: che cosa stai provando?',
  'Ti va di ascoltarti per un momento?',
];

export const GRATITUDE = [
  'C’è qualcosa, oggi, per cui provi riconoscenza?',
  'Quale piccolo gesto gentile hai notato di recente?',
  'Chi ti è venuto in mente leggendo questa storia?',
  'C’è qualcosa di buono che rischi di dare per scontato?',
  'Che cosa ti ha fatto bene questa settimana?',
];

// ---------- Feed RSS ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', egrave: 'è', eacute: 'é', agrave: 'à', ograve: 'ò', ugrave: 'ù', igrave: 'ì', Egrave: 'È' };
export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENT[e] ?? m));
}
const tag = (block, name) => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  if (!m) return '';
  return m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim();
};
export const stripHtml = s => decodeEntities(decodeEntities(s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

export function parseFeed(xml, source) {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(([b]) => {
    const title = stripHtml(tag(b, 'title'));
    const link = stripHtml(tag(b, 'link'));
    const pub = Date.parse(stripHtml(tag(b, 'pubDate')));
    const desc = stripHtml(tag(b, 'description'));
    const cats = [...b.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/gi)].map(m => stripHtml(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/, '$1')).toLowerCase());
    return { title, link, published: Number.isFinite(pub) ? new Date(pub).toISOString() : null, excerpt: shorten(desc, 260), categories: cats, source };
  }).filter(x => x.title && /^https:\/\//.test(x.link));
}

export function shorten(s, n) {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), n - 30)).replace(/[\s,;:.–-]+$/, '') + '…';
}

// Esclude podcast/rubriche e titoli chiaramente negativi: meglio saltare che proporre una notizia pesante.
const NEGATIVE = /\b(mort[eio]|uccis|vittim|guerra|strage|tragedi|crisi|disastr|incident|violenz|abus|suicid|omicid|attentat|alluvion|terremot|lutto|mai stato terminato|condann|arrest|truffa|allarme|emergenza)\w*/i;
export function isCandidate(item, { maxAgeDays = 7, now = new Date(), excludePaths = [] } = {}) {
  if (!item.published || now - Date.parse(item.published) > maxAgeDays * 86400000) return false;
  if (excludePaths.some(p => item.link.includes(p))) return false;
  if (NEGATIVE.test(item.title) || NEGATIVE.test(item.excerpt)) return false;
  return true;
}

// Sceglie una storia nuova, alternando le fonti ed evitando link o titoli già usati.
export function chooseStory(items, archive, seed) {
  const usedLinks = new Set(archive.map(s => s.link));
  const usedTitles = new Set(archive.map(s => s.title.toLowerCase()));
  const lastSource = archive.at(-1)?.source;
  const fresh = items.filter(i => !usedLinks.has(i.link) && !usedTitles.has(i.title.toLowerCase()))
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  if (!fresh.length) return null;
  const otherSource = fresh.filter(i => i.source !== lastSource);
  const pool = (otherSource.length ? otherSource : fresh).slice(0, 4);
  return pool[Math.floor(rand(seed, 'pick') * pool.length)];
}
