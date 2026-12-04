import React, {useState, useEffect, useMemo} from 'react';
import {Avatar, ChannelCard, ComparisonTable, DAY, Delta, Kpi, LaunchTracker, Milestone, OutlierCard, UploadStrip, VideoList, ago, fmt, pref, short, stats, thumbProps} from '../shared.jsx';

// ---------- Broadcast look (Settings › Display): thumbnail strip + one row per channel ----------
const watch = v => 'https://www.youtube.com/' + (v.short ? 'shorts/' : 'watch?v=') + v.id;
function ThumbStrip({videos}) {
  if (!videos.length) return null;
  return <section className="bc-strip" aria-label="Latest uploads">{videos.map(v =>
    <a key={v.id} className={'bc-thumb' + (v.outlier ? ' hot' : '')} href={watch(v)} target="_blank" rel="noreferrer" style={{'--c': v.ch.color}}>
      <img decoding="async" {...thumbProps(v.thumbnail, '220px')} alt="" loading="lazy" referrerPolicy="no-referrer"/>
      <span className="bc-thumb-title">{v.title}</span>
      <span className="bc-thumb-meta"><b>{fmt(v.views)}</b> views, {v.ch.name}, {ago(v.published)}</span>
    </a>)}</section>;
}
function ChannelRows({own, open}) {
  return <section className="bc-rows" aria-label="Your channels">{own.map(c => { const s = stats(c);
    return <button key={c.id} className="bc-row" style={{'--c': c.color}} onClick={() => open('ch:' + c.id)}>
      <span className="bc-name"><Avatar channel={c} size={36}/><span><strong>{c.title || c.name}</strong><small>Last upload {ago(s.lastUpload)}</small></span></span>
      <span className="bc-fig"><small>Subscribers</small><strong>{short(c.subscribers)}</strong><Delta d={c.deltas.week?.s}/></span>
      <span className="bc-fig"><small>Views</small><strong>{short(c.totalViews)}</strong><Delta d={c.deltas.week?.v}/></span>
      <span className="bc-fig"><small>Videos</small><strong>{fmt(c.videoCount)}</strong><Delta d={c.deltas.week?.n}/></span>
      <span className="bc-spark"><UploadStrip s={s}/><Milestone c={c}/></span>
    </button>; })}</section>;
}

function Overview({own, open, rail}) {
  const total = f => own.reduce((s,c) => s + (c[f] || 0), 0);
  const totalDelta = f => own.some(c => c.deltas.week) ? own.reduce((s,c) => s + (c.deltas.week?.[f] || 0), 0) : null;
  const latest = own.flatMap(c => c.recent.map(v => ({...v, ch:c}))).sort((a,b) => new Date(b.published) - new Date(a.published)).slice(0, 8);
  const trending = own.flatMap(c => stats(c).trending.map(v => ({...v, ch:c}))).sort((a,b) => b.perHour - a.perHour).slice(0, 5);
  const weekUploads = own.reduce((s,c) => s + (c.periods?.[0]?.uploads ?? c.recent.filter(v => Date.now() - new Date(v.published) < 7*DAY).length), 0);
  const weekViews = own.reduce((s,c) => s + (c.periods?.[0]?.uploadViews ?? 0), 0);
  const bc = pref('broadcast', false);
  return <div className="ov-layout"><div className="ov-main">
    {bc && <ThumbStrip videos={latest}/>}
    <section className="kpis">
      <Kpi label="Total subscribers" value={short(total('subscribers'))} delta={<Delta d={totalDelta('s')}/>} sub={`all ${own.length} channels · change over 7 days`}/>
      <Kpi label="Total views" value={short(total('totalViews'))} delta={<Delta d={totalDelta('v')}/>} sub="lifetime · change over 7 days"/>
      <Kpi label="Videos published" value={fmt(total('videoCount'))} sub="lifetime"/>
      <Kpi label="Uploads, last 7 days" value={fmt(weekUploads)} sub={short(weekViews)+' views on them so far'}/>
    </section>
    {bc ? <ChannelRows own={own} open={open}/> : <section className="channel-cards">{own.map(c => <ChannelCard key={c.id} c={c} open={open}/>)}</section>}
    <div className="split">
{!bc && <section className="card">
        <div className="card-head"><h2>Latest uploads</h2><span className="muted">All channels</span></div>
        <VideoList videos={latest}/>
      </section>}
      <section className="card">
        <div className="card-head"><h2>Trending now</h2><span className="muted">Fastest-growing recent videos</span></div>
        {trending.length ? <VideoList videos={trending} rate/> : <div className="spark-empty">Trends appear after the next hourly update compares view counts.</div>}
      </section>
    </div>
    <LaunchTracker channels={own}/>
    <OutlierCard channels={own} title="Outliers" note="Videos beating their own channel's typical views (Shorts and long-form compared separately)"/>
    <section className="card">
      <div className="card-head"><h2>Channel comparison</h2></div>
      <ComparisonTable channels={own} open={open}/>
    </section>
  </div>{rail}</div>;
}

export {Overview};
