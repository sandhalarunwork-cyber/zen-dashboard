// Topics: your own topic names in categories, per channel, each looked up in the team's content calendar (a Google
// Sheet read every 30 minutes, read-only) to show its Live Date and Long Published status. Each channel has its own
// sheet rules: which tabs, which columns, which rows count, what the status words mean, which dates. Server: server/topics.js.
import React, {useEffect, useMemo, useState} from 'react';
import {Avatar, ago, api as rawApi, ask, pref, setPref, toast} from '../shared.jsx';

// ---------- loading ----------
// Every request this page makes is counted, so the loading bar shows whenever any of them is still running.
let pending = 0;
const watchers = new Set();
const bump = n => { pending += n; watchers.forEach(f => f(pending)); };
function api(...args) { bump(1); return rawApi(...args).finally(() => bump(-1)); }
function useBusy() {
  const [n, setN] = useState(pending);
  useEffect(() => { watchers.add(setN); return () => watchers.delete(setN); }, []);
  return n > 0;
}
// A bar that runs fast, then slows as it nears the end (real progress is unknown), and fills and fades when done.
function LoadBar({active, inline = false}) {
  const [phase, setPhase] = useState('idle');
  useEffect(() => {
    if (active) { setPhase('start'); const r = setTimeout(() => setPhase('run'), 30); return () => clearTimeout(r); }
    setPhase(p => p === 'idle' ? p : 'done');
    const t = setTimeout(() => setPhase('idle'), 600);
    return () => clearTimeout(t);
  }, [active]);
  return <div className={'tp-loadbar '+phase+(inline ? ' inline' : '')} role="progressbar" aria-label="Loading" aria-busy={active} aria-hidden={phase === 'idle'}><i/></div>;
}
function LoadingView() {
  return <div className="tp-loading" aria-live="polite">
    <div className="card tp-loadcard">
      <div className="tp-loadhead"><b>Loading the topics calendar</b><span className="muted small">Reading your topics and the latest sheet sync…</span></div>
      <LoadBar active inline/>
    </div>
    <div className="tp-sk-chans">{[0, 1, 2, 3].map(i => <div key={i} className="tp-sk-chan"><span className="sk tp-sk-av"/><span className="tp-sk-lines"><span className="sk" style={{width:'70%'}}/><span className="sk" style={{width:'45%'}}/></span></div>)}</div>
    <div className="card">
      <span className="sk" style={{width:180, height:20, marginBottom:16}}/>
      <div className="tp-tiles">{[0, 1, 2, 3].map(i => <span key={i} className="sk tp-sk-tile"/>)}</div>
      {[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="tp-sk-row" style={{opacity:1 - i * .13}}><span className="sk"/><span className="sk"/><span className="sk"/></div>)}
    </div>
  </div>;
}

const DAY = 864e5;
const at = d => new Date(d + 'T00:00:00');
const fmtDate = d => at(d).toLocaleDateString('en-IN', {day:'numeric', month:'short', year:'numeric'});
const daysFrom = d => Math.round((at(d) - new Date(new Date().toDateString())) / DAY);
const rel = d => { const n = daysFrom(d); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n > 0 ? 'in '+n+' days' : -n+' days ago'; };
const letter = i => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };

const PERIODS = [['month', 'This month'], ['month2', 'This + next month'], ['window', '30 days either side'], ['all', 'Any date']];
const MISSING = {month:'Not this month', month2:'Not in these months', window:'Not in ±30 days', all:'Not in the sheet'};
const OPS = [['is', 'is'], ['is_not', 'is not'], ['contains', 'contains'], ['not_contains', 'doesn’t contain'], ['empty', 'is empty'], ['not_empty', 'is not empty']];
const DEFAULT_RULE = {history:[], columns:{}, filters:[], published:['Done', 'Yes', 'Published', 'Live'], skip:['NA', 'N/A', '-', 'Not needed'], period:'month'};
function rangeLabel(range, period) {
  if (!range) return 'Any date';
  const a = at(range.from), b = at(range.to), o = {day:'numeric', month:'short'};
  if (period === 'month') return a.toLocaleDateString('en-IN', {month:'long', year:'numeric'});
  if (period === 'month2') return a.toLocaleDateString('en-IN', {month:'short'})+' – '+b.toLocaleDateString('en-IN', {month:'short', year:'numeric'});
  return a.toLocaleDateString('en-IN', o)+' – '+b.toLocaleDateString('en-IN', o);
}
const rowLink = (google, gids, h) => google.url && gids[h.tab] != null ? `${google.url}#gid=${gids[h.tab]}&range=A${h.row}` : null;

