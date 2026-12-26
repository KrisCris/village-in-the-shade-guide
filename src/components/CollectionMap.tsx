import {useEffect,useMemo,useRef,useState} from 'react';
import VillageMap, {type MarkerStyle,type VillageMapHandle} from './VillageMap';
import {COLLECTED_KEY,parseCollected,type MapArea,type MapKind} from '../data/collectionMap';
import {normalizeSearch} from '../data/clientSearch';
import {msg} from '../i18n/translate';
import {I18nProvider,useI18n} from '../i18n/react';
import type {Locale} from '../i18n/locales';

export type MapMarker={
  id:string;kind:MapKind;area:MapArea;
  /** Full name for the list and details; `short` is the label drawn on the map. */
  label:string;short:string;
  /** Area name for markers outside the village map. */
  place:string;
  /** Index into the shared `details` texts; most markers of a kind share one. */
  note:string;detail:number;href:string;icon?:string;search:string;
  px?:number;py?:number;
};
type KindStyle={kind:MapKind;label:string;color:string;shape:MarkerStyle['shape'];track?:boolean};
export const MAP_KINDS:KindStyle[]=[
  {kind:'book',label:msg('遗失图书'),color:'#ffd75e',shape:'circle',track:true},
  {kind:'machine_part',label:msg('机械部件'),color:'#4fd6c4',shape:'circle',track:true},
  {kind:'ghost_rat',label:msg('幽灵老鼠'),color:'#ff9ccc',shape:'circle',track:true},
  {kind:'red_phone',label:msg('鲜红的手机'),color:'#ff5a4f',shape:'circle'},
  {kind:'treasure',label:msg('玉手箱'),color:'#79b6ff',shape:'circle'},
  {kind:'turn_in',label:msg('交付地点'),color:'#fff6dc',shape:'square'},
  {kind:'shrine',label:msg('狐狸神社'),color:'#f08a3c',shape:'diamond'},
  {kind:'exchange',label:msg('交换怪异'),color:'#bd91e8',shape:'diamond'},
];
const style=(kind:MapKind)=>MAP_KINDS.find(k=>k.kind===kind)!;
type Props={markers:MapMarker[];details:string[];image:string};
export default function CollectionMap({locale,...props}:Props&{locale?:Locale}){
  return <I18nProvider locale={locale}><MapView {...props}/></I18nProvider>;
}

