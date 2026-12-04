// Topics page: your topic names in categories per channel, each looked up in the team's content calendar (a Google
// Sheet, read-only through a service account: server/gsheets.js) to show its Live Date and Long Published status.
// Each channel has its own sheet rules (which tabs, columns, row conditions, status words, dates): server/calendar.js.
// Stored in settings:
//   topics.list   = {categories: [{id, name, channel, topics: [{id, name}]}]}
//   topics.rules  = {channels: {[channel id]: rule}}
//   topics.source = {id, url, title, allTabs: [{name, gid}], syncedAt, error, errorAt}: the connected sheet
//   topics.data   = {fetchedAt, tabs: {[name]: {name, rows}}}: the tabs the rules use, as last read
import {remoteAll, remoteRun} from './db.js';
import {HttpError} from './router.js';
import {buildIndex, cleanRule, lookup, pastPublished, PERIODS} from './calendar.js';
import {account, readSpreadsheet, sheetId} from './gsheets.js';
import {claim} from './cluster.js';

const LIST = 'topics.list', RULES = 'topics.rules', SOURCE = 'topics.source', DATA = 'topics.data';
const EVERY = 30 * 60e3;
const getSetting = async key => { const v = (await remoteAll(`SELECT value FROM settings WHERE key=?`, [key]))[0]?.value; try { return v ? JSON.parse(v) : null; } catch { return null; } };
const putSetting = (key, value) => remoteRun(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, [key, JSON.stringify(value)]);
const ownChannels = () => remoteAll(`SELECT id, name FROM channels WHERE kind='own' ORDER BY position, id`);

let cache = null;   // {data, at}: re-read after a minute (another node may have synced)
async function loadData() {
  if (!cache || Date.now() - cache.at > 60e3) cache = {data: await getSetting(DATA) ?? {fetchedAt: null, tabs: {}}, at: Date.now()};
  return cache.data;
}
const indexes = new Map();   // per channel: {sig, index}; rebuilt when the data, the rule or the day changes
function indexFor(channel, rule, data) {
  const today = new Date(), sig = data.fetchedAt + '|' + today.toDateString() + '|' + JSON.stringify(rule), c = indexes.get(channel);
  if (c?.sig === sig) return c.index;
  const index = buildIndex(data.tabs, rule, today);
  indexes.set(channel, {sig, index});
  return index;
}

// ---------- rules ----------
// First use: Techum reads the "Techum 2026" tab; other channels start without rules until they are set up.
async function readRules(own) {
  const stored = await getSetting(RULES);
  if (stored) return {channels: Object.fromEntries(Object.entries(stored.channels ?? {}).map(([k, r]) => [k, cleanRule(r)]))};
  const techum = own.find(c => /^techum$/i.test(c.name.trim()));
  const rules = {channels: techum ? {[techum.id]: cleanRule({tabs: ['Techum 2026']})} : {}};
  await putSetting(RULES, rules);
  return rules;
}

const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const cleanList = (l, own) => ({
  categories: (Array.isArray(l?.categories) ? l.categories : []).slice(0, 200).filter(c => c && typeof c.name === 'string' && c.name.trim()).map(c => ({
    id: String(c.id ?? '').slice(0, 20) || id(), name: c.name.trim().slice(0, 60),
    // categories made before channels existed here belong to the first channel (Techum)
    channel: own.some(o => o.id === Number(c.channel)) ? Number(c.channel) : own[0]?.id ?? null,
    topics: (Array.isArray(c.topics) ? c.topics : []).slice(0, 500).filter(t => t && typeof t.name === 'string' && t.name.trim())
      .map(t => ({id: String(t.id ?? '').slice(0, 20) || id(), name: t.name.replace(/\s+/g, ' ').trim().slice(0, 200)}))}))
});

export async function topicsData() {
  const own = await ownChannels();
  const [list, rules, source, data] = [cleanList(await getSetting(LIST), own), await readRules(own), await getSetting(SOURCE), await loadData()];
  const acc = account(), idx = {};
  const channels = own.map(ch => {
    const rule = rules.channels[ch.id] ?? cleanRule({}), index = idx[ch.id] = indexFor(ch.id, rule, data);
    return {id: ch.id, name: ch.name, rule, range: index.range, rows: index.items.length,
      tabs: index.tabs.map(({headers, ...t}) => ({...t, headers: headers.filter(h => h.label).length}))};   // headers in full come with the preview
  });
  return {
    google: {email: acc?.email ?? null, url: source?.url ?? null, title: source?.title ?? null, syncedAt: source?.syncedAt ?? null,
      error: source?.error ?? null, errorAt: source?.errorAt ?? null, every: EVERY / 60e3},
    allTabs: source?.allTabs ?? [], periods: PERIODS, channels,
    categories: list.categories.map(cat => ({...cat, topics: cat.topics.map(t => ({...t, ...lookup(t.name, idx[cat.channel]), past: pastPublished(t.name, idx[cat.channel])}))}))
  };
}

