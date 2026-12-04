// The team's content calendar (a Google Sheet) read through per-channel rules, and topic names matched against it.
// No database access here, so it can be tested on its own; server/topics.js stores rules and sheet data.
//
// A tab is {name, rows: [[cell, …], …]} as the Sheets API returns it (dates as serial numbers).
// A rule (one per channel) says which tabs to read and how:
//   {tabs: ['Techum 2026'],                                   tabs that hold this channel's videos
//    history: ['Techum 2025'],                                 older tabs, only for "last published"
//    columns: {'Techum 2026': {topic, date, published, sheet, headerRows}},  overrides (column index / row count); null = auto
//    filters: [{column: 'Category', op: 'is', value: 'Long'}], every condition must hold (column = header text or letter)
//    published: ['Done', …], skip: ['NA', …],                 status words (any other text is shown as written)
//    period: 'month' | 'month2' | 'window' | 'all'}           which live dates count

const label = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const text = v => v == null ? '' : String(v).replace(/\s+/g, ' ').trim();
// Header names differ between tabs and years; the first pattern that matches wins.
const TOPIC = [/^topic name$/, /^topics?$/];
const DATE = [/^live date$/, /^new date$/, /^publish on$/, /^date$/];
const PUBLISHED = [/^long published\??$/, /^published\??$/, /^publish$/, /^yt long vdo$/];
const SHEET = [/^sheet name$/, /^project name$/];
const MONTH = /^(jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*$/i;   // month divider rows
const HEAD_ROWS = 6;

export const letter = i => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const fromLetter = s => /^[A-Z]{1,3}$/.test(s) ? [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : -1;

// -> {col, row} of the first header cell matching a pattern (patterns in order of preference), or {col: -1, row: -1}
function findColumn(head, patterns) {
  for (const re of patterns) for (const [row, cells] of head.entries()) { const col = (cells ?? []).findIndex(x => re.test(label(x))); if (col >= 0) return {col, row}; }
  return {col: -1, row: -1};
}

const iso = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };
// Sheets stores dates as days since 1899-12-30. Dates typed as text (05/12/2026, 5-12-26, 2026-12-05) are read day first.
export function serialDate(v) {
  if (typeof v === 'number') return v > 20000 && v < 80000 ? new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5).toISOString().slice(0, 10) : null;
  const s = text(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  return m ? iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]) : null;
}

// ---------- rules ----------
export const PERIODS = ['month', 'month2', 'window', 'all'];
export const OPS = ['is', 'is_not', 'contains', 'not_contains', 'empty', 'not_empty'];
export const DEFAULT_RULE = Object.freeze({tabs: [], history: [], columns: {}, filters: [], published: ['Done', 'Yes', 'Published', 'Live'], skip: ['NA', 'N/A', '-', 'Not needed'], period: 'month'});

const words = (a, dflt) => Array.isArray(a) ? [...new Set(a.map(text).filter(Boolean))].slice(0, 30).map(s => s.slice(0, 60)) : [...dflt];
const colIndex = v => Number.isInteger(v) && v >= 0 && v < 200 ? v : null;
const tabList = a => Array.isArray(a) ? [...new Set(a.map(t => String(t).slice(0, 100)))].slice(0, 20) : [];
export function cleanRule(r) {
  const tabs = tabList(r?.tabs), history = tabList(r?.history).filter(t => !tabs.includes(t));
  const columns = {};
  for (const t of [...tabs, ...history]) {
    const c = r?.columns?.[t]; if (!c || typeof c !== 'object') continue;
    const x = {topic: colIndex(c.topic), date: colIndex(c.date), published: colIndex(c.published), sheet: colIndex(c.sheet), headerRows: Number.isInteger(c.headerRows) && c.headerRows >= 1 && c.headerRows <= HEAD_ROWS ? c.headerRows : null};
    if (Object.values(x).some(v => v != null)) columns[t] = x;
  }
  const filters = (Array.isArray(r?.filters) ? r.filters : []).filter(f => f && OPS.includes(f.op) && text(f.column)).slice(0, 10)
    .map(f => ({column: text(f.column).slice(0, 80), op: f.op, value: f.op === 'empty' || f.op === 'not_empty' ? '' : text(f.value).slice(0, 200)}));
  return {tabs, history, columns, filters, published: words(r?.published, DEFAULT_RULE.published), skip: words(r?.skip, DEFAULT_RULE.skip), period: PERIODS.includes(r?.period) ? r.period : 'month'};
}

