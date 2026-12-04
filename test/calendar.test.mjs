import {test} from 'node:test';
import assert from 'node:assert/strict';
import {topicKey, lookup, pastPublished, serialDate, statusOf, cleanRule, periodRange, readTab, buildIndex, letter} from '../server/calendar.js';

const TODAY = new Date(2026, 11, 4);   // 4 Dec 2026, local time
// A tab shaped like "Techum 2026": two header rows, topic column B without a header, month divider rows.
const techum = {name: 'Techum 2026', rows: [
  ['', ' ', 'Category', '', '', '', '', '', '', 'LIVE\nDATE'],
  ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'Long\nPublished'],
  ['', 'DEC'],
  ['', 'Laptop Under 80000', 'Long', '', '', '', '', '', '', 46358, '', '', '', '', '', '', '', '', '', '', '', '', 'Done '],
  ['', 'Laptop under 80K', 'Short', '', '', '', '', '', '', 46359, '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ['', 'Gaming Laptop Under 80000', 'Long', '', '', '', '', '', '', '10/12/2026', '', '', '', '', '', '', '', '', '', '', '', '', 'NA'],
  ['', 'Tablet Under 15000', 'Long', '', '', '', '', '', '', 46327, '', '', '', '', '', '', '', '', '', '', '', '', 'GOAT SALE'],
  ['', 'NOV'],
  ['', 'Monitor Under 9000', 'Long', '', '', '', '', '', '', 'SALE IS LIVE']
]};
const tabs = {'Techum 2026': techum};

test('topicKey() makes spelling variants of a topic equal', () => {
  assert.equal(topicKey('Best Laptop Under 60K (2026)'), topicKey('laptop under 60000'));
  assert.equal(topicKey('Laptop under ₹40,000'), 'laptop under 40000');
  assert.equal(topicKey('Laptop Under 1,00,000'), 'laptop under 100000');
  assert.equal(topicKey('TWS Under 1000, 2000'), 'tws under 1000 2000');   // 2000 is a budget, not a year
});

test('serialDate() reads serial numbers and typed dates (day first)', () => {
  assert.equal(serialDate(46358), '2026-12-02');
  assert.equal(serialDate('10/12/2026'), '2026-12-10');
  assert.equal(serialDate('5-1-27'), '2027-01-05');
  assert.equal(serialDate('2026-12-05'), '2026-12-05');
  assert.equal(serialDate('31/02/2026'), null);
  assert.equal(serialDate('Oct'), null);
});

test('letter()', () => { assert.deepEqual([0, 25, 26, 51, 52].map(letter), ['A', 'Z', 'AA', 'AZ', 'BA']); });

test('cleanRule() fills defaults and drops junk', () => {
  const r = cleanRule({tabs: ['A', 'A', 'B'], columns: {A: {date: 3, topic: 'x'}, C: {date: 1}}, filters: [{column: 'Category', op: 'is', value: 'Long'}, {column: '', op: 'is'}, {column: 'X', op: 'bad'}], period: 'nope'});
  assert.deepEqual(r.tabs, ['A', 'B']);
  assert.deepEqual(r.columns, {A: {topic: null, date: 3, published: null, sheet: null, headerRows: null}});
  assert.deepEqual(cleanRule({tabs: ['A'], history: ['A', 'Old']}).history, ['Old']);   // a current tab isn't also a history tab
  assert.equal(r.filters.length, 1);
  assert.equal(r.period, 'month');
  assert.ok(r.published.includes('Done'));
});

test('statusOf() uses the rule’s words', () => {
  const r = cleanRule({published: ['Done', 'Uploaded'], skip: ['NA']});
  assert.equal(statusOf('done ', r), 'done');
  assert.equal(statusOf('UPLOADED', r), 'done');
  assert.equal(statusOf('na', r), 'na');
  assert.equal(statusOf('', r), 'pending');
  assert.equal(statusOf('GOAT SALE', r), 'other');
});

test('periodRange()', () => {
  assert.deepEqual(periodRange('month', TODAY), {from: '2026-12-01', to: '2026-12-31'});
  assert.deepEqual(periodRange('month2', TODAY), {from: '2026-12-01', to: '2027-01-31'});
  assert.deepEqual(periodRange('window', TODAY), {from: '2026-11-04', to: '2027-01-03'});
  assert.equal(periodRange('all', TODAY), null);
});

test('readTab() finds the columns and header rows; overrides win', () => {
  const t = readTab(techum);
  assert.deepEqual(t.cols, {topic: 1, date: 9, published: 22, sheet: -1});
  assert.equal(t.headerRows, 2);
  assert.equal(t.headers[9].label, 'LIVE DATE');
  assert.equal(t.headers[2].letter, 'C');
  assert.deepEqual(readTab(techum, {date: 4, headerRows: 1}).cols.date, 4);
});

