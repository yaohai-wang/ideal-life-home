import { t, localized } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { catalog, catalogById, matchesCatalogSearch, type ItemCategory } from '../../config/catalog';
import { furnitureCollections } from '../../config/cottage-furniture';
import { purchaseItem } from '../../domain/actions';
import { furniturePrice } from '../../domain/economy';
import { db, type ItemRecord } from '../../storage/db';
import { FurniturePreview } from '../home/FurniturePreview';
import { SubpageHeader, useModuleBack } from '../../components/ModuleShell';
const categories: [
    ItemCategory | 'all',
    string
][] = localized([['all', '全部'], ['furniture', '家具'], ['plant', '植物'], ['decor', '装饰'], ['wallpaper', '墙纸'], ['floor', '地板']]);
export function ShopPanel({ datasetId, chapterId, spendable, onPlace, onBusyChange }: {
    datasetId: string;
    chapterId: string;
    spendable: number;
    onPlace: (itemId: string) => void;
    onBusyChange?: (busy: boolean) => void;
}) {
    const cacheKey = `shop-view:${datasetId}`;
    const [view, setView] = useState(() => { try {
        return JSON.parse(sessionStorage.getItem(cacheKey) ?? '{}') as {
            search?: string;
            category?: string;
            collection?: string;
            page?: number;
            scrollTop?: number;
        };
    }
    catch {
        return {};
    } });
    const search = view.search ?? '', category = view.category ?? 'all', collection = view.collection ?? 'all';
    const [compact, setCompact] = useState(() => matchMedia('(max-width: 760px)').matches);
    const [detail, setDetail] = useState<string>();
    const [bought, setBought] = useState<ItemRecord>();
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const operation = useRef<{
        catalogId: string;
        id: string;
    } | undefined>(undefined);
    const busyRef = useRef(false);
    const root = useRef<HTMLDivElement>(null), listScroll = useRef(view.scrollTop ?? 0), listActive = useRef(true);
    const viewRef = useRef(view);
    viewRef.current = view;
    function cacheView() { try {
        sessionStorage.setItem(cacheKey, JSON.stringify({ ...viewRef.current, scrollTop: listScroll.current }));
    }
    catch { /* Browsing still works if storage is unavailable. */ } }
    function leaveList() { if (!detail && !bought) {
        listScroll.current = root.current?.closest('.module-shell__body')?.scrollTop ?? 0;
        cacheView();
    } listActive.current = false; }
    function returnToList() { if (!busyRef.current) {
        setDetail(undefined);
        setBought(undefined);
    } }
    useModuleBack(bought ? returnToList : undefined);
    useEffect(() => {
        const body = root.current?.closest('.module-shell__body');
        if (!body)
            return;
        const isList = !detail && !bought;
        listActive.current = false;
        const frame = requestAnimationFrame(() => { body.scrollTo(0, isList ? listScroll.current : 0); listActive.current = isList; });
        const remember = () => { if (listActive.current) {
            listScroll.current = body.scrollTop;
            cacheView();
        } };
        if (isList)
            body.addEventListener('scroll', remember, { passive: true });
        return () => { cancelAnimationFrame(frame); body.removeEventListener('scroll', remember); };
    }, [detail, bought, view.page, view.search, view.category, view.collection, compact]);
    const goals = useLiveQuery(() => db.goals.where('chapterId').equals(chapterId).filter(g => g.status === 'active' && Boolean(g.horizonYears)).toArray(), [chapterId]) ?? [];
    const items = useLiveQuery(() => db.items.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
    useEffect(() => { const media = matchMedia('(max-width: 760px)'); const update = () => setCompact(media.matches); media.addEventListener('change', update); return () => media.removeEventListener('change', update); }, []);
    useEffect(cacheView, [cacheKey, view]);
    const filtered = [...catalog].sort((a, b) => Number(b.id === 'bed') - Number(a.id === 'bed')).filter(item => (category === 'all' || item.category === category) && (collection === 'all' || item.collection === collection) && matchesCatalogSearch(item, search));
    const size = compact ? 6 : 12, pages = Math.max(1, Math.ceil(filtered.length / size)), page = Math.min(view.page ?? 0, pages - 1);
    const change = (next: Partial<typeof view>) => { listActive.current = false; listScroll.current = 0; setView(before => ({ ...before, ...next, page: 0 })); setError(''); };
    async function buy(id: string) {
        if (busyRef.current)
            return;
        busyRef.current = true;
        setBusy(true);
        onBusyChange?.(true);
        setError('');
        const item = catalogById.get(id)!;
        if (operation.current?.catalogId !== id)
            operation.current = { catalogId: id, id: crypto.randomUUID() };
        try {
            const result = await purchaseItem({ catalogId: id, operationId: operation.current.id, expectedDatasetId: datasetId, expectedChapterId: chapterId, expectedPrice: furniturePrice(item, goals.map(g => g.importance)) });
            leaveList();
            setBought(result.item);
            setDetail(undefined);
            operation.current = undefined;
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : t("购买未完成，请重试。"));
        }
        finally {
            busyRef.current = false;
            setBusy(false);
            onBusyChange?.(false);
        }
    }
    const priceButton = (id: string) => { const item = catalogById.get(id)!; const price = furniturePrice(item, goals.map(g => g.importance)); return <div className="shop-item-price"><strong>{price}<small>{t(" 点")}</small></strong><button type="button" className="button button--primary" disabled={busy || spendable < price} onClick={() => void buy(id)} aria-label={t("购买{p0}", { p0: item.name })}>{spendable < price ? t("还差 {p0} 点", { p0: price - spendable }) : busy ? t("购买中…") : t("买下")}</button></div>; };
    if (bought) {
        const item = catalogById.get(bought.catalogId)!;
        const surface = ['wallpaper', 'floor'].includes(item.category);
        return <div ref={root} className="module-result"><FurniturePreview catalogId={item.id}/><h3>{t("{p0}已放入家具库", { p0: item.name })}</h3><p>{t("现在布置，或继续挑选喜欢的家具。")}</p><div className="module-actions"><button className="button button--primary" onClick={() => onPlace(bought.id)}>{surface ? t("立即应用") : t("立即摆放")}</button><button className="button" onClick={returnToList}>{t("继续挑选")}</button></div></div>;
    }
    if (detail) {
        const item = catalogById.get(detail)!;
        return <div ref={root} className="shop-detail"><SubpageHeader title={item.name} onBack={returnToList}/><div className="shop-detail__art"><FurniturePreview catalogId={detail}/></div><p>{item.description || t("为生活添置一个喜欢的角落。")}</p><dl className="simple-facts"><div><dt>{t("系列")}</dt><dd>{t(item.collection ?? "基础系列")}</dd></div>{item.width > 0 && <div><dt>{t("占地")}</dt><dd>{t("{p0} × {p1} 格", { p0: item.width, p1: item.height })}</dd></div>}<div><dt>{t("已拥有")}</dt><dd>{t("{p0} 件", { p0: items.filter(row => row.catalogId === detail).length })}</dd></div></dl>{error && <p role="alert" className="space-error">{error}</p>}{priceButton(detail)}</div>;
    }
    return <div ref={root} className="shop-panel">
    <div className="module-summary"><span>{t("可用积分 ")}<strong>{spendable}</strong></span><details className="module-more"><summary>{t("更多")}</summary><a href="/models/cottage-furniture.glb" download={t("小屋家具模型合集.glb")}>{t("下载模型合集")}</a></details></div>
    <div className="shop-search-row"><input type="search" value={search} onChange={e => change({ search: e.target.value })} aria-label={t("搜索家具")} placeholder={t("搜索家具")}/><details className="shop-filter-details"><summary>{t("筛选{p0}", { p0: collection !== 'all' ? ' · 1' : '' })}</summary><label>{t("家具系列")}<select value={collection} onChange={e => change({ collection: e.target.value })}><option value="all">{t("所有系列")}</option>{furnitureCollections.map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label></details></div>
    <div className="module-tabs" aria-label={t("家具分类")}>{categories.map(([id, label]) => <button key={id} aria-pressed={category === id} onClick={() => change({ category: id })}>{label}</button>)}</div>
    {error && <p role="alert" className="space-error">{error}</p>}
    <div className="shop-short-grid">{filtered.slice(page * size, (page + 1) * size).map(item => <article className="shop-short-card" key={item.id}><button className="shop-preview-button" onClick={() => { leaveList(); setDetail(item.id); }} aria-label={t("查看{p0}详情", { p0: item.name })}><FurniturePreview catalogId={item.id}/></button><h3>{item.name}</h3>{priceButton(item.id)}</article>)}</div>
    {!filtered.length && <div className="module-empty"><p>{t("没有找到符合条件的家具。")}</p><button className="button" onClick={() => change({ search: '', category: 'all', collection: 'all' })}>{t("清除筛选")}</button></div>}
    <nav className="module-pagination" aria-label={t("家具分页")}><button className="button" disabled={page === 0} onClick={() => { listActive.current = false; listScroll.current = 0; setView(before => ({ ...before, page: page - 1 })); }}>{t("上一页")}</button><span>{t("{p0} / {p1} 页 · {p2} 件", { p0: page + 1, p1: pages, p2: filtered.length })}</span><button className="button" disabled={page >= pages - 1} onClick={() => { listActive.current = false; listScroll.current = 0; setView(before => ({ ...before, page: page + 1 })); }}>{t("下一页")}</button></nav>
  </div>;
}