// The occurrence a topic row shows: the newest dated one, else the first listed.
const main = t => t.hits.find(h => h.date) ?? t.hits[0] ?? null;
// done | upcoming | overdue | na | other | unscheduled | missing
function hitState(h) {
  if (!h) return 'missing';
  if (h.status === 'done' || h.status === 'na' || h.status === 'other') return h.status;
  if (!h.date) return 'unscheduled';
  return daysFrom(h.date) >= 0 ? 'upcoming' : 'overdue';
}
const state = t => hitState(main(t));
const STATUS = {done:['Published', 'chip chip-up'], upcoming:['Scheduled', 'chip'], overdue:['Not published', 'chip chip-hot'], na:['N/A', 'chip chip-low'], unscheduled:['No date', 'chip chip-low']};
function Status({h, s, missing}) {
  if (s === 'other') return <span className="chip" title="As written in the sheet">{h.published}</span>;
  const [text, cls] = s === 'missing' ? [missing, 'chip chip-low'] : STATUS[s];
  return <span className={cls}>{text}</span>;
}
const DateCell = ({h}) => !h ? <span className="muted">—</span>
  : h.date ? <span className="tp-date"><b>{fmtDate(h.date)}</b><span className="muted small">{rel(h.date)}</span></span>
  : <span className="muted">{h.rawDate || 'No date'}</span>;
// How long ago, in plain words: "3 months ago", "1 year 2 months ago".
function since(d) {
  const a = at(d), b = new Date(), m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0);
  if (m < 1) return rel(d);
  const y = Math.floor(m / 12), r = m % 12, pl = (n, w) => n+' '+w+(n === 1 ? '' : 's');
  return (y ? pl(y, 'year')+(r ? ' '+pl(r, 'month') : '') : pl(m, 'month'))+' ago';
}
// The last time the same topic went out, leaving out the row shown as this month's entry.
const lastPub = t => { const m = main(t); return (t.past ?? []).find(p => !(m && p.tab === m.tab && p.row === m.row)) ?? null; };
const Where = ({h, link}) => <>{h.tab} · {link ? <a href={link} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} title="Open this row in the sheet">row {h.row}</a> : 'row '+h.row}</>;

// ---------- topics ----------
const short = d => at(d).toLocaleDateString('en-IN', {weekday:'short', day:'numeric', month:'short'});
const LABEL = {done:'Published', upcoming:'Scheduled', overdue:'Not published yet', na:'Not needed', unscheduled:'No date yet'};
// The line under a status: when, in words.
function when(h, s) {
  if (!h) return '';
  if (!h.date) return h.rawDate ? 'Date cell says “'+h.rawDate+'”' : '';
  const n = daysFrom(h.date);
  if (s === 'overdue') return short(h.date)+' · '+(-n)+' day'+(n === -1 ? '' : 's')+' late';
  return short(h.date)+' · '+rel(h.date);
}
const Badge = ({s, h, missing}) => <span className={'tp-badge tp-'+s} title={s === 'other' ? 'As written in the sheet' : undefined}>
  <i aria-hidden="true"/>{s === 'other' ? h.published : s === 'missing' ? missing : LABEL[s]}</span>;
const same = (a, b) => a && b && a.tab === b.tab && a.row === b.row;

function TopicItem({t, open, onToggle, onRemove, missing, label, link}) {
  const h = main(t), s = state(t), last = lastPub(t), id = 'tp-more-'+t.id;
  const before = (t.past ?? []).filter(p => !t.hits.some(x => same(x, p)));
  return <li className={'tp-item'+(open ? ' open' : '')}>
    <button className="tp-line" onClick={onToggle} aria-expanded={open} aria-controls={id}>
      <span className="tp-name"><b>{t.name}</b>
        {t.match === 'close' && h && <small className="tp-close" title="No exact match in the sheet; this is the closest row">close match · “{h.topic}”</small>}</span>
      {t.pending ? <><span className="tp-cell" data-label="This month"><span className="sk tp-sk-cell"/><span className="sk tp-sk-cell sm"/></span>
        <span className="tp-cell" data-label="Last published"><span className="sk tp-sk-cell"/><span className="sk tp-sk-cell sm"/></span></> : <>
      <span className="tp-cell" data-label="This month"><Badge s={s} h={h} missing={missing}/><small>{when(h, s)}</small></span>
      <span className="tp-cell" data-label="Last published">{last
        ? <><b>{fmtDate(last.date)}</b><small>{since(last.date)}</small></>
        : <span className="muted">Never before</span>}</span></>}
      <span className="tp-chev" aria-hidden="true"/>
    </button>
    {open && <TopicDetail id={id} t={t} h={h} s={s} last={last} before={before} missing={missing} label={label} link={link} onRemove={onRemove}/>}
  </li>;
}

const daysBetween = (a, b) => Math.round((at(b) - at(a)) / DAY);
const span = n => n < 45 ? n+' days' : n < 330 ? '~'+Math.round(n / 30.4)+' months' : '~'+(Math.round(n / 36.5) / 10)+' years';