test('buildIndex(): this month only, with conditions, and per-tab problems', () => {
  const all = buildIndex(tabs, cleanRule({tabs: ['Techum 2026']}), TODAY);
  assert.deepEqual(all.items.map(x => x.topic), ['Laptop Under 80000', 'Laptop under 80K', 'Gaming Laptop Under 80000']);   // November and undated rows left out
  assert.equal(all.items[0].row, 4);
  assert.equal(all.tabs[0].rows, 5);
  const longOnly = buildIndex(tabs, cleanRule({tabs: ['Techum 2026'], filters: [{column: 'category', op: 'is', value: 'Long'}]}), TODAY);
  assert.deepEqual(longOnly.items.map(x => x.topic), ['Laptop Under 80000', 'Gaming Laptop Under 80000']);
  const byLetter = buildIndex(tabs, cleanRule({tabs: ['Techum 2026'], filters: [{column: 'C', op: 'is_not', value: 'short'}]}), TODAY);
  assert.equal(byLetter.items.length, 2);
  const anyDate = buildIndex(tabs, cleanRule({tabs: ['Techum 2026'], period: 'all'}), TODAY);
  assert.equal(anyDate.items.length, 5);
  assert.equal(anyDate.items.at(-1).rawDate, 'SALE IS LIVE');
  const missing = buildIndex(tabs, cleanRule({tabs: ['TT 2026'], filters: [{column: 'Nope', op: 'empty'}]}), TODAY);
  assert.ok(missing.tabs[0].missing);
  const noCol = buildIndex(tabs, cleanRule({tabs: ['Techum 2026'], filters: [{column: 'Nope', op: 'empty'}]}), TODAY);
  assert.match(noCol.tabs[0].problems[0], /Nope/);
  assert.equal(noCol.items.length, 3);   // the unknown condition is skipped, not applied
});

test('lookup(): exact newest first, close matches one way only', () => {
  const index = buildIndex(tabs, cleanRule({tabs: ['Techum 2026'], period: 'all'}), TODAY);
  const r = lookup('laptop under 80000', index);
  assert.equal(r.match, 'exact');
  assert.deepEqual(r.hits.map(h => [h.date, h.status]), [['2026-12-03', 'pending'], ['2026-12-02', 'done']]);
  assert.equal(lookup('gaming laptop', index).match, 'close');
  assert.equal(lookup('budget laptop under 80000', index).match, 'none');
  assert.equal(lookup('Tablet Under 15000', index).hits[0].status, 'other');
  assert.deepEqual(lookup('anything', null), {match: 'none', hits: []});
});

test('Sheet Name matches too, and pastPublished() finds earlier published rows in history tabs', () => {
  const old = {name: 'Techum 2025', rows: [
    ['', 'Topics', '', '', '', '', 'Live Date', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'Published?', 'Sheet Name'],
    ['', 'Best Laptops 80K', '', '', '', '', 45900, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'Done', '245. Laptop under 80000'],
    ['', 'Laptop Under 80000', '', '', '', '', 45700, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'NA', ''],
    ['', 'Laptop Under 80000', '', '', '', '', 45500, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'Done', '']
  ]};
  const rule = cleanRule({tabs: ['Techum 2026'], history: ['Techum 2025']});
  const index = buildIndex({...tabs, 'Techum 2025': old}, rule, TODAY);
  assert.deepEqual(index.tabs.map(t => [t.name, t.history, t.cols.sheet]), [['Techum 2026', false, -1], ['Techum 2025', true, 23]]);
  assert.ok(index.items.every(x => x.tab === 'Techum 2026'));   // history tabs never count as this month's rows
  const past = pastPublished('Laptop Under 80K', index);
  // Techum 2026 row 4 (2 Dec, Done), then 2025's row found by its Sheet Name, then the older one; the NA row is left out
  assert.deepEqual(past.map(p => [p.tab, p.row, p.date]), [['Techum 2026', 4, '2026-12-02'], ['Techum 2025', 2, '2025-08-31'], ['Techum 2025', 4, '2024-07-27']]);
  assert.equal(past[1].sheet, 'Laptop under 80000');   // "245. " numbering removed
  assert.deepEqual(pastPublished('Monitor Under 9000', index), []);
  // a topic named differently but with a matching Sheet Name is found by lookup() as well
  const both = buildIndex({'Techum 2025': old}, cleanRule({tabs: ['Techum 2025'], period: 'all'}), TODAY);
  assert.deepEqual(lookup('laptop under 80000', both).hits.map(h => h.row), [2, 3, 4]);
});
