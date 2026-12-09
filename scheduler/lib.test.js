import test from 'node:test';
import assert from 'node:assert/strict';
import { romeParts, romeToDate, reminderSlots, storySlots, slotAction, stableUuid, parseFeed, isCandidate, chooseStory } from './lib.mjs';

test('fuso Europe/Rome con ora legale e solare', () => {
  assert.equal(romeToDate('2026-12-09', 7 * 60 + 15).toISOString(), '2026-12-09T06:15:00.000Z');
  assert.equal(romeToDate('2026-07-01', 18 * 60 + 15).toISOString(), '2026-07-01T16:15:00.000Z');
  assert.equal(romeParts(new Date('2026-12-09T23:30:00Z')).date, '2026-12-10');
});

test('richiami: 150–180 minuti, solo 08:00–20:00, deterministici', () => {
  for (const d of ['2026-12-09', '2026-03-29', '2026-10-25', '2027-01-01']) {
    const s = reminderSlots(d, 'salt');
    assert.deepEqual(s.map(x => x.minutes), reminderSlots(d, 'salt').map(x => x.minutes));
    assert.ok(s.length >= 4 && s.length <= 5);
    assert.ok(s.every(x => x.minutes >= 480 && x.minutes <= 1200));
    for (let i = 1; i < s.length; i++) { const g = s[i].minutes - s[i - 1].minutes; assert.ok(g >= 150 && g <= 180, g); }
    for (const x of s) assert.equal(romeParts(x.at).minutes, x.minutes);
  }
});

test('storie solo lun–ven alle 07:15 e 18:15', () => {
  assert.equal(storySlots('2026-12-12', 6).length, 0);
  assert.deepEqual(storySlots('2026-12-09', 3).map(s => romeParts(s.at).minutes), [435, 1095]);
});

test('azioni slot: pianifica entro 30 ore, invia se in ritardo < 20 min, ignora il resto', () => {
  const now = new Date('2026-12-09T10:00:00Z');
  assert.equal(slotAction(new Date('2026-12-09T11:00:00Z'), now), 'schedule');
  assert.equal(slotAction(new Date('2026-12-10T15:00:00Z'), now), 'schedule');
  assert.equal(slotAction(new Date('2026-12-10T17:00:00Z'), now), null);
  assert.equal(slotAction(new Date('2026-12-09T09:50:00Z'), now), 'now');
  assert.equal(slotAction(new Date('2026-12-09T09:30:00Z'), now), null);
});

test('chiave di idempotenza stabile e in formato UUID', () => {
  const a = stableUuid('s', 'richiamo', '2026-12-09#1');
  assert.equal(a, stableUuid('s', 'richiamo', '2026-12-09#1'));
  assert.notEqual(a, stableUuid('s', 'richiamo', '2026-12-09#2'));
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

const xml = `<rss><channel>
<item><title><![CDATA[Un orto condiviso rinasce a Bari]]></title><link>https://example.org/2026/12/orto/</link><pubDate>Tue, 08 Dec 2026 07:00:00 +0000</pubDate><description><![CDATA[<p>Volontari e famiglie hanno trasformato un&#8217;area abbandonata.</p>]]></description></item>
<item><title>Podcast settimanale</title><link>https://example.org/podcast/x/</link><pubDate>Tue, 08 Dec 2026 07:00:00 +0000</pubDate></item>
<item><title>Crisi idrica, allarme in città</title><link>https://example.org/2026/12/crisi/</link><pubDate>Tue, 08 Dec 2026 07:00:00 +0000</pubDate></item>
<item><title>Vecchia storia</title><link>https://example.org/2026/01/old/</link><pubDate>Tue, 06 Jan 2026 07:00:00 +0000</pubDate></item>
</channel></rss>`;

test('feed: parsing, esclusione podcast, notizie negative e vecchie', () => {
  const items = parseFeed(xml, 'Esempio');
  assert.equal(items.length, 4);
  assert.equal(items[0].excerpt, 'Volontari e famiglie hanno trasformato un’area abbandonata.');
  const ok = items.filter(i => isCandidate(i, { now: new Date('2026-12-09T10:00:00Z'), excludePaths: ['/podcast/'] }));
  assert.deepEqual(ok.map(i => i.title), ['Un orto condiviso rinasce a Bari']);
});

test('scelta: niente ripetizioni, salta se non c’è nulla di nuovo', () => {
  const items = parseFeed(xml, 'Esempio').slice(0, 1);
  assert.equal(chooseStory(items, [], 'x').title, 'Un orto condiviso rinasce a Bari');
  assert.equal(chooseStory(items, [{ link: items[0].link, title: items[0].title, source: 'Esempio' }], 'x'), null);
});