function TopicDetail({id, t, h, s, last, before, missing, label, link, onRemove}) {
  // every published date, oldest first, for "how often"
  const pubs = [...before.map(x => x.date), ...t.hits.filter(x => hitState(x) === 'done' && x.date).map(x => x.date)].sort();
  const gaps = pubs.slice(1).map((d, i) => daysBetween(pubs[i], d)).filter(n => n > 0);
  const avg = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null;
  const gapToThis = last && h?.date ? daysBetween(last.date, h.date) : null;
  const rows = [...t.hits.map(x => ({x, s:hitState(x), now:true})), ...before.map(x => ({x, s:'done'}))];
  const planned = h && s !== 'missing' ? h : null;
  const sheetName = x => x.sheet && x.sheet.toLowerCase() !== x.topic.toLowerCase() ? x.sheet : null;
  const Field = ({label, children}) => <div className="tp-f"><span>{label}</span><div>{children}</div></div>;
  return <div className={'tp-more tp-'+s} id={id}>
    <div className="tp-fields">
      <Field label="Live date">{planned?.date ? <><b>{fmtDate(planned.date)}</b><small><Badge s={s} h={planned} missing={missing}/> · {rel(planned.date)}</small></>
        : planned ? <><b>No date yet</b><small><Badge s={s} h={planned} missing={missing}/></small></> : <><b className="muted">{missing}</b><small>no row in the sheet</small></>}</Field>
      <Field label="Last live date">{last ? <><b>{fmtDate(last.date)}</b><small>{since(last.date)}</small></> : <b className="muted">Never before</b>}</Field>
      <Field label="Frequency">{avg != null ? <><b>Every {span(avg)}</b><small>{pubs.length} times published</small></>
        : <><b className="muted">{pubs.length === 1 ? 'Once so far' : 'Not yet'}</b><small>{pubs.length} time{pubs.length === 1 ? '' : 's'} published</small></>}</Field>
      <Field label="Planned video’s topic">{planned ? <><b>{planned.topic}</b>{sheetName(planned) && <small>Sheet name: {sheetName(planned)}</small>}</> : <b className="muted">—</b>}</Field>
      <Field label="Last video’s topic">{last ? <><b>{last.topic}</b>{sheetName(last) && <small>Sheet name: {sheetName(last)}</small>}</> : <b className="muted">—</b>}</Field>
    </div>
    <details className="tp-rows">
      <summary>More details</summary>
      {gapToThis != null && gapToThis > 0 && <p className="small muted">{span(gapToThis)} between the last video and this one.</p>}
      {t.match === 'close' && h && <p className="small muted">No exact match for “{t.name}” — this is the closest row in the sheet.</p>}
      {rows.length > 0 && <table className="tp-rtable"><tbody>{rows.map(({x, s: xs, now: cur}, i) => <tr key={i} className={'tp-'+xs}>
        <td><i aria-hidden="true"/>{x.date ? fmtDate(x.date) : x.rawDate || 'No date'}</td>
        <td>{cur ? <Badge s={xs} h={x} missing={missing}/> : <span className="muted">{x.published}</span>}</td>
        <td>{x.topic}{sheetName(x) && <span className="muted"> · sheet name “{x.sheet}”</span>}</td>
        <td className="num"><Where h={x} link={link(x)}/></td></tr>)}</tbody></table>}
      <div className="tp-more-foot"><button className="link-btn danger" onClick={onRemove}>Remove topic</button></div>
    </details>
  </div>;
}

const SORTS = [['sheet', 'Order added'], ['date', 'Live date'], ['last', 'Longest since published'], ['name', 'Name']];
function sortTopics(list, by) {
  const k = {date: t => main(t)?.date ?? '9999', last: t => lastPub(t)?.date ?? '', name: t => t.name}[by];
  return k ? [...list].sort((a, b) => k(a).localeCompare(k(b), 'en', {numeric:true})) : list;
}