export async function saveTopics(body) {
  await putSetting(LIST, cleanList(body, await ownChannels()));
  return topicsData();
}

const ownChannel = async channel => {
  const own = await ownChannels(), ch = own.find(c => c.id === Number(channel));
  if (!ch) throw new HttpError(400, 'Pick one of your channels.');
  return {own, ch};
};

export async function saveRules(body) {
  const {own, ch} = await ownChannel(body?.channel), rules = await readRules(own), rule = cleanRule(body?.rule);
  rules.channels[ch.id] = rule;
  await putSetting(RULES, rules);
  const data = await loadData();
  if ([...rule.tabs, ...rule.history].some(t => !data.tabs[t])) await syncSheet().catch(() => {});   // a new tab: read it now
  return topicsData();
}

// The rule as it is being edited, applied to the sheet without saving: per-tab columns, problems and sample rows.
export async function previewRules(body) {
  await ownChannel(body?.channel);
  const rule = cleanRule(body?.rule);
  let data = await loadData(), error = null;
  const need = [...rule.tabs, ...rule.history];
  if (need.some(t => !data.tabs[t])) { try { await syncSheet(need); data = await loadData(); } catch (err) { error = err.message; } }
  const index = buildIndex(data.tabs, rule);
  const sample = [...index.items].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.row - b.row).slice(0, 12).map(({key: _, skey: __, ...x}) => x);
  return {tabs: index.tabs, range: index.range, count: index.items.length, published: index.history.length, sample, error};
}

// ---------- Google Sheets connection ----------
let syncing = null;   // the running sync: a new one waits for it, so two never overlap
export async function syncSheet(extra = []) {
  while (syncing) await syncing.catch(() => {});
  return syncing = (async () => {
    const source = await getSetting(SOURCE);
    if (!source?.id) throw new HttpError(400, 'Connect the Google Sheet first.');
    if (!account()) throw new HttpError(400, 'Add the service account key first (see the steps on the page).');
    try {
      const rules = await readRules(await ownChannels());
      const want = [...new Set([...Object.values(rules.channels).flatMap(r => [...r.tabs, ...r.history]), ...extra])];
      const {title, allTabs, tabs} = await readSpreadsheet(source.id, want);
      const at = new Date().toISOString();
      // Only what's needed is kept: rows trimmed of empty cells at the end, and at most 5000 rows × 80 columns per tab.
      const trim = rows => rows.slice(0, 5000).map(r => { let n = Math.min(r.length, 80); while (n && (r[n - 1] === '' || r[n - 1] == null)) n--; return r.slice(0, n); });
      await putSetting(DATA, {fetchedAt: at, tabs: Object.fromEntries(tabs.map(t => [t.name, {name: t.name, rows: trim(t.rows)}]))});
      await putSetting(SOURCE, {...source, title, allTabs, syncedAt: at, error: null, errorAt: null});
      cache = null;
    } catch (err) {
      await putSetting(SOURCE, {...source, error: err.message, errorAt: new Date().toISOString()});
      throw err instanceof HttpError ? err : new HttpError(err.status ?? 502, err.message);
    }
  })().finally(() => { syncing = null; });
}

export async function connectSheet(body) {
  const url = String(body?.url ?? '').trim();
  if (!url) { await putSetting(SOURCE, null); return topicsData(); }   // disconnect
  const sid = sheetId(url);
  if (!sid) throw new HttpError(400, 'Paste the Google Sheet link (https://docs.google.com/spreadsheets/d/…).');
  await putSetting(SOURCE, {id: sid, url: 'https://docs.google.com/spreadsheets/d/' + sid + '/edit'});
  await syncSheet().catch(() => {});   // the error is saved and shown on the page
  return topicsData();
}

export async function syncNow() {
  await syncSheet().catch(() => {});
  return topicsData();
}

// Every few minutes: sync when the last one is 30 minutes old. With several nodes, only the one holding the lease does it.
let timer = null, first = null;
async function tick() {
  try {
    const source = await getSetting(SOURCE);
    if (!source?.id || !account()) return;
    const last = Date.parse(source.errorAt && source.errorAt > (source.syncedAt ?? '') ? source.errorAt : source.syncedAt ?? 0) || 0;
    // also right away when a rule's tab hasn't been read yet (a new rule, or the first start after an update)
    const data = await loadData(), rules = await readRules(await ownChannels());
    const missing = Object.values(rules.channels).some(r => [...r.tabs, ...r.history].some(t => !data.tabs[t])) && !source.error;
    if ((Date.now() - last < EVERY && !missing) || !await claim('topics-sheet', 10 * 60e3)) return;
    await syncSheet();
  } catch {}
}
export async function startTopicsSync() {
  stopTopicsSync(); timer = setInterval(tick, 5 * 60e3); first = setTimeout(tick, 30e3);
  remoteRun(`DELETE FROM settings WHERE key='topics.sheet'`).catch(() => {});   // the old .xlsx upload copy is no longer used
}
export function stopTopicsSync() { clearInterval(timer); clearTimeout(first); timer = first = null; }