export function statusOf(v, rule) {
  const t = label(v);
  if (!t) return 'pending';
  if (rule.published.some(x => label(x) === t)) return 'done';
  if (rule.skip.some(x => label(x) === t)) return 'na';
  return 'other';
}

const day = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
// -> {from, to} (inclusive YYYY-MM-DD, local dates) or null for any date
export function periodRange(period, today = new Date()) {
  const y = today.getFullYear(), m = today.getMonth();
  if (period === 'all') return null;
  if (period === 'window') { const a = new Date(today), b = new Date(today); a.setDate(a.getDate() - 30); b.setDate(b.getDate() + 30); return {from: day(a), to: day(b)}; }
  return {from: day(new Date(y, m, 1)), to: day(new Date(y, m + (period === 'month2' ? 2 : 1), 0))};
}

function test(f, cell) {
  const v = label(cell), alts = f.value.split(',').map(label).filter(Boolean);
  switch (f.op) {
    case 'empty': return !v;
    case 'not_empty': return !!v;
    case 'is': return alts.includes(v);
    case 'is_not': return !alts.includes(v);
    case 'contains': return alts.some(a => v.includes(a));
    case 'not_contains': return !alts.some(a => v.includes(a));
  }
  return true;
}

// Column headers of a tab: [{col, letter, label}] for every column, label from the header rows (several rows joined).
function headersOf(rows, headerEnd) {
  const width = Math.min(200, Math.max(0, ...rows.slice(0, 60).map(r => r?.length ?? 0)));
  return Array.from({length: width}, (_, col) => {
    const parts = [];
    for (let r = 0; r <= headerEnd; r++) { const t = text(rows[r]?.[col]); if (t && !parts.includes(t)) parts.push(t); }
    return {col, letter: letter(col), label: parts.join(' / ')};
  });
}

// How a tab is read: the columns found automatically, the ones used (overrides win) and its headers.
export function readTab(tab, cfg = {}) {
  const head = tab.rows.slice(0, HEAD_ROWS);
  const found = {topic: findColumn(head, TOPIC), date: findColumn(head, DATE), published: findColumn(head, PUBLISHED), sheet: findColumn(head, SHEET)};
  const auto = {topic: found.topic.col >= 0 ? found.topic.col : 1, date: found.date.col, published: found.published.col, sheet: found.sheet.col};   // B: Techum 2026's topic column has no header
  const autoEnd = Math.max(0, ...Object.values(found).map(f => f.row));
  const headerEnd = cfg?.headerRows ? cfg.headerRows - 1 : autoEnd;
  const cols = {topic: cfg?.topic ?? auto.topic, date: cfg?.date ?? auto.date, published: cfg?.published ?? auto.published, sheet: cfg?.sheet ?? auto.sheet};
  return {name: tab.name, cols, auto, autoHeaderRows: autoEnd + 1, headerRows: headerEnd + 1, headers: headersOf(tab.rows, headerEnd)};
}

// "245. Laptop under 80000" (a Sheet Name) -> "Laptop under 80000"
const sheetTopic = v => text(v).replace(/^\d+\s*[.)\-:]\s*/, '');