function Category({cat, period, label, link, onChange, onRename, onDelete}) {
  const [text, setText] = useState(''), [filter, setFilter] = useState('all'), [q, setQ] = useState('');
  const [open, setOpen] = useState(() => new Set()), [sort, setSortBy] = useState(() => pref('topicsSort', 'sheet'));
  const counts = useMemo(() => cat.topics.reduce((a, t) => { const s = state(t); a[s] = (a[s] ?? 0) + 1; return a; }, {}), [cat.topics]);
  const missing = MISSING[period] ?? MISSING.month;
  const needle = q.trim().toLowerCase();
  const shown = sortTopics(cat.topics.filter(t => (filter === 'all' || state(t) === filter) && (!needle || t.name.toLowerCase().includes(needle))), sort);
  const allOpen = shown.length > 0 && shown.every(t => open.has(t.id));
  const toggle = id => setOpen(o => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const tiles = [['done', 'Published', 'this month'], ['upcoming', 'Scheduled', 'date still ahead'], ['overdue', 'Not published yet', 'date has passed'], ['missing', missing, 'no row in the sheet']];
  function add(e) {
    e.preventDefault();
    const have = new Set(cat.topics.map(t => t.name.toLowerCase()));
    const names = [...new Set(text.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(s => s && !have.has(s.toLowerCase())))];
    if (!names.length) return toast(text.trim() ? 'Those topics are already in '+cat.name : 'Type a topic name first');
    // shown at once as "not found" until the server's reply fills in the lookup
    onChange([...cat.topics, ...names.map((name, i) => ({id:Date.now().toString(36)+i, name, match:'none', hits:[], past:[], pending:true}))]);
    setText('');
  }
  const form = <form className="tp-add" onSubmit={add}>
    <textarea rows={Math.min(6, Math.max(1, text.split('\n').length))} value={text} onChange={e => setText(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) add(e); }}
      placeholder="Add a topic, e.g. Laptop Under 80000 (paste several, one per line)" aria-label={'Add topics to '+cat.name}/>
    <button className="btn primary">Add</button>
  </form>;
  return <section className="card tp-cat">
    <div className="card-head">
      <div><h2>{cat.name} <span className="muted tp-month">· {label}</span></h2>
        <span className="muted small">{cat.topics.length} topic{cat.topics.length === 1 ? '' : 's'}</span></div>
      <div className="row"><button className="link-btn" onClick={onRename}>Rename</button><button className="link-btn danger" onClick={onDelete}>Delete category</button></div>
    </div>
    {!cat.topics.length ? <>{form}<p className="muted small">Add the topics you plan for {cat.name}. Each one is looked up in the sheet: whether it’s scheduled or published this month, and when it was last published.</p></> : <>
      <div className="tp-tiles" role="group" aria-label="Filter by status">{tiles.map(([k, l, hint]) =>
        <button key={k} className={'tp-tile tp-'+k} aria-pressed={filter === k} onClick={() => setFilter(filter === k ? 'all' : k)} title={filter === k ? 'Show all' : 'Show only these'}>
          <b>{counts[k] ?? 0}</b><span>{l}</span><small>{hint}</small></button>)}</div>
      <div className="tp-bar">
        <input className="tp-input tp-search" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a topic" aria-label="Find a topic"/>
        {filter !== 'all' && <button className="chip-btn" onClick={() => setFilter('all')}>{tiles.find(x => x[0] === filter)?.[1]} ✕</button>}
        <span className="tp-grow"/>
        <label className="muted small tp-sort">Sort <select className="tp-select" value={sort} onChange={e => { setSortBy(e.target.value); setPref('topicsSort', e.target.value); }}>
          {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <button className="btn" disabled={!shown.length} onClick={() => setOpen(allOpen ? new Set() : new Set(shown.map(t => t.id)))}>{allOpen ? 'Collapse all' : 'Expand all'}</button>
      </div>
      <div className="tp-heads" aria-hidden="true"><span>Topic</span><span>This month</span><span>Last published</span><span/></div>
      <ul className="tp-list">{shown.map(t => <TopicItem key={t.id} t={t} missing={missing} label={label} link={link} open={open.has(t.id)} onToggle={() => !t.pending && toggle(t.id)}
        onRemove={() => onChange(cat.topics.filter(x => x.id !== t.id), 'Removed '+t.name)}/>)}</ul>
      {!shown.length && <p className="muted small tp-none">No topics match. <button className="link-btn" onClick={() => { setFilter('all'); setQ(''); }}>Show all</button></p>}
      {form}
    </>}
  </section>;
}

// ---------- sheet rules ----------
function WordsInput({value, onChange, ...rest}) {
  const [text, setText] = useState(value.join(', '));
  useEffect(() => { if (value.join(',') !== text.split(',').map(s => s.trim()).filter(Boolean).join(',')) setText(value.join(', ')); }, [value.join(',')]);
  return <input {...rest} value={text} onChange={e => { setText(e.target.value); onChange(e.target.value.split(',').map(s => s.trim()).filter(Boolean)); }}/>;
}

function RulesEditor({channel, channels, allTabs, google, gids, onSaved, onClose}) {
  const [draft, setDraft] = useState(() => structuredClone(channel.rule));
  const [preview, setPreview] = useState(null), [loading, setLoading] = useState(true), [saving, setSaving] = useState(false);
  const key = JSON.stringify(draft), dirty = key !== JSON.stringify(channel.rule);
  useEffect(() => {
    let off = false; setLoading(true);
    const t = setTimeout(() => api('/api/topics/preview', {method:'POST', body:JSON.stringify({channel:channel.id, rule:draft})})
      .then(p => { if (!off) setPreview(p); }, err => { if (!off) setPreview({error:err.message, tabs:[], sample:[], count:0}); })
      .finally(() => { if (!off) setLoading(false); }), 350);
    return () => { off = true; clearTimeout(t); };
  }, [key]);
  const set = patch => setDraft(d => ({...d, ...patch}));
  const toggleTab = name => set(draft.tabs.includes(name) ? {tabs:draft.tabs.filter(t => t !== name)} : {tabs:[...draft.tabs, name], history:draft.history.filter(t => t !== name)});
  const toggleOld = name => set({history:draft.history.includes(name) ? draft.history.filter(t => t !== name) : [...draft.history, name]});
  const read = [...draft.tabs, ...draft.history];
  const setCol = (tab, k, v) => setDraft(d => ({...d, columns:{...d.columns, [tab]:{...(d.columns[tab] ?? {}), [k]:v === '' ? null : Number(v)}}}));
  const setFilter = (i, patch) => set({filters:draft.filters.map((f, j) => j === i ? {...f, ...patch} : f)});
  const usedBy = name => channels.filter(c => c.id !== channel.id && c.rule.tabs.includes(name)).map(c => c.name);
  const tabs = [...draft.tabs.filter(n => !allTabs.some(t => t.name === n)).map(name => ({name})), ...allTabs]
    .sort((a, b) => (draft.tabs.includes(b.name) - draft.tabs.includes(a.name)));
  const labels = [...new Set((preview?.tabs ?? []).flatMap(t => (t.headers ?? []).flatMap(h => h.label ? h.label.split(' / ') : [])))];
  const copyFrom = channels.filter(c => c.id !== channel.id && c.rule.tabs.length);
  async function save() {
    setSaving(true);
    try { onSaved(await api('/api/topics/rules', {method:'POST', body:JSON.stringify({channel:channel.id, rule:draft})})); toast('Saved sheet rules for '+channel.name); onClose(); }
    catch (err) { toast(err.message, {kind:'error'}); }
    finally { setSaving(false); }
  }
  const close = async () => { if (!dirty || await ask('Discard your changes to '+channel.name+'’s sheet rules?', 'Discard')) onClose(); };

  return <section className="card tp-rules">
    <div className="card-head"><div><h2>Sheet rules · {channel.name}</h2><span className="muted small">Which rows of the calendar belong to {channel.name}, and how to read them. Changes show in the preview below before you save.</span></div>
      <div className="row">{copyFrom.length > 0 && <select className="tp-select" value="" onChange={e => { const c = copyFrom.find(x => x.id === Number(e.target.value)); if (c) setDraft({...structuredClone(c.rule), tabs:draft.tabs}); }} aria-label="Copy rules from another channel">
        <option value="">Copy settings from…</option>{copyFrom.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
        <button className="link-btn" onClick={() => setDraft({...structuredClone(DEFAULT_RULE), tabs:draft.tabs})}>Reset to defaults</button></div></div>

    <div className="tp-step"><h3>1. Tabs</h3><p className="muted small">Pick the tab(s) where {channel.name}’s videos are planned.</p>
      {!allTabs.length ? <p className="muted">{google.url ? 'The sheet hasn’t been read yet. Press Sync now above.' : 'Connect the Google Sheet first (above).'}</p>
        : <div className="chips tp-tabs">{tabs.map(t => { const on = draft.tabs.includes(t.name), others = usedBy(t.name);
          return <label key={t.name} className={'chip tp-tab'+(on ? ' on' : '')} title={others.length ? 'Also used by '+others.join(', ') : ''}>
            <input type="checkbox" checked={on} onChange={() => toggleTab(t.name)}/>{t.name}{others.length > 0 && <span className="muted"> · {others.join(', ')}</span>}</label>; })}</div>}
      {allTabs.length > 0 && draft.tabs.length > 0 && <>
        <p className="muted small tp-oldhint"><b>Older tabs, for “Last published”.</b> Optional. Rows here never count as this month’s; they are only searched for the last time a topic was published (same Topic name or Sheet name, marked published, live date before today).</p>
        <div className="chips tp-tabs">{[...draft.history.filter(n => !allTabs.some(t => t.name === n)).map(name => ({name})), ...allTabs].filter(t => !draft.tabs.includes(t.name)).map(t => { const on = draft.history.includes(t.name);
          return <label key={t.name} className={'chip tp-tab'+(on ? ' on' : '')}><input type="checkbox" checked={on} onChange={() => toggleOld(t.name)}/>{t.name}</label>; })}</div></>}
    </div>

    {draft.tabs.length > 0 && <div className="tp-step"><h3>2. Columns</h3><p className="muted small">Found automatically from the header row. Change one only if it picked the wrong column.</p>
      {read.map(name => { const t = preview?.tabs.find(x => x.name === name), cfg = draft.columns[name] ?? {}, old = draft.history.includes(name);
        const opt = c => c >= 0 ? (t.headers[c] ? t.headers[c].letter+(t.headers[c].label ? ' · '+t.headers[c].label : '') : letter(c)) : 'not found';
        return <div key={name} className="tp-rtab">
          <div className="tp-rtab-head"><b>{name}</b>{old && <span className="pill">older · last published only</span>}{t && !t.missing && !old && <span className="muted small">{t.kept} of {t.rows} rows count</span>}
            {gids[name] != null && <a className="link-btn" href={`${google.url}#gid=${gids[name]}`} target="_blank" rel="noreferrer">Open tab</a>}</div>
          {t?.problems?.map((p, i) => <div key={i} className="tp-problem">{p}</div>)}
          {!t ? <span className="muted small">{loading ? 'Reading…' : ''}</span> : !t.missing && <div className="tp-cols">
            {[['topic', 'Topic'], ['date', 'Live date'], ['published', 'Published'], ['sheet', 'Sheet name']].map(([k, l]) => <label key={k}>{l}
              <select className="tp-select" value={cfg[k] ?? ''} onChange={e => setCol(name, k, e.target.value)}>
                <option value="">Auto: {opt(t.auto[k])}</option>
                {t.headers.map(h => <option key={h.col} value={h.col}>{h.letter}{h.label ? ' · '+h.label : ''}</option>)}
              </select></label>)}
            <label>Header rows<select className="tp-select" value={cfg.headerRows ?? ''} onChange={e => setCol(name, 'headerRows', e.target.value)}>
              <option value="">Auto: {t.autoHeaderRows}</option>{[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
          </div>}
        </div>; })}
    </div>}

    {draft.tabs.length > 0 && <div className="tp-step"><h3>3. Only rows where</h3><p className="muted small">Optional. For example <b>Category is Long</b> to leave out Shorts. Separate several values with commas. A condition is skipped for a tab that has no such column.</p>
      {draft.filters.map((f, i) => <div key={i} className="tp-cond">
        <input list={'tp-labels-'+channel.id} value={f.column} onChange={e => setFilter(i, {column:e.target.value})} placeholder="Column, e.g. Category" aria-label="Column"/>
        <select className="tp-select" value={f.op} onChange={e => setFilter(i, {op:e.target.value})} aria-label="Condition">{OPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {f.op !== 'empty' && f.op !== 'not_empty' && <input value={f.value} onChange={e => setFilter(i, {value:e.target.value})} placeholder="Value, e.g. Long" aria-label="Value"/>}
        <button className="link-btn danger" onClick={() => set({filters:draft.filters.filter((_, j) => j !== i)})}>Remove</button>
      </div>)}
      <datalist id={'tp-labels-'+channel.id}>{labels.map(l => <option key={l} value={l}/>)}</datalist>
      <button className="link-btn" onClick={() => set({filters:[...draft.filters, {column:'', op:'is', value:''}]})}>+ Add condition</button>
    </div>}

    {draft.tabs.length > 0 && <div className="tp-step"><h3>4. Status words</h3><p className="muted small">What the Published column says. Not case sensitive. Empty means not published yet; any other text is shown as written.</p>
      <div className="tp-words">
        <label>Counts as <b>published</b><WordsInput value={draft.published} onChange={v => set({published:v})} placeholder="Done, Yes"/></label>
        <label>Counts as <b>not needed</b><WordsInput value={draft.skip} onChange={v => set({skip:v})} placeholder="NA, N/A"/></label>
      </div></div>}

    {draft.tabs.length > 0 && <div className="tp-step"><h3>5. Dates</h3><p className="muted small">Which live dates count. Topics with no row in this window show as “{MISSING[draft.period]}”.</p>
      <div className="seg" role="tablist" aria-label="Dates">{PERIODS.map(([k, l]) => <button key={k} role="tab" aria-pressed={draft.period === k} onClick={() => set({period:k})}>{l}</button>)}</div></div>}

    {draft.tabs.length > 0 && <div className="tp-step"><h3>Preview {loading && <span className="spinner sm"/>}</h3>
      {preview?.error && <div className="tp-problem">{preview.error}</div>}
      {preview && <p className="small"><b>{preview.count}</b> rows count for {channel.name} · {rangeLabel(preview.range, draft.period)}{preview.count > preview.sample.length ? ' · newest '+preview.sample.length+' shown' : ''} · <b>{preview.published ?? 0}</b> published rows searched for “Last published”{draft.history.length ? '' : ' (add older tabs in step 1 to look further back)'}</p>}
      {preview?.sample.length > 0 && <div className="table-wrap"><table className="qtable tp-preview"><thead><tr><th>Topic</th><th>Live date</th><th>Status</th><th>Where</th></tr></thead>
        <tbody>{preview.sample.map((h, i) => <tr key={i}><td>{h.topic}</td><td><DateCell h={h}/></td><td><Status h={h} s={hitState(h)} missing=""/></td>
          <td className="muted"><Where h={h} link={rowLink(google, gids, h)}/></td></tr>)}</tbody></table></div>}
    </div>}

    <div className="row end"><button className="btn" onClick={close}>Cancel</button>
      <button className="btn primary" disabled={!dirty || saving} onClick={save}>{saving ? <span className="spinner"/> : 'Save rules'}</button></div>
  </section>;
}

// ---------- the Google Sheet connection ----------
const copy = text => navigator.clipboard.writeText(text).then(() => toast('Copied '+text), () => toast('Copy failed', {kind:'error'}));
function GoogleSheet({google, onData}) {
  const [url, setUrl] = useState(''), [editing, setEditing] = useState(false), [busy, setBusy] = useState(null);
  const run = async (what, path, body) => {
    setBusy(what);
    try { const d = await api(path, {method:'POST', body:JSON.stringify(body ?? {})}); onData(d); setEditing(false);
      if (d.google.error) toast(d.google.error, {kind:'error'}); else if (what !== 'off') toast('Synced from Google Sheets'); }
    catch (err) { toast(err.message, {kind:'error'}); }
    finally { setBusy(null); }
  };
  if (!google.email) return <div className="card"><h2>Connect the Google Sheet (read-only)</h2>
    <p className="muted">The dashboard reads the calendar itself every {google.every} minutes through a Google <b>service account</b>, a robot account that can only view. One-time setup:</p>
    <ol className="tp-steps">
      <li>In <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">Google Cloud Console</a>, create a project (or pick one) and enable the <b>Google Sheets API</b> (APIs &amp; Services → Library).</li>
      <li>IAM &amp; Admin → Service Accounts → <b>Create service account</b>. No roles are needed.</li>
      <li>Open the service account → <b>Keys → Add key → JSON</b>. Save the file as <code>data/google-service-account.json</code> in the dashboard folder.</li>
      <li>Restart the dashboard and come back here: the page shows the robot’s email to share the sheet with (as <b>Viewer</b>).</li>
    </ol></div>;
  const share = <span className="muted small">Share the sheet as <b>Viewer</b> with <button className="link-btn tp-email" onClick={() => copy(google.email)} title="Copy">{google.email}</button></span>;
  if (!google.url || editing) return <div className="card"><h2>Connect the Google Sheet</h2><p>{share}</p>
    <form className="row tp-connect" onSubmit={e => { e.preventDefault(); run('connect', '/api/topics/source', {url}); }}>
      <input value={url} onChange={e => setUrl(e.target.value)} placeholder="Paste the Google Sheet link" aria-label="Google Sheet link" required/>
      <button className="btn primary" disabled={!!busy}>{busy === 'connect' ? <span className="spinner"/> : 'Connect'}</button>
      {google.url && <button type="button" className="btn" onClick={() => setEditing(false)}>Cancel</button>}
    </form></div>;
  return <div className="tp-google">
    <span className={'dot '+(google.error ? 'bad' : 'ok')}/>
    <span className="small"><b>{google.title ?? 'Google Sheet'}</b> · {google.error ? <b className="tp-err">not synced</b> : <>synced {google.syncedAt ? ago(google.syncedAt) : '—'}</>} · every {google.every} min</span>
    <button className="btn" disabled={!!busy} onClick={() => run('sync', '/api/topics/sync')}>{busy === 'sync' ? <><span className="spinner"/> Syncing…</> : 'Sync now'}</button>
    <a className="link-btn" href={google.url} target="_blank" rel="noreferrer">Open sheet</a>
    <button className="link-btn" onClick={() => { setUrl(google.url); setEditing(true); }}>Change</button>
    <button className="link-btn danger" onClick={async () => { if (await ask('Disconnect the Google Sheet? The last synced data stays until you connect again.', 'Disconnect')) run('off', '/api/topics/source', {url:''}); }}>Disconnect</button>
    {google.error && <div className="notice tp-notice">{google.error}{/not shared/.test(google.error) && <> {share}</>}</div>}
  </div>;
}

// ---------- page ----------
function TopicsPage({own = []}) {
  const [data, setData] = useState(null), [error, setError] = useState(null), [naming, setNaming] = useState(null);
  const [catIds, setCatIds] = useState({}), [editing, setEditing] = useState(false);
  const [chanId, setChan] = useState(() => pref('topicsChannel', null));
  const busy = useBusy();
  useEffect(() => { api('/api/topics').then(setData, err => setError(err.message)); }, []);
  // Category edits send the whole list; the reply carries the fresh lookups.
  const save = async (categories, message) => {
    const before = data;
    setData(d => ({...d, categories}));
    try { setData(await api('/api/topics', {method:'POST', body:JSON.stringify({categories})})); if (message) toast(message); }
    catch (err) { setData(before); toast(err.message, {kind:'error'}); }
  };
  if (error) return <div className="notice">{error}</div>;
  if (!data) return <><LoadBar active={busy}/><LoadingView/></>;
  const {google, categories, channels, allTabs} = data;
  const gids = Object.fromEntries(allTabs.map(t => [t.name, t.gid]));
  const link = h => rowLink(google, gids, h);
  const list = channels.map(c => ({...(own.find(o => o.id === c.id) ?? {color:'#888'}), ...c}));
  const chan = list.find(c => c.id === chanId) ?? list[0];
  if (!chan) return <div className="card"><h2>No channels yet</h2><p className="muted">Add your channels first; topics are kept per channel.</p></div>;
  const pick = id => { setChan(id); setPref('topicsChannel', id); setEditing(false); setNaming(null); };
  const cats = categories.filter(c => c.channel === chan.id);
  const cat = cats.find(c => c.id === catIds[chan.id]) ?? cats[0];
  const setUp = chan.rule.tabs.length > 0;
  function nameDone(e) {
    e.preventDefault();
    const name = naming.name.trim(); if (!name) return setNaming(null);
    if (cats.some(c => c.name.toLowerCase() === name.toLowerCase() && c.id !== naming.id)) return toast('There is already a category called '+name, {kind:'error'});
    if (naming.id) save(categories.map(c => c.id === naming.id ? {...c, name} : c));
    else { const id = Date.now().toString(36); save([...categories, {id, name, channel:chan.id, topics:[]}]); setCatIds(x => ({...x, [chan.id]:id})); }
    setNaming(null);
  }
  const problems = chan.tabs.flatMap(t => t.problems ?? []);
  return <>
    <LoadBar active={busy}/>
    <GoogleSheet google={google} onData={setData}/>
    <div className="rk-chans tp-chans" role="tablist" aria-label="Channel">{list.map(c =>
      <button key={c.id} role="tab" className="rk-chan" aria-pressed={c.id === chan.id} onClick={() => pick(c.id)}>
        <Avatar channel={c} size={36}/><span><b>{c.name}</b><small>{c.rule.tabs.length ? c.rule.tabs.join(', ') : 'No sheet rules yet'}</small></span></button>)}</div>
    <div className="toolbar spread">
      <div className="row">
        {cats.length > 0 && <div className="seg" role="tablist" aria-label="Category">{cats.map(c =>
          <button key={c.id} role="tab" aria-pressed={c.id === cat?.id} onClick={() => setCatIds(x => ({...x, [chan.id]:c.id}))}>{c.name} <span className="muted">{c.topics.length}</span></button>)}</div>}
        {naming ? <form className="row" onSubmit={nameDone}><input className="tp-input" autoFocus value={naming.name} onChange={e => setNaming({...naming, name:e.target.value})} onKeyDown={e => e.key === 'Escape' && setNaming(null)} placeholder="Category name, e.g. Laptops" maxLength="60"/>
            <button className="btn primary">{naming.id ? 'Rename' : 'Create'}</button><button type="button" className="btn" onClick={() => setNaming(null)}>Cancel</button></form>
          : <button className="rk-addcat" onClick={() => setNaming({id:null, name:''})}>+ Category</button>}
      </div>
      <div className="row">
        {setUp && <span className="muted small">{chan.rule.tabs.join(', ')} · {PERIODS.find(p => p[0] === chan.rule.period)?.[1]}{chan.rule.filters.length ? ' · '+chan.rule.filters.length+' condition'+(chan.rule.filters.length === 1 ? '' : 's') : ''} · {chan.rows} rows</span>}
        <button className={'btn'+(editing ? ' primary' : '')} onClick={() => setEditing(!editing)}>Sheet rules</button>
      </div>
    </div>
    {problems.length > 0 && !editing && <div className="notice">{chan.name}’s sheet rules need a look: {problems[0]} <button className="link-btn" onClick={() => setEditing(true)}>Open sheet rules</button></div>}
    {editing && <RulesEditor key={chan.id} channel={chan} channels={list} allTabs={allTabs} google={google} gids={gids} onSaved={setData} onClose={() => setEditing(false)}/>}
    {!setUp && !editing && <div className="card"><h2>Set up {chan.name}’s sheet rules</h2>
      <p className="muted">Pick which tab(s) of the calendar hold {chan.name}’s videos. Columns are found automatically; you can add conditions (for example only Long videos) and choose which dates count.</p>
      <button className="btn primary" onClick={() => setEditing(true)}>Set up sheet rules</button></div>}
    {!cats.length ? <div className="card"><h2>No categories for {chan.name} yet</h2><p className="muted">Create a category such as <b>Laptops</b> or <b>Tablets</b>, then add topic names to it.</p>
        <button className="btn primary" onClick={() => setNaming({id:null, name:''})}>+ Create a category</button></div>
      : cat && <Category key={cat.id} cat={cat} period={chan.rule.period} label={setUp ? rangeLabel(chan.range, chan.rule.period) : 'no sheet rules'} link={link} historyOn={setUp}
        onChange={(topics, message) => save(categories.map(c => c.id === cat.id ? {...c, topics} : c), message)}
        onRename={() => setNaming({id:cat.id, name:cat.name})}
        onDelete={async () => { if (await ask('Delete the category '+cat.name+' and its '+cat.topics.length+' topics? The sheet itself is not changed.')) { save(categories.filter(c => c.id !== cat.id), 'Deleted '+cat.name); setCatIds(x => ({...x, [chan.id]:null})); } }}/>}
  </>;
}

export {TopicsPage};