function MapView({markers,details,image}:Props){
  const {t}=useI18n();
  const map=useRef<VillageMapHandle>(null),list=useRef<HTMLDivElement>(null);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [enabled,setEnabled]=useState<MapKind[]>(MAP_KINDS.map(k=>k.kind)),[query,setQuery]=useState('');
  const [collected,setCollected]=useState<Set<string>>(()=>new Set()),[hideDone,setHideDone]=useState(false),[confirmReset,setConfirmReset]=useState(false);
  const [openGroups,setOpenGroups]=useState<Set<MapKind>>(()=>new Set(MAP_KINDS.map(k=>k.kind)));
  const byId=useMemo(()=>new Map(markers.map(m=>[m.id,m])),[markers]);
  const selected=selectedId?byId.get(selectedId)??null:null;

  // Checklist lives in this browser only.
  useEffect(()=>{try{setCollected(parseCollected(localStorage.getItem(COLLECTED_KEY),new Set(byId.keys())));}catch{/* storage blocked */}},[byId]);
  const saveCollected=(next:Set<string>)=>{setCollected(next);try{localStorage.setItem(COLLECTED_KEY,JSON.stringify([...next]));}catch{/* keeps working for this visit */}};
  const toggleCollected=(id:string)=>{const next=new Set(collected);if(next.has(id))next.delete(id);else next.add(id);saveCollected(next);};
  useEffect(()=>{if(!confirmReset)return;const timer=setTimeout(()=>setConfirmReset(false),4000);return()=>clearTimeout(timer);},[confirmReset]);

  const select=(m:MapMarker|null,{focus=true,hash=true}={})=>{
    setSelectedId(m?.id??null);
    if(m&&focus)map.current?.focus(m);
    if(hash)try{history.replaceState(null,'',m?`#${m.id}`:location.pathname+location.search);}catch{/* hash is optional */}
  };
  // Entity pages link here with #anchor; open that marker.
  useEffect(()=>{
    const open=()=>{const m=byId.get(decodeURIComponent(location.hash.slice(1)));if(!m)return;setEnabled(old=>old.includes(m.kind)?old:[...old,m.kind]);setOpenGroups(old=>new Set(old).add(m.kind));select(m,{hash:false});map.current?.scrollIntoView(true);};
    open();window.addEventListener('hashchange',open);return()=>window.removeEventListener('hashchange',open);
  },[byId]);

  // Keep the selected row visible inside the list without scrolling the page.
  useEffect(()=>{
    const box=list.current,row=selectedId?box?.querySelector<HTMLElement>(`li[id="${CSS.escape(selectedId)}"]`):null;
    if(!box||!row)return;
    const top=row.offsetTop,bottom=top+row.offsetHeight;
    if(top<box.scrollTop+40||bottom>box.scrollTop+box.clientHeight)box.scrollTo({top:top-box.clientHeight/3,behavior:'smooth'});
  },[selectedId]);
  const toggleKind=(kind:MapKind)=>{setEnabled(old=>old.includes(kind)?old.filter(k=>k!==kind):[...old,kind]);if(selected?.kind===kind)select(null);};

  const visible=(m:MapMarker)=>enabled.includes(m.kind)&&!(hideDone&&collected.has(m.id)&&m.id!==selectedId);
  const needle=normalizeSearch(query);
  const groups=MAP_KINDS.filter(k=>enabled.includes(k.kind)).map(k=>{
    const all=markers.filter(m=>m.kind===k.kind);
    return {...k,all,rows:all.filter(m=>visible(m)&&(!needle||m.search.includes(needle))),done:all.filter(m=>collected.has(m.id)).length};
  }).filter(g=>!needle||g.rows.length);
  const markerLabel=(m:MapMarker)=>t(style(m.kind).label);

  const toolbar=(
    <div className="map-toolbar">
      <div className="map-filters" role="group" aria-label={t('显示哪些标记')}>
        {MAP_KINDS.map(k=>{const count=markers.filter(m=>m.kind===k.kind).length;return <button key={k.kind} type="button" aria-pressed={enabled.includes(k.kind)} onClick={()=>toggleKind(k.kind)}><i className={`map-swatch ${k.shape}`} style={{background:k.color}}/>{t(k.label)}<span>{count}</span></button>;})}
      </div>
    </div>
  );
  const panel=(
    <div className="map-panel">
      <input className="map-search" type="search" aria-label={t('搜索地图标记')} placeholder={t('搜索书名、编号或拼音')} value={query} onChange={e=>setQuery(e.target.value)}/>
      <div ref={list} className="map-list">
        {groups.map(g=><details key={g.kind} className="map-group" open={!!needle||openGroups.has(g.kind)} onToggle={e=>{const open=e.currentTarget.open;if(needle)return;setOpenGroups(old=>{const next=new Set(old);if(open)next.add(g.kind);else next.delete(g.kind);return next;});}}>
          <summary><i className={`map-swatch ${g.shape}`} style={{background:g.color}}/>{t(g.label)}<span>{g.track?t('已收集 {done}/{total}',{done:g.done,total:g.all.length}):g.all.length}</span></summary>
          <ul>{g.rows.map(m=><li key={m.id} id={m.id} className={m.id===selectedId?'is-selected':''}>
            {g.track&&<input type="checkbox" aria-label={t('已收集：{name}',{name:m.label})} checked={collected.has(m.id)} onChange={()=>toggleCollected(m.id)}/>}
            <button type="button" aria-current={m.id===selectedId||undefined} onClick={()=>{select(m);if(m.px!==undefined)map.current?.scrollIntoView();}}>
              <span className={collected.has(m.id)?'is-done':''}>{m.label}</span>
              {(m.note||m.place)&&<small>{[m.place,m.note].filter(Boolean).join(' · ')}</small>}
            </button>
          </li>)}</ul>
          {!g.rows.length&&<p className="map-list-empty">{t('已全部隐藏')}</p>}
        </details>)}
        {!groups.length&&<p className="map-list-empty">{needle?t('没有匹配的标记'):t('请先在上方选择要显示的标记')}</p>}
      </div>
      <div className="map-panel-foot">
        <button className="map-hide-done" type="button" aria-pressed={hideDone} onClick={()=>setHideDone(v=>!v)}><i aria-hidden="true"/>{t('隐藏已收集')}</button>
        <button className="map-reset" type="button" disabled={!collected.size} onClick={()=>{if(confirmReset){saveCollected(new Set());setConfirmReset(false);}else setConfirmReset(true);}}>{confirmReset?t('再点一次，清除全部勾选'):t('清除勾选（{count}）',{count:collected.size})}</button>
        <p>{t('勾选只保存在当前浏览器')}</p>
      </div>
    </div>
  );

  return <VillageMap ref={map} image={image} toolbar={toolbar} panel={panel} numbered
    markers={markers.filter(visible)} selected={selected} onSelect={m=>select(m,{focus:false})}
    markerStyle={m=>({...style(m.kind),radius:m.kind==='book'?3.5:4,dim:collected.has(m.id)})}
    markerLabel={m=>`${markerLabel(m)} · ${m.label}`}>
    {selected&&<>
      <small><i className={`map-swatch ${style(selected.kind).shape}`} style={{background:style(selected.kind).color}}/>{markerLabel(selected)}{selected.place&&` · ${selected.place}`}</small>
      <h3>{selected.icon&&<img src={selected.icon} alt="" width="36" height="36"/>}{selected.label}</h3>
      {selected.note&&<p className="map-bubble-note">{selected.note}</p>}
      <p>{details[selected.detail]}</p>
      {selected.place&&<p className="map-bubble-note">{t('这个地点不在村庄地图上，没有标记。')}</p>}
      <div className="map-bubble-actions">
        {style(selected.kind).track&&<button type="button" aria-pressed={collected.has(selected.id)} onClick={()=>toggleCollected(selected.id)}>{collected.has(selected.id)?`✓ ${t('已收集')}`:t('标记为已收集')}</button>}
        {selected.href&&<a href={selected.href}>{t('查看资料')} ↗</a>}
      </div>
    </>}
  </VillageMap>;
}