// Every row of the rule's tabs that passes its conditions and date window (items), every published row up to today
// in its tabs and history tabs (history, for "last published"), and what happened per tab (for the preview).
// -> {items, history: [{topic, sheet, key, skey, tab, row, date, rawDate, published, status}], tabs: [{name, history?, missing?, cols, auto, headers, rows, kept, problems}], range}
export function buildIndex(sheetTabs, rule, today = new Date()) {
  const range = periodRange(rule.period, today), now = day(today), items = [], history = [], tabs = [];
  for (const name of [...rule.tabs, ...(rule.history ?? [])]) {
    const old = !rule.tabs.includes(name), tab = sheetTabs[name];
    if (!tab) { tabs.push({name, history: old, missing: true, problems: ['This tab is not in the sheet (renamed or deleted?).']}); continue; }
    const info = readTab(tab, rule.columns[name]), problems = [];
    if (info.cols.date < 0) problems.push('No Live Date column found. Pick it below.');
    if (info.cols.published < 0) problems.push(old ? 'No Published column found, so this tab can’t show past publishing. Pick it below.' : 'No Published column found, so every topic shows as not published. Pick it below.');
    const conds = rule.filters.map(f => {
      const byLetter = fromLetter(f.column.toUpperCase());
      const col = info.headers.find(h => label(h.label) === label(f.column) || h.label.split(' / ').some(p => label(p) === label(f.column)))?.col ?? (byLetter >= 0 ? byLetter : -1);
      // older tabs often lack newer columns; skipping the condition there is expected, not a problem to flag
      if (col < 0 && !old) problems.push(`No “${f.column}” column here, so that condition is skipped for this tab.`);
      return {...f, col};
    });
    let rows = 0, kept = 0;
    tab.rows.forEach((r, i) => {
      if (i < info.headerRows) return;
      const topic = text(r?.[info.cols.topic]);
      if (!topic || MONTH.test(topic)) return;
      rows++;
      if (!conds.every(c => c.col < 0 || test(c, r[c.col]))) return;
      const date = info.cols.date >= 0 ? serialDate(r[info.cols.date]) : null;
      const published = info.cols.published >= 0 ? text(r[info.cols.published]) : '';
      const sheet = info.cols.sheet >= 0 ? sheetTopic(r[info.cols.sheet]) : '';
      const x = {topic, sheet, key: topicKey(topic), skey: sheet ? topicKey(sheet) : '', tab: name, row: i + 1, date,
        rawDate: date || info.cols.date < 0 ? '' : text(r[info.cols.date]), published, status: statusOf(published, rule)};
      if (x.status === 'done' && date && date <= now) history.push(x);
      if (old || (range && (!date || date < range.from || date > range.to))) return;
      items.push(x);
      kept++;
    });
    tabs.push({...info, history: old, rows, kept, problems});
  }
  history.sort((a, b) => b.date.localeCompare(a.date));
  return {items, history, tabs, range};
}

// ---------- matching ----------
// "Best Laptop Under 60K (2026)" and "laptop under 60000" become the same key.
export function topicKey(s) {
  return String(s ?? '').toLowerCase()
    .replace(/(\d),(?=\d{2,3}(?!\d))/g, '$1')   // 40,000 and 1,00,000 (but not a list like 1000,2000)
    .replace(/₹|\brs\.?(?=\s*\d)/g, ' ')
    .replace(/(\d+(?:\.\d+)?)\s*k\b/g, (_, n) => String(Math.round(Number(n) * 1000)))
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\b20(?:1[5-9]|[23]\d)\b/g, ' ')   // a year (2015–2039); budgets such as 2000 or 2500 stay
    .replace(/^\s*(best|top)\b/, ' ')
    .replace(/\s+/g, ' ').trim();
}
const has = (a, b) => (' ' + a + ' ').includes(' ' + b + ' ');

// -> {match: 'exact' | 'close' | 'none', hits}, newest first. Close: calendar topics that contain the whole name
// (not the other way round: "gaming laptop under 80k" must not match the plain "Laptop Under 80000").
// A row matches by its topic name or its Sheet Name.
const strip = ({key: _, skey: __, ...h}) => h;
export function lookup(name, index) {
  if (!index?.items.length) return {match: 'none', hits: []};
  const key = topicKey(name);
  let match = 'exact', hits = index.items.filter(x => x.key === key || x.skey === key);
  if (!hits.length && key.length >= 4) { hits = index.items.filter(x => (x.key && has(x.key, key)) || (x.skey && has(x.skey, key))).slice(0, 20); match = hits.length ? 'close' : 'none'; }
  return {match, hits: hits.map(strip).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.row - b.row)};
}

// When the same topic (exact topic name or Sheet Name) was published, newest first: up to `max` dated rows marked
// published, on or before today, from the rule's tabs and history tabs.
export function pastPublished(name, index, max = 10) {
  if (!index?.history?.length) return [];
  const key = topicKey(name);
  return key ? index.history.filter(x => x.key === key || x.skey === key).slice(0, max).map(strip) : [];
}
