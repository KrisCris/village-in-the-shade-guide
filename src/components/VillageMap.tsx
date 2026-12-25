import {useEffect,useImperativeHandle,useRef,useState,type ReactNode,type Ref} from 'react';
import {MAP_HOME,clampMap,focusMap,panZoomMap,type MapView} from '../lib/mapViewport';
import {useI18n} from '../i18n/react';
import '../styles/collection-map.css';

export type MarkerStyle = { color:string; shape:'circle'|'square'|'diamond'; radius?:number; dim?:boolean };
type Point = { id:string; label:string; short?:string; px?:number; py?:number };
export type VillageMapHandle = {
  focus: (point:Point, zoom?:number) => void;
  reset: () => void;
  scrollIntoView: (wholeMap?:boolean) => void;
};
type Props<T extends Point> = {
  ref: Ref<VillageMapHandle>;
  image: string;
  markers: T[];
  selected: T | null;
  onSelect: (marker:T | null) => void;
  markerStyle: (marker:T) => MarkerStyle;
  markerLabel: (marker:T) => string;
  toolbar: ReactNode;
  panel: ReactNode;
  children: ReactNode;
  numbered?: boolean;
};

/** Teardrop pin in screen pixels with its tip on (0,0); the head is centered at (0,-PIN_HEAD). */
const PIN_HEAD=22;
const PIN='M0 0C-3-8-9-13-9-22A9 9 0 1 1 9-22C9-13 3-8 0 0Z';
function Mark({m,k,unit,selected,radius}:{m:Point;k:MarkerStyle;unit:number;selected:boolean;radius:number}){
  const x=m.px!,y=m.py!;
  if(selected)return <g transform={`translate(${x} ${y}) scale(${unit})`}>
    <ellipse rx={6} ry={2.5} fill="#000" opacity={.35}/>
    <circle className="map-pulse" r={6} fill="none" stroke={k.color} strokeWidth={2.5}/>
    <path d={PIN} fill="none" stroke="#1f231b" strokeWidth={5} strokeLinejoin="round"/>
    <path d={PIN} fill={k.color} stroke="#fff" strokeWidth={2} strokeLinejoin="round"/>
    <circle cy={-PIN_HEAD} r={3.5} fill="#1f231b"/>
  </g>;
  const r=radius*unit;
  const paint={fill:k.color,stroke:'#1f231b',strokeWidth:1.1*unit,opacity:k.dim?.35:1};
  if(k.shape==='square')return <rect x={x-r} y={y-r} width={r*2} height={r*2} rx={1.5*unit} {...paint}/>;
  if(k.shape==='diamond')return <path d={`M${x} ${y-r*1.3}L${x+r*1.3} ${y}L${x} ${y+r*1.3}L${x-r*1.3} ${y}Z`} {...paint}/>;
  return <circle cx={x} cy={y} r={r} {...paint}/>;
}
const ICONS={
  expand:'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  collapse:'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  plus:'M12 5v14M5 12h14',
  minus:'M5 12h14',
  reset:'M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4',
};
const Icon=({name}:{name:keyof typeof ICONS})=><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[name]}/></svg>;

