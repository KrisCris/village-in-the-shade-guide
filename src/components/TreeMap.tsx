import { useMemo, useRef, useState } from 'react';
import { normalizeSearch } from '../data/clientSearch';
import type { MinimapProjection } from '../data/collectionMap';
import { filterSites, treeSites, type SavedTrees, type TreeSite, type TreeStatus } from '../data/treeMap';
import type { Locale } from '../i18n/locales';
import { I18nProvider, useI18n } from '../i18n/react';
import { SAVE_FOLDER } from './save/SaveFilePicker';
import VillageMap, { type MarkerStyle, type VillageMapHandle } from './VillageMap';
import '../styles/tree-map.css';

type Item = { name: string; href: string; icon?: string };
type Species = { crop: number; tree: Item; sap: Item; wood: Item };
type Props = { species: Species[]; projection: MinimapProjection; image: string };
const colors: Record<number, string> = {
  1000: '#ffd75e', 1001: '#46ded0', 1002: '#72b4ff', 1003: '#ff935c', 1004: '#f090e6', 1600: '#a8ed5d',
};

export default function TreeMap({ locale, ...props }: Props & { locale: Locale }) {
  return <I18nProvider locale={locale}><Trees {...props} /></I18nProvider>;
}

function Trees({ species, image, projection }: Props) {
  const { t } = useI18n();
  const map = useRef<VillageMapHandle>(null);
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [save, setSave] = useState<{ name: string; trees: SavedTrees }>();
  const [crop, setCrop] = useState(() => {
    const id = Number(new URLSearchParams(location.search).get('tree'));
    return species.some(s => s.crop === id) ? id : 0;
  });
  const [status, setStatus] = useState<TreeStatus | 'all'>('all');
  const [query, setQuery] = useState(''), [selectedId, setSelectedId] = useState('');
  const sites = useMemo(() => treeSites(projection, save?.trees), [projection, save]);
  const labels = {
    all: t('全部'), initial: t('开局位置'), wild: t('野外生长点'),
    growing: t('生长中'), grown: t('已长成，未装采集器'), tapped: t('已装采集器'),
  };
  const statuses: Array<keyof typeof labels> = save ? ['all', 'growing', 'grown', 'tapped'] : ['all', 'initial', 'wild'];
  const needle = normalizeSearch(query);
  const matching = species.filter(s => !needle || [s.tree, s.sap, s.wood].some(item => normalizeSearch(item.name).includes(needle)));
  const allowed = crop ? [crop] : matching.map(s => s.crop);
  const available = sites.filter(site => status === 'all' || site.status === status);
  const visible = filterSites(sites, allowed, status).map(site => ({
    ...site, label: species.filter(s => site.crops.includes(s.crop)).map(s => s.tree.name).join(t('、')),
  }));
  const index = visible.findIndex(site => site.id === selectedId);
  const selected = visible[index] ?? null;
  const markerStyle = (site: TreeSite): MarkerStyle => {
    const types = site.crops.filter(id => allowed.includes(id));
    return {
      color: types.length === 1 ? colors[types[0]] : '#fff8de',
      shape: site.status === 'wild' ? 'diamond' : site.status === 'tapped' ? 'square' : 'circle',
      radius: site.status === 'wild' ? 5 : 3.5, dim: site.status === 'growing',
    };
  };
  function resetView() {
    setSelectedId('');
    map.current?.reset();
  }
  function choose(id: number, search = '') {
    setQuery(search);
    setCrop(id);
    resetView();
    const url = new URL(location.href);
    if (id) url.searchParams.set('tree', String(id));
    else url.searchParams.delete('tree');
    if (url.href !== location.href) {
      try { history.replaceState(null, '', url); } catch { /* Filtering still works without history. */ }
    }
  }
  function step(direction: number) {
    if (!visible.length) return;
    const from = index < 0 && direction < 0 ? 0 : index;
    const next = visible[(from + direction + visible.length) % visible.length];
    setSelectedId(next.id);
    map.current?.focus(next, 5);
    map.current?.scrollIntoView();
  }
  function changeSource(next?: typeof save) {
    setSave(next);
    setStatus('all');
    setError('');
    resetView();
  }
  async function load(input: File) {
    setBusy(true);
    setError('');
    try {
      const { readSaveTrees } = await import('../lib/saveTrees');
      changeSource({ name: input.name, trees: readSaveTrees(new Uint8Array(await input.arrayBuffer()), input.name) });
    } catch (e) {
      setError(e instanceof Error ? e.message : t('无法解析这个存档。'));
    } finally {
      setBusy(false);
    }
  }

  const toolbar = <div className="map-toolbar tree-toolbar">
    <div className="map-filters" role="group" aria-label={t('树种')}>
      <button type="button" aria-pressed={!crop && !needle} onClick={() => choose(0)}>{t('全部')}<span>{available.length}</span></button>
      {species.map(s => <button key={s.crop} type="button" aria-pressed={crop === s.crop} onClick={() => choose(crop === s.crop ? 0 : s.crop)}>
        <i className="map-swatch" style={{ background: colors[s.crop] }} />{s.tree.name}
        <span>{available.filter(site => site.crops.includes(s.crop)).length}</span>
      </button>)}
    </div>
    <div className="tree-tools">
      <div className="map-filters" role="group" aria-label={save ? t('全部状态') : t('全部来源')}>
        {statuses.map(key => <button type="button" key={key} aria-pressed={status === key} onClick={() => { setStatus(key); resetView(); }}>
          {key === 'all' ? save ? t('全部状态') : t('全部来源') : labels[key]}
        </button>)}
      </div>
      <div className="tree-step">
        <button type="button" disabled={!visible.length} aria-label={t('上一个地点')} onClick={() => step(-1)}>‹</button>
        <span aria-live="polite">{selected ? `${index + 1} / ${visible.length}` : t('{count} 处', { count: visible.length })}</span>
        <button type="button" disabled={!visible.length} aria-label={t('下一个地点')} onClick={() => step(1)}>›</button>
      </div>
    </div>
  </div>;

  const panel = <aside className="map-panel tree-panel">
    <input type="search" className="map-search" aria-label={t('搜索树种、木材或树液')} placeholder={t('搜索树种、木材或树液')}
      value={query} onChange={event => choose(0, event.target.value)} />
    <div className="map-list">
      {!visible.length && <p className="map-list-empty" role="status">{t('没有匹配的标记')}</p>}
      {matching.map(s => <div className="tree-row" key={s.crop} data-active={crop === s.crop}>
        <button type="button" aria-pressed={crop === s.crop} onClick={() => { choose(crop === s.crop ? 0 : s.crop); map.current?.scrollIntoView(); }}>
          {s.tree.icon && <img width="56" height="64" loading="lazy" src={s.tree.icon} alt="" />}
          <span><i className="map-swatch" style={{ background: colors[s.crop] }} />{s.tree.name}</span>
        </button>
        <div>{[s.wood, s.sap].map(item => <a key={item.href} href={item.href}>
          {item.icon && <img src={item.icon} alt="" width="22" height="22" loading="lazy" />}{item.name}
        </a>)}</div>
      </div>)}
    </div>
  </aside>;

  return <div className="tree-map">
    <p role="status">{save
      ? t('只显示存档里还在生长或已经长成的树。浅色圆点是幼树，实心圆点是成树，方块是已装采集器的树。')
      : t('圆点是开局时的树，菱形是野外可能长树的地点。白色菱形表示这里可能长出几种不同的树。')}</p>
    <div className="tree-save">
      <input ref={file} hidden type="file" accept=".001,.002,.003,.004,.005,application/octet-stream"
        onChange={e => { const input = e.target.files?.[0]; if (input) void load(input); e.target.value = ''; }} />
      <button type="button" disabled={busy} onClick={() => file.current?.click()}>{busy ? t('正在读取存档…') : t('选择游戏存档')}</button>
      {save && <><strong>{save.name}</strong><button type="button" disabled={busy} onClick={() => changeSource()}>{t('返回参考地图')}</button></>}
      <details><summary>{t('Steam 存档位置')}</summary><code>{SAVE_FOLDER}</code> save.001–save.005</details>
      <small>{t('存档只在浏览器里读取，不会上传，也不会被修改。')}</small>
    </div>
    {error && <p role="alert">{error}</p>}
    <VillageMap ref={map} image={image} markers={visible} selected={selected} markerStyle={markerStyle}
      markerLabel={site => `${labels[site.status]} · ${site.label}`} onSelect={site => setSelectedId(site?.id ?? '')} toolbar={toolbar} panel={panel}>
      {selected && <>
        <small>{labels[selected.status]}</small>
        {species.filter(s => selected.crops.includes(s.crop)).map(s => <div className="tree-detail" key={s.crop}>
          <a href={s.tree.href}><i className="map-swatch" style={{ background: colors[s.crop] }} />{s.tree.name} ↗</a>
          <p>{s.wood.name} · {s.sap.name}</p>
        </div>)}
      </>}
    </VillageMap>
  </div>;
}