/** The two guides share gestures, keyboard controls, fullscreen and pin positioning. */
export default function VillageMap<T extends Point>({ref,image,markers,selected,onSelect,markerStyle,markerLabel,toolbar,panel,children,numbered=false}:Props<T>){
  const {t}=useI18n();
  const root=useRef<HTMLDivElement>(null),stage=useRef<HTMLDivElement>(null),svg=useRef<SVGSVGElement>(null),bubble=useRef<HTMLDivElement>(null);
  const [view,setView]=useState<MapView>(MAP_HOME);
  useImperativeHandle(ref,()=>({
    focus: ({px,py},zoom) => {
      if(px!==undefined&&py!==undefined)setView(v=>focusMap(v,px,py,zoom));
    },
    reset: () => setView(MAP_HOME),
    scrollIntoView: wholeMap => {
      if(wholeMap)root.current?.scrollIntoView({block:'start'});
      else stage.current?.scrollIntoView({block:'nearest',behavior:'smooth'});
    },
  }),[]);
  const [full,setFull]=useState(false),[fallback,setFallback]=useState(false);
  const [bubblePosition,setBubblePosition]=useState({left:16,top:16});
  const [mapSize,setMapSize]=useState({width:900,height:650});
  const unit=Math.max(view.width/mapSize.width,view.height/mapSize.height);
  const zoomLevel=MAP_HOME.width/view.width;

  useEffect(()=>{const el=svg.current!;const observer=new ResizeObserver(()=>setMapSize({width:el.clientWidth,height:el.clientHeight}));observer.observe(el);return()=>observer.disconnect();},[]);
  useEffect(()=>{
    if(!selected||!svg.current||!bubble.current)return;
    const place=()=>{
      const el=svg.current!,box=bubble.current!;const rect=el.getBoundingClientRect();
      if(selected.px===undefined){setBubblePosition({left:12,top:12});return;}
      const point=new DOMPoint(selected.px,selected.py).matrixTransform(el.getScreenCTM()!);const x=point.x-rect.left,y=point.y-rect.top;
      const above=y-box.offsetHeight-PIN_HEAD-20,top=above>=12?above:y+16;
      setBubblePosition({left:Math.max(12,Math.min(rect.width-box.offsetWidth-68,x-box.offsetWidth/2)),top:Math.max(12,Math.min(rect.height-box.offsetHeight-12,top))});
    };
    const observer=new ResizeObserver(place);observer.observe(svg.current);observer.observe(bubble.current);place();return()=>observer.disconnect();
  },[selected,view,full,fallback]);

  // Gestures work in element pixels and update from the latest view, so several
  // pointer events landing before one render still compose correctly.
  const pointers=useRef(new Map<number,{x:number;y:number}>()),moved=useRef(false);
  const zoom=(factor:number,clientX?:number,clientY?:number)=>{
    const rect=svg.current!.getBoundingClientRect();
    const p=clientX===undefined?{x:rect.width/2,y:rect.height/2}:{x:clientX-rect.left,y:clientY!-rect.top};
    setView(v=>panZoomMap(v,rect,p,p,factor));
  };
  const movePointer=(id:number,x:number,y:number)=>{
    const old=pointers.current.get(id);if(!old)return;
    const other=[...pointers.current].find(([key])=>key!==id)?.[1];
    if(!moved.current&&!other&&Math.hypot(x-old.x,y-old.y)<4)return;
    moved.current=true;
    try{svg.current?.setPointerCapture(id);}catch{/* pointer already gone */}
    const rect=svg.current!.getBoundingClientRect(),local=(p:{x:number;y:number})=>({x:p.x-rect.left,y:p.y-rect.top});
    let from=local(old),to=local({x,y}),factor=1;
    if(other){
      const o=local(other);from={x:(from.x+o.x)/2,y:(from.y+o.y)/2};to={x:(to.x+o.x)/2,y:(to.y+o.y)/2};
      const before=Math.hypot(old.x-other.x,old.y-other.y),after=Math.hypot(x-other.x,y-other.y);
      if(after>1)factor=before/after;
    }
    pointers.current.set(id,{x,y});
    setView(v=>panZoomMap(v,rect,from,to,factor));
  };
  useEffect(()=>{
    const el=svg.current!;
    const wheel=(e:WheelEvent)=>{e.preventDefault();const dy=e.deltaMode===1?e.deltaY*16:e.deltaY;zoom(Math.exp(Math.max(-150,Math.min(150,dy))*.003),e.clientX,e.clientY);};
    // Safari fires its own pinch gesture events; keep them from zooming the page.
    const gesture=(e:Event)=>e.preventDefault();
    el.addEventListener('wheel',wheel,{passive:false});el.addEventListener('gesturestart',gesture);el.addEventListener('gesturechange',gesture);
    return()=>{el.removeEventListener('wheel',wheel);el.removeEventListener('gesturestart',gesture);el.removeEventListener('gesturechange',gesture);};
  },[]);
  useEffect(()=>{const sync=()=>setFull(document.fullscreenElement===root.current);document.addEventListener('fullscreenchange',sync);return()=>document.removeEventListener('fullscreenchange',sync);},[]);
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){onSelect(null);setFallback(false);}};document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key);},[onSelect]);
  useEffect(()=>{if(!fallback)return;const old=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{document.body.style.overflow=old;};},[fallback]);
  const fullscreen=async()=>{if(fallback){setFallback(false);return;}try{if(full)await document.exitFullscreen();else if(root.current?.requestFullscreen)await root.current.requestFullscreen();else setFallback(true);}catch{setFallback(true);}};

  // Draw the selected pin above neighbouring markers, leaving the caller's array intact.
  const onMap=markers.filter(m=>m.px!==undefined&&m.id!==selected?.id);
  if(selected?.px!==undefined)onMap.push(selected);
  return <div ref={root} className={`collection-map-shell ${fallback?'map-fullscreen':''}`}>
    {toolbar}
    <div className="map-body">
      <div ref={stage} className="collection-map-stage">
        <svg ref={svg} viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} role="application" aria-label={t('村庄地图：拖动平移，滚轮或双指缩放，方向键平移，加减号缩放')} tabIndex={0}
          onKeyDown={e=>{if((e.target as Element).closest('[data-map-marker]'))return;const shift=view.width*.1;if(['+','=','-','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(e.key))e.preventDefault();if(e.key==='+'||e.key==='=')zoom(.8);else if(e.key==='-')zoom(1.25);else if(e.key==='Home')setView(MAP_HOME);else if(e.key.startsWith('Arrow'))setView(v=>clampMap({...v,x:v.x+(e.key==='ArrowLeft'?-shift:e.key==='ArrowRight'?shift:0),y:v.y+(e.key==='ArrowUp'?-shift:e.key==='ArrowDown'?shift:0)}));}}
          onPointerDown={e=>{if(e.button!==0)return;if(!pointers.current.size)moved.current=false;pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});}}
          onPointerMove={e=>movePointer(e.pointerId,e.clientX,e.clientY)}
          onPointerUp={e=>pointers.current.delete(e.pointerId)} onPointerCancel={e=>pointers.current.delete(e.pointerId)} onLostPointerCapture={e=>pointers.current.delete(e.pointerId)} onPointerLeave={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))pointers.current.delete(e.pointerId);}}
          onClick={()=>{if(!moved.current)onSelect(null);}}
          onDoubleClick={e=>{if(!(e.target as Element).closest('[data-map-marker]'))zoom(.5,e.clientX,e.clientY);}}>
          <image href={image} width="4096" height="4096"/>

          {onMap.map(m=>{
            const isSelected=m.id===selected?.id,k=markerStyle(m),r=(k.radius??4)*(zoomLevel>=2?1.25:1);
            return <g key={m.id} data-map-marker={m.id} className="map-marker" role="button" tabIndex={numbered?0:-1}
              aria-label={markerLabel(m)} aria-pressed={isSelected}
              onClick={e=>{e.stopPropagation();if(!moved.current)onSelect(m);}}
              onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(m);}}}>
              <circle cx={m.px} cy={m.py} r={(numbered?14:Math.min(12,r+zoomLevel))*unit} fill="transparent"/>
              <Mark m={m} k={k} unit={unit} selected={isSelected} radius={r}/>
              {m.short&&(zoomLevel>=2||isSelected)&&<text x={m.px!+(isSelected?13:r+4)*unit} y={m.py!+(isSelected?4-PIN_HEAD:4)*unit} fontSize={(isSelected?13:11)*unit} fontWeight="bold" fill="#22251d" stroke="#fff5d9" strokeWidth={3*unit} paintOrder="stroke">{m.short}</text>}
          </g>;})}
        </svg>
        <div className="map-controls map-controls-top"><button type="button" onClick={fullscreen} aria-label={full||fallback?t('退出地图全屏'):t('地图全屏')} title={full||fallback?t('退出全屏'):t('全屏')}><Icon name={full||fallback?'collapse':'expand'}/></button></div>
        <div className="map-controls map-controls-bottom" role="group" aria-label={t('地图缩放')}>
          <button type="button" aria-label={t('放大地图')} title={t('放大地图')} disabled={view.width<=MAP_HOME.width/6+.5} onClick={()=>zoom(.7)}><Icon name="plus"/></button>
          <button type="button" aria-label={t('缩小地图')} title={t('缩小地图')} disabled={view.width>=MAP_HOME.width-.5} onClick={()=>zoom(1/.7)}><Icon name="minus"/></button>
          <button type="button" aria-label={t('重置地图')} title={t('重置地图')} disabled={view.width>=MAP_HOME.width-.5&&view.x===MAP_HOME.x&&view.y===MAP_HOME.y} onClick={()=>setView(MAP_HOME)}><Icon name="reset"/></button>
        </div>
        <p className="map-zoom-hint" aria-live="polite">{Math.round(zoomLevel*100)}%{numbered&&zoomLevel<2&&` · ${t('放大到 200% 显示编号')}`}</p>
        {selected&&<div ref={bubble} className="map-bubble" style={bubblePosition} role="dialog" aria-label={selected.label}>
          <button className="map-bubble-close" type="button" aria-label={t('关闭地点详情')} onClick={()=>onSelect(null)}>×</button>
          {children}
        </div>}
      </div>
      {panel}
    </div>
  </div>;
}
