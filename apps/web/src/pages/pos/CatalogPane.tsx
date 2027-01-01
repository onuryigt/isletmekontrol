/** Kategoriler, alt kategori çipleri, arama kutusu ve ürün ızgarası. */
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import LocalCafeOutlinedIcon from '@mui/icons-material/LocalCafeOutlined';
import RoomServiceOutlinedIcon from '@mui/icons-material/RoomServiceOutlined';
import CakeOutlinedIcon from '@mui/icons-material/CakeOutlined';
import SoupKitchenOutlinedIcon from '@mui/icons-material/SoupKitchenOutlined';
import CategoryOutlinedIcon from '@mui/icons-material/CategoryOutlined';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import RestaurantMenuIcon from '@mui/icons-material/RestaurantMenu';
import SearchIcon from '@mui/icons-material/Search';
import TuneIcon from '@mui/icons-material/Tune';
import EditNoteOutlinedIcon from '@mui/icons-material/EditNoteOutlined';
import { Alert, Box, Button, ButtonBase, IconButton, InputAdornment, Skeleton, TextField, Typography } from '@mui/material';
import { type KeyboardEvent, memo, type RefObject, useEffect, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { useOskField } from './OnScreenKeyboard';

import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import { API_BASE } from '../../config';
import { FONT_DISPLAY, lightTokens, navTokens } from '../../design/tokens';
import { useDs } from '../../design/ds';
import { fmtMoney, fmtMoneyWhole } from '../../lib/format';
import type { SaleCategory, SaleItem } from '../../lib/pos';
import { multiplierText } from '../../lib/posCatalog';
import { qtyText } from './ticketModel';
import { categoryColor, displayNumberSx, Kbd, searchKey, useFocusRing } from './ui';

import { productFood } from './productFood';
import { branchClock, outsideHours, saleHoursSuffix } from './saleHours';
import { useLanguage } from './terminalLanguage';

export const ALL = 'all';

/** Satış ekranındaki kategori düzeni: kökler, alt kategorileri ve gizliler. */
export interface CatalogNav {
  /** Satış ekranında listelenen kök kategoriler (sırasıyla). */
  roots: SaleCategory[];
  /** Kök → listelenen alt kategorileri. */
  children: ReadonlyMap<string, SaleCategory[]>;
  /** Listelenmeyen kategoriler (kendisi ya da üstü `showOnPos:false`). Ürünleri arama ve barkodla bulunur. */
  hidden: ReadonlySet<string>;
  /** Kategori → şerit rengi (renksiz alt kategori üstünün rengini alır). */
  colors: ReadonlyMap<string, string>;
  /** M11: kategori → üst kategorisi (kök için null) ve kimlikle kategori. */
  parents?: ReadonlyMap<string, string | null>;
  byId?: ReadonlyMap<string, SaleCategory>;
}

/** Favoriler sekmesinin kimliği (M33). */
export const FAVORITES = 'favorites';
export const BEST_SELLERS = 'best-sellers';

export function bestSellers(ids: string[] | undefined, items: ReadonlyMap<string, SaleItem>, hidden: ReadonlySet<string>) {
  const result: SaleItem[] = [];
  if (!Array.isArray(ids)) return result;
  for (const id of new Set(ids)) {
    const item = items.get(id);
    if (!item || item.centerClosed || item.soldOut || (item.categoryId && hidden.has(item.categoryId))) continue;
    result.push(item);
    if (result.length === 12) break;
  }
  return result;
}

/**
 * Kategori düzeni; ağaç her derinlikte olabilir (M11, en çok 5 seviye).
 * Üstü listelenmeyen kategori de listelenmez; renksiz kategori en yakın
 * renkli üstünün rengini alır. Bozuk veride (döngü) kategori kök sayılır.
 */
export function catalogNav(categories: SaleCategory[]): CatalogNav {
  const sorted = [...categories].sort((a, b) => a.sortOrder - b.sortOrder);
  const byId = new Map(sorted.map((c) => [c.id, c]));
  const parents = new Map<string, string | null>();
  for (const c of sorted) {
    // Döngüye giren zincir kökte kesilir.
    const seen = new Set([c.id]);
    let p = c.parentId && byId.has(c.parentId) ? c.parentId : null;
    for (let cur = p; cur; cur = byId.get(cur)?.parentId ?? null) {
      if (seen.has(cur)) { p = null; break; }
      seen.add(cur);
      if (!byId.has(cur)) break;
    }
    parents.set(c.id, p);
  }
  const chain = (id: string) => {
    const out: SaleCategory[] = [];
    for (let cur: string | null = id; cur; cur = parents.get(cur) ?? null) out.unshift(byId.get(cur)!);
    return out;
  };
  const rootList = sorted.filter((c) => parents.get(c.id) === null);
  const hidden = new Set<string>();
  for (const c of sorted) if (chain(c.id).some((a) => a.showOnPos === false)) hidden.add(c.id);
  const colors = new Map<string, string>();
  rootList.forEach((c, i) => colors.set(c.id, categoryColor(c.color, i)));
  const colorOf = (c: SaleCategory): string => {
    const known = colors.get(c.id);
    if (known) return known;
    const p = parents.get(c.id);
    const color = c.color && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : p ? colorOf(byId.get(p)!) : categoryColor(null, 0);
    colors.set(c.id, color);
    return color;
  };
  const children = new Map<string, SaleCategory[]>();
  for (const c of sorted) {
    const p = parents.get(c.id);
    if (!p) continue;
    colorOf(c);
    if (hidden.has(c.id)) continue;
    children.set(p, [...(children.get(p) ?? []), c]);
  }
  return { roots: rootList.filter((c) => !hidden.has(c.id)), children, hidden, colors, parents, byId };
}

/** Listelenen bütün alt kategoriler (kendisi hariç, her derinlikte). */
export function navDescendants(nav: CatalogNav, id: string): string[] {
  const out: string[] = [];
  const seen = new Set([id]);
  const walk = (pid: string) => {
    for (const c of nav.children.get(pid) ?? []) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c.id);
      walk(c.id);
    }
  };
  walk(id);
  return out;
}

/** Kökten kategoriye yol (kendisi dahil). */
export function navPath(nav: CatalogNav, id: string): SaleCategory[] {
  const out: SaleCategory[] = [];
  const seen = new Set<string>();
  for (let cur: string | null = id; cur && !seen.has(cur); cur = nav.parents?.get(cur) ?? null) {
    seen.add(cur);
    const c = nav.byId?.get(cur);
    if (!c) break;
    out.unshift(c);
  }
  return out;
}

/** Barkod: asıl ya da ek barkodlardan biri. */
export const matchesBarcode = (i: SaleItem, code: string) => i.barcode === code || (i.barcodes?.includes(code) ?? false);

/**
 * Arama: ad, kod ve barkodlarda (ek barkodlar dahil); kategoriye ve gizliliğe
 * bakmaz. Kategori seçiliyse o kategorinin (ya da seçili alt kategorinin)
 * kendi ürünleri; "Tümü"nde gizli kategorilerin ürünleri listelenmez.
 */
export function filterItems(items: SaleItem[], categoryId: string, query: string, opts: { sub?: string | null; hidden?: ReadonlySet<string> } = {}): SaleItem[] {
  const q = searchKey(query);
  if (q) {
    return items.filter(
      (i) => searchKey(i.name).includes(q) || (i.code && searchKey(i.code).includes(q)) || (i.barcode && i.barcode.includes(q)) || (i.barcodes?.some((b) => b.includes(q)) ?? false),
    );
  }
  if (categoryId === FAVORITES) return items.filter((i) => i.favorite);
  if (categoryId === ALL) return opts.hidden?.size ? items.filter((i) => !i.categoryId || !opts.hidden!.has(i.categoryId)) : items;
  const target = opts.sub ?? categoryId;
  return items.filter((i) => i.categoryId === target);
}

const exactKey = (s: string) => s.toLocaleLowerCase('tr-TR').normalize('NFC').trim();

/** Birden fazla sonuç varsa yalnız benzersiz tam eşleşmeyi ekle. */
export function bestMatch(items: SaleItem[], query: string): SaleItem | null {
  const raw = query.trim();
  if (!raw) return null;
  const typed = exactKey(raw);
  const exact = items.filter(i => matchesBarcode(i, raw) || (i.code && exactKey(i.code) === typed));
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  const matches = filterItems(items, ALL, raw);
  if (matches.length === 1) return matches[0];
  // Önce yazıldığı gibi ("Şiş", "Sis"ten ayrılır), yoksa sade yazılışıyla ("cay" → "Çay").
  for (const same of [exactKey, searchKey]) {
    const names = matches.filter(i => same(i.name) === same(raw));
    if (names.length) return names.length === 1 ? names[0] : null;
  }
  return null;
}

/** Alt kategori çipleri: ilki üst kategorinin kendi ürünleri. */
export function SubcategoryChips({
  parent,
  subcategories,
  value,
  colors,
  onChange,
  hasChildren,
}: {
  parent: SaleCategory;
  subcategories: SaleCategory[];
  value: string | null;
  colors: ReadonlyMap<string, string>;
  onChange(id: string | null): void;
  /** M11: alt kategorisi olan çipe basınca bir seviye inilir (çipte ok). */
  hasChildren?(id: string): boolean;
}) {
  const ds = useDs();
  const { t } = useLanguage();
  const ring = useFocusRing();
  const chips = [{ id: null as string | null, name: parent.name, color: colors.get(parent.id) ?? ds.ink3 }, ...subcategories.map((c) => ({ id: c.id as string | null, name: c.name, color: colors.get(c.id) ?? ds.ink3 }))];
  return (
    <Box component="nav" aria-label={t('{name} alt kategorileri', 'Subcategories of {name}', { name: parent.name })} sx={{ display: 'flex', gap: 0.75, overflowX: 'auto', pb: 1 }}>
      {chips.map((c) => {
        const active = c.id === value;
        const deeper = !!c.id && !!hasChildren?.(c.id);
        return (
          <ButtonBase
            key={c.id ?? 'parent'}
            onClick={() => onChange(c.id)}
            aria-pressed={deeper ? undefined : active}
            aria-label={deeper ? `${c.name}, ${t('alt kategorileri aç', 'open subcategories')}` : undefined}
            sx={{
              flex: 'none',
              gap: 1,
              minHeight: 44,
              px: 1.75,
              borderRadius: '8px',
              fontSize: 14.5,
              fontWeight: active ? 700 : 500,
              color: active ? ds.accent : ds.ink2,
              bgcolor: active ? ds.accentSoft : ds.surface,
              border: `1px solid ${active ? ds.accent : ds.line}`,
              ...ring,
            }}
          >
            <Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: c.color }} />
            {c.name}
            {deeper && <ChevronRightIcon aria-hidden sx={{ fontSize: 18, ml: -0.5, color: ds.ink3 }} />}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

/** M11: derin kategoride kırıntı yolu ve "Geri" (dokunmatik için 44 px hedefler). */
export function CategoryTrail({ path, onPick, onBack }: { path: SaleCategory[]; onPick(id: string): void; onBack(): void }) {
  const ds = useDs();
  const ring = useFocusRing();
  const { t } = useLanguage();
  return (
    <Box component="nav" aria-label={t('Kategori yolu', 'Category path')} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0, pb: 0.75 }}>
      <Button onClick={onBack} startIcon={<ChevronLeftIcon />} color="inherit" sx={{ flex: 'none', minHeight: 44, minWidth: 44, fontWeight: 600 }} aria-label={t('Geri: üst kategori', 'Back: parent category')}>
        {t('Geri', 'Back')}
      </Button>
      <Box component="ol" sx={{ display: 'flex', alignItems: 'center', gap: 0.25, m: 0, p: 0, listStyle: 'none', overflowX: 'auto', minWidth: 0, scrollbarWidth: 'none' }}>
        {path.map((c, i) => {
          const last = i === path.length - 1;
          return (
            <Box component="li" key={c.id} sx={{ display: 'flex', alignItems: 'center', flex: 'none' }}>
              {i > 0 && <ChevronRightIcon aria-hidden sx={{ fontSize: 16, color: ds.ink3 }} />}
              {last ? (
                <Box component="span" aria-current="location" sx={{ px: 1, fontSize: 14, whiteSpace: 'nowrap', fontWeight: 700, color: ds.ink }}>
                  {c.name}
                </Box>
              ) : (
                <ButtonBase onClick={() => onPick(c.id)} sx={{ minHeight: 44, px: 1, borderRadius: '8px', fontSize: 14, whiteSpace: 'nowrap', fontWeight: 500, color: ds.ink2, ...ring }}>
                  {c.name}
                </ButtonBase>
              )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

/** Ürün görseli; yüklenemezse renkli kutu (adın baş harfi). */
function TileImage({ src, alt, color }: { src: string; alt: string; color: string }) {
  const [failedSrc, setFailedSrc] = useState('');
  if (src === failedSrc) {
    return (
      <Box aria-hidden data-testid="tile-image-fallback" sx={{ aspectRatio: '1', bgcolor: color, color: 'common.white', display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 24 }}>
        {alt.slice(0, 1).toLocaleUpperCase('tr')}
      </Box>
    );
  }
  return <Box component="img" src={src} alt={alt} loading="lazy" onError={() => setFailedSrc(src)} sx={{ display: 'block', width: '100%', aspectRatio: '1', objectFit: 'cover' }} />;
}

/** Demo görselleri yalnız yerel demo modunda kullanılır. */
export function demoImagePosition(name: string): string | undefined {
  if (import.meta.env.VITE_POS_DEMO !== '1') return undefined;
  const names = ['Çay', 'Latte', 'Limonata', 'Izgara köfte', 'Tavuk dürüm', 'Mercimek çorbası', 'San Sebastian', 'Sütlaç'];
  const index = names.findIndex((n) => n.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'));
  return index < 0 ? undefined : `${(index % 4) * 100 / 3}% ${index < 4 ? 0 : 100}%`;
}

/** Görselin tam adresi (API göreli yol döner). */
export const imageSrc = (url: string) => (/^(https?:|data:|blob:)/.test(url) ? url : `${API_BASE}${url}`);

function categoryIcon(id: string, name: string) {
  if (id === ALL) return GridViewOutlinedIcon;
  if (id === FAVORITES) return StarBorderIcon;
  if (id === BEST_SELLERS) return TrendingUpIcon;
  const key = searchKey(name);
  if (/icecek|kahve|cay|drink|coffee|beverage/.test(key)) return LocalCafeOutlinedIcon;
  if (/tatli|pasta|dessert|cake/.test(key)) return CakeOutlinedIcon;
  if (/corba|soup/.test(key)) return SoupKitchenOutlinedIcon;
  if (/yemek|ana ogun|food|meal|main/.test(key)) return RoomServiceOutlinedIcon;
  return CategoryOutlinedIcon;
}

export function CategoryRail({
  vertical = false,
  categories,
  colors,
  value,
  onChange,
  favorites = false,
  hasBestSellers = false,
}: {
  vertical?: boolean;
  categories: SaleCategory[];
  colors: ReadonlyMap<string, string>;
  value: string;
  onChange(id: string): void;
  /** M33: favori ürün varsa kategori sekmelerinin başında "Favoriler". */
  favorites?: boolean;
  hasBestSellers?: boolean;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const { t } = useLanguage();
  const nav = navTokens(ds.ink === lightTokens.ink ? 'light' : 'dark');
  const rail = useRef<HTMLDivElement>(null);
  const [arrows, setArrows] = useState({ show: false, prev: false, next: false });
  const measure = () => {
    const node = rail.current;
    if (!node) return;
    if (vertical) return;
    // Measure against the entire row to avoid trapping a pair of arrows after a resize.
    const show = node.scrollWidth > (node.parentElement?.clientWidth ?? node.clientWidth) + 1;
    const prev = node.scrollLeft > 1;
    const next = node.scrollLeft + node.clientWidth < node.scrollWidth - 1;
    setArrows(old => old.show === show && old.prev === prev && old.next === next ? old : { show, prev, next });
  };
  useLayoutEffect(() => {
    const node = rail.current;
    if (!node) return;
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    return () => observer.disconnect();
  }, [categories, t, favorites, hasBestSellers, vertical]);
  useLayoutEffect(() => {
    rail.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [value, arrows.show, vertical]);
  const scroll = (direction: number) => {
    const node = rail.current;
    if (node) node.scrollBy({ left: direction * Math.max(80, node.clientWidth - 68) });
  };
  const all = [
    { id: ALL, name: t('Tümü', 'All'), color: null },
    ...(favorites ? [{ id: FAVORITES, name: t('Favoriler', 'Favourites'), color: null }] : []),
    ...(hasBestSellers ? [{ id: BEST_SELLERS, name: t('En çok satanlar', 'Best sellers'), color: null }] : []),
    ...categories,
  ];
  return (
    <Box component="nav" aria-label={t('Kategoriler', 'Categories')} sx={{ bgcolor: nav.bg, color: nav.ink2, borderInlineEnd: vertical ? '1px solid ' + nav.line : undefined, minHeight: 0, display: 'flex', alignItems: vertical ? 'stretch' : 'center' }}>
      <Box ref={rail} onScroll={measure} sx={{
        minWidth: 0, flex: 1, display: 'flex', flexDirection: vertical ? 'column' : 'row',
        gap: vertical ? 1 : 0.5, p: vertical ? { xs: 0.75, lg: 1.375 } : 0.75,
        overflow: 'auto', scrollbarWidth: vertical ? 'thin' : 'none',
      }}>
        {all.map((c) => {
          const active = c.id === value;
          const Icon = categoryIcon(c.id, c.name);
          return (
            <ButtonBase
              key={c.id}
              onClick={() => onChange(c.id)}
              aria-pressed={active}
              sx={{
                flex: vertical ? 'none' : '1 0 auto', minHeight: vertical ? { xs: 74, lg: 84 } : 58,
                flexDirection: 'column', px: 0.75, py: 0.75, gap: vertical ? 1 : 0.5, fontWeight: 600,
                borderRadius: '11px', lineHeight: 1.25, textAlign: 'center', overflowWrap: 'anywhere',
                bgcolor: active ? ds.button : 'transparent', color: active ? ds.buttonText : 'inherit',
                fontSize: vertical ? 13 : 12, whiteSpace: vertical ? 'normal' : 'nowrap',
                '&:hover': { bgcolor: active ? ds.button : nav.surface2 },
                '&:focus-visible': { ...ring['&:focus-visible'], outlineColor: active ? ds.buttonText : nav.ink, outlineOffset: -3 },
              }}
            >
              <Icon sx={{ fontSize: vertical ? 26 : 21, color: !active && c.color ? `color-mix(in srgb, ${colors.get(c.id)} 55%, ${nav.ink})` : 'inherit' }} />
              {c.name}
            </ButtonBase>
          );
        })}
      </Box>
      {!vertical && arrows.show && <Box sx={{ display: 'flex', '& button': { color: 'inherit', minWidth: 44, minHeight: 44, ...ring, '&.Mui-disabled': { opacity: 0.35 } } }}>
        <IconButton aria-label={t('Önceki kategoriler', 'Previous categories')} disabled={!arrows.prev} onClick={() => scroll(-1)}><ChevronLeftIcon /></IconButton>
        <IconButton aria-label={t('Sonraki kategoriler', 'Next categories')} disabled={!arrows.next} onClick={() => scroll(1)}><ChevronRightIcon /></IconButton>
      </Box>}
    </Box>
  );
}

/**
 * Ürün ızgarası. Ayrı ve `memo`lu: arama kutusuna yazılırken ya da satış
 * ekranının ilgisiz durumları değişirken (geri sayım, seçim) kutucuklar
 * yeniden çizilmez; yalnız gösterilen ürünler, adisyondaki adetler ya da
 * görünüm ayarları değişince çizilir.
 */
const ProductGrid = memo(function ProductGrid({
  timezone, currency,
  loading,
  hasItems,
  items,
  error,
  onRetry,
  query,
  colors,
  category,
  categoryNames,
  inTicket,
  subtract,
  onAdd,
  readOnly,
  emptyText,
  onDetail,
  showImages,
}: {
  loading: boolean;
  /** Katalogda hiç ürün var mı (boş katalog uyarısı için). */
  hasItems: boolean;
  timezone?: string;
  currency?: string;
  items: SaleItem[];
  error: unknown;
  onRetry?(): Promise<void>;
  query: string;
  colors: ReadonlyMap<string, string>;
  category?: string;
  categoryNames: ReadonlyMap<string, string>;
  inTicket: ReadonlyMap<string, number>;
  subtract?: ReadonlyMap<string, () => void>;
  onAdd(item: SaleItem): void;
  readOnly?: boolean;
  emptyText: string;
  onDetail?(item: SaleItem): void;
  showImages: boolean;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const { t } = useLanguage();
  const timed = useMemo(() => items.some(item => item.saleWindow), [items]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!timed) return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      tick(n => n + 1);
      timer = setTimeout(refresh, 60000 - Date.now() % 60000);
    };
    timer = setTimeout(refresh, 60000 - Date.now() % 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [timed]);
  const clock = timed ? branchClock(timezone, new Date()) : null;
  const fallback = ds.line2;
  const [retrying, setRetrying] = useState(false);
  // D1-8: uzun basma (550 ms) ayrıntı penceresini açar; ardından gelen tıklama eklemez.
  const press = useRef<{ timer?: ReturnType<typeof setTimeout>; fired: boolean }>({ fired: false });
  const cancelPress = () => clearTimeout(press.current.timer);

  if (loading) {
    return (
      <Box role="status" aria-label={t('Ürünler yükleniyor', 'Loading products')} sx={gridSx}>
        {Array.from({ length: 12 }, (_, i) => (
          <Skeleton key={i} variant="rounded" height={104} sx={{ borderRadius: '12px' }} />
        ))}
      </Box>
    );
  }
  if (!hasItems) {
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', textAlign: 'center', py: 8, px: 2 }}>
        {error ? (
          <Alert severity="warning" action={onRetry && (
            <Button color="inherit" disabled={retrying} sx={{ minHeight: 44 }} onClick={async () => {
              setRetrying(true);
              try { await onRetry(); } finally { setRetrying(false); }
            }}>
              {t('Tekrar dene', 'Retry')}
            </Button>
          )}>
            {posPhrase(errorText(error), t)}
          </Alert>
        ) : (
          <Box>
            <Typography variant="h6" component="p" fontWeight={700}>
              {t('Satışta ürün yok', 'No products on sale')}
            </Typography>
            <Typography color="text.secondary">
              {t('Panelden ürün ekleyin: Panel › Satış ekranı › Katalog. Eklenen ürünler bir dakika içinde burada görünür.', 'Add products in the back office catalog. They appear here within a minute.')}
            </Typography>
          </Box>
        )}
      </Box>
    );
  }
  if (!items.length) {
    return (
      <Typography color="text.secondary" sx={{ py: 6, textAlign: 'center' }}>
        {query ? t('"{query}" ile eşleşen ürün yok.', 'No products match “{query}”.', { query }) : emptyText}
      </Typography>
    );
  }
  return (
    <Box component="ul" aria-label={t('Ürünler', 'Products')} sx={{ ...gridSx, listStyle: 'none', m: 0, p: 0 }}>
      {items.map((item) => {
        const color = item.categoryId ? (colors.get(item.categoryId) ?? fallback) : fallback;
        const count = inTicket.get(item.id) ?? 0;
        const cat = item.categoryId && (query || !category || category === ALL) ? categoryNames.get(item.categoryId) : undefined;
        const isSet = item.kind === 'SET';
        const hasOptions = !isSet && (item.groupIds?.length ?? 0) > 0;
        const kg = item.saleUnit === 'KG';
        // M26: konaklama gecelik fiyatla satılır (miktar tam gece).
        const night = item.saleUnit === 'LODGING';
        const kindText = isSet ? ', ' + t('menü', 'set menu') : hasOptions ? ', ' + t('seçenekli', 'with options') : kg ? ', ' + t('kilogramla, miktar sorulur', 'by weight, quantity is asked') : night ? ', ' + t('gecelik', 'per night') : '';
        const closed = item.centerClosed || outsideHours(item.saleWindow, clock);
        const closedLabel = item.centerClosed ? t('Bu bölümde satılmıyor', 'Not sold in this section') : closed ? t('Satış saati dışında', 'Outside sale hours') + saleHoursSuffix(item.saleWindow) : '';
        const soldOut = !!item.soldOut || closed;
        const remaining = item.remaining;
        const lowStock = remaining !== undefined && remaining <= 3;
        const daily = item.dailyRemaining == null ? '' : item.dailyRemaining === 0 ? t('Günlük sınır doldu', 'Daily limit reached')
          : t('Bugün {n} kaldı', '{n} left today', { n: `${item.dailyRemaining.toLocaleString('tr-TR')} ${kg ? 'kg' : t('adet', 'pcs')}` });
        const demoPosition = showImages && !item.imageUrl ? demoImagePosition(item.name) : undefined;
        const minus = !soldOut && !readOnly && count > 0 && count < 100 ? subtract?.get(item.id) : undefined;
        const photo = !!(showImages && item.imageUrl) || !!demoPosition;
        const food = productFood(item, t);
        const detail = !!onDetail && !readOnly && !soldOut && !isSet && !hasOptions && !kg;
        return (
          <Box component="li" key={item.id} sx={{
            minWidth: 0, position: 'relative', display: 'flex', flexDirection: 'column', bgcolor: ds.surface,
            borderRadius: '15px', '&:hover': { boxShadow: '0 0 0 1px ' + ds.line2 },
          }}>
            <ButtonBase
              onClick={
                readOnly
                  ? undefined
                  : () => {
                      if (press.current.fired) {
                        press.current.fired = false;
                        return;
                      }
                      onAdd(item);
                    }
              }
              disableRipple
              onPointerDown={
                detail
                  ? () => {
                      cancelPress();
                      press.current.fired = false;
                      press.current.timer = setTimeout(() => {
                        press.current.fired = true;
                        onDetail!(item);
                      }, 550);
                    }
                  : undefined
              }
              onPointerUp={detail ? cancelPress : undefined}
              onPointerLeave={detail ? cancelPress : undefined}
              onPointerCancel={detail ? cancelPress : undefined}
              onContextMenu={
                detail
                  ? (e) => {
                      e.preventDefault();
                      if (!press.current.fired) {
                        cancelPress();
                        press.current.fired = true;
                        onDetail!(item);
                      }
                    }
                  : undefined
              }
              disabled={readOnly || soldOut}
              aria-label={`${item.name}, ${fmtMoney(item.price, currency)}${item.foreign ? `, ${fmtMoney(item.foreign.amount, item.foreign.code)}` : ''}${kg ? ' / kg' : ''}${kindText}${food ? ', ' + food : ''}${daily ? ', ' + daily : ''}${closed ? ', ' + closedLabel : soldOut ? ', ' + t('tükendi', 'sold out') : item.remaining ? ', ' + t('{n} kaldı', '{n} left', { n: `${item.remaining.toLocaleString('tr-TR')} ${kg ? 'kg' : t('adet', 'pcs')}` }) : ''}${count ? `, ${t('adisyonda', 'on ticket')} ${qtyText(count)}${night ? ' ' + t('gece', 'nights') : ''}` : ''}`}
              aria-haspopup={!readOnly && !soldOut && (isSet || hasOptions || kg) ? 'dialog' : undefined}
              sx={{
                flex: 1, width: '100%', flexDirection: 'column', alignItems: 'stretch', textAlign: 'left', justifyContent: 'flex-start',
                borderRadius: 'inherit', overflow: 'hidden', color: ds.ink,
                '&.Mui-disabled': { opacity: 0.65 },
                ...ring,
              }}
            >
              <Box sx={{ width: '100%' }}>
                {item.imageUrl && showImages ? (
                  <TileImage src={imageSrc(item.imageUrl)} alt={item.name} color={color} />
                ) : demoPosition ? (
                  <Box aria-hidden sx={{ width: '100%', aspectRatio: '1', overflow: 'hidden', display: 'grid', alignItems: 'center',
                    '&::before': { content: '""', width: '100%', aspectRatio: '1', gridArea: '1/1', backgroundImage: 'url(/demo-menu.webp)', backgroundSize: '400% 200%', backgroundPosition: demoPosition },
                    gridTemplateRows: 'minmax(0, 1fr)' }} />
                ) : null}
                <Box sx={{ px: 1.375, pt: 1.25, pr: detail && !photo ? 5.75 : 1.375 }}>
                  <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.75 }}>
                    <Typography
                      sx={{ flex: 1, minWidth: 0, fontFamily: FONT_DISPLAY, fontWeight: 650, fontSize: { xs: 15, lg: 17 }, lineHeight: 1.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}
                    >
                      {item.name}
                    </Typography>
                    {count > 0 && !minus && (
                      <Box aria-hidden sx={{ minWidth: 24, minHeight: 24, px: 0.625, borderRadius: '6px', bgcolor: ds.ink, color: ds.surface, fontSize: 12, fontWeight: 700, display: 'grid', placeItems: 'center' }}>
                        {qtyText(count)}
                      </Box>
                    )}
                  </Box>
                  {food && <Typography component="p" variant="caption" sx={{ mt: 0.5, fontWeight: 600, color: ds.ink2, overflowWrap: 'anywhere' }}>{food}</Typography>}
                  {daily && <Typography variant="caption" component="p" fontWeight={700} color={soldOut ? 'error' : 'text.secondary'}>{daily}</Typography>}
                  {(cat || item.code) && (
                    <Typography variant="caption" sx={{ color: ds.ink3, display: 'block', mt: 0.25 }} noWrap>
                      {cat && <Box component="span" aria-hidden sx={{ display: 'inline-block', width: 9, height: 9, borderRadius: '3px', bgcolor: color, marginInlineEnd: 0.75 }} />}
                      {[cat, item.code].filter(Boolean).join(' · ')}
                    </Typography>
                  )}
                </Box>
              </Box>
              {(soldOut || remaining !== undefined || isSet || hasOptions) && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap', px: 1.375, pt: 0.5 }}>
                {(soldOut || remaining !== undefined) && (
                  <Typography aria-hidden variant="caption" fontWeight={700} sx={{ color: soldOut ? ds.crit : lowStock ? ds.warn : ds.ink2 }}>
                    {closed ? closedLabel : soldOut ? t('Tükendi', 'Sold out') : t('{n} kaldı', '{n} left', { n: `${remaining?.toLocaleString('tr-TR')}${kg ? ' kg' : ''}` })}
                  </Typography>
                )}
                {(isSet || hasOptions) && (
                  <Box
                    aria-hidden
                    sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4, px: 0.75, height: 22, borderRadius: '6px', fontSize: 11.5, fontWeight: 700, flex: 'none', bgcolor: isSet ? ds.accentSoft : ds.surface2, color: isSet ? ds.accent : ds.ink2 }}
                  >
                    {isSet ? <RestaurantMenuIcon sx={{ fontSize: 14 }} /> : <TuneIcon sx={{ fontSize: 14 }} />}
                    {isSet ? t('Menü', 'Set menu') : t('Seçenekli', 'Options')}
                  </Box>
                )}
                </Box>
              )}
            <Box sx={{ mt: 'auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 0.5, px: { xs: 1, lg: 1.375 }, pt: 1, pb: 1.5 }}>
                <Typography sx={{ ...displayNumberSx, fontSize: { xs: 14, lg: 16 }, lineHeight: 1.25, overflowWrap: 'anywhere', minWidth: 0 }}>
                  {item.price % 100 === 0 ? fmtMoneyWhole(item.price, currency) : fmtMoney(item.price, currency)}
                  {(kg || night) && (
                    <Box component="span" sx={{ fontSize: 13, fontWeight: 600, color: ds.ink3, ml: 0.25 }}>
                      {kg ? '/kg' : '/gece'}
                    </Box>
                  )}
                  {item.foreign && (
                    <Box component="span" sx={{ display: 'block', fontSize: 13, fontWeight: 600, color: ds.ink2 }}>{fmtMoney(item.foreign.amount, item.foreign.code)}</Box>
                  )}
                </Typography>
              {minus ? (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, ml: 'auto', fontWeight: 700, color: ds.ink }}>
                  <Box sx={{ width: 44 }} />
                  <Box sx={{ width: 22, fontSize: 14, textAlign: 'center' }}>{qtyText(count)}</Box>
                  <Box aria-hidden sx={{ display: 'grid', placeItems: 'center', width: 40, height: 40, borderRadius: '50%', bgcolor: ds.ink, color: ds.surface }}>
                    <AddIcon fontSize="small" />
                  </Box>
                </Box>
              ) : !soldOut && !readOnly && (
                <Box aria-hidden sx={{ display: 'flex', alignItems: 'center', ml: 'auto', gap: 0.25, bgcolor: ds.surface2, color: ds.ink, fontSize: 14, fontWeight: 650, borderRadius: '10px', minHeight: 40, px: 1.25 }}>
                  <AddIcon sx={{ fontSize: 18 }} />{t('Ekle', 'Add')}
                </Box>
              )}
            </Box>
            </ButtonBase>
            {minus && (
                  <IconButton aria-label={t(`Sepetten azalt: ${item.name}`, `Subtract from basket: ${item.name}`)} onClick={minus}
                    sx={{ position: 'absolute', bottom: 12, right: { xs: 78, lg: 81 }, width: 44, height: 44, bgcolor: ds.bg, color: ds.ink, ...ring }}>
                    <RemoveIcon fontSize="small" />
                  </IconButton>
            )}
            {detail && (
              <IconButton
                aria-label={`${item.name}: ${t('ayrıntıyla ekle (not, adet)', 'add with details (note, quantity)')}`}
                aria-haspopup="dialog"
                onClick={() => onDetail!(item)}
                sx={{ position: 'absolute', right: 2, top: 2, width: 44, height: 44, color: photo ? 'common.white' : ds.ink3, bgcolor: photo ? 'rgba(0,0,0,.42)' : 'transparent', '&:hover': { color: ds.accent, bgcolor: ds.surface } }}
              >
                <EditNoteOutlinedIcon sx={{ fontSize: 22 }} />
              </IconButton>
            )}
          </Box>
        );
      })}
    </Box>
  );
});

type CatalogSearchProps = {
  query: string;
  onQuery(q: string): void;
  onSearchEnter(): void;
  searchRef: RefObject<HTMLInputElement | null>;
  camera?: React.ReactNode;
  onInfo?(): void;
  multiplier?: number | null;
  multiplierDraft?: string;
  onClearMultiplier?(): void;
  onOpenMultiplier?(): void;
  readOnly?: boolean;
};

export function CatalogSearch({
  query, onQuery, onSearchEnter, searchRef, camera, onInfo, multiplier, multiplierDraft,
  onClearMultiplier, onOpenMultiplier, readOnly,
}: CatalogSearchProps) {
  const ds = useDs();
  const { t } = useLanguage();
  // D1-12: ekran klavyesi (ayar açıksa); barkod okutma ve F2 klavyeyi açmaz.
  const osk = useOskField({ value: query, onChange: onQuery, onEnter: onSearchEnter, label: t('Ürün ara', 'Search products') });
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!(e.target instanceof HTMLInputElement)) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      onSearchEnter();
    } else if (e.key === 'Escape' && query) {
      e.preventDefault();
      e.stopPropagation();
      onQuery('');
    }
  };

  const showMult = !readOnly && (multiplier != null || !!multiplierDraft);

  return (
      <Box sx={{ width: '100%', display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <TextField
          inputRef={searchRef}
          sx={{ flex: '1 1 160px', minWidth: 0 }}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={onKey}
          placeholder={t('Ürün ara ya da yaz: 2 çay, 1 tost', 'Search or type: 2 tea, 1 toast')}
          autoComplete="off"
          slotProps={{
            htmlInput: { 'aria-label': t('Ürün ara', 'Search products'), 'aria-keyshortcuts': 'F2', enterKeyHint: 'search', ...osk },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ color: ds.ink3 }} />
                </InputAdornment>
              ),
              endAdornment: (
                <InputAdornment position="end">
                  {query && <IconButton aria-label={t('Ürün aramasını temizle', 'Clear product search')} onClick={() => onQuery('')} sx={{ minWidth: 44, minHeight: 44 }}>
                    <CloseIcon fontSize="small" />
                  </IconButton>}
                  {camera}
                  <Kbd sx={{ display: { xs: 'none', xl: 'inline-flex' } }}>F2</Kbd>
                </InputAdornment>
              ),
              sx: { height: 44, borderRadius: '10px', bgcolor: ds.bg, fontSize: 16 },
            },
          }}
        />
      {onInfo && <IconButton onClick={onInfo} aria-haspopup="dialog" aria-label={t('Alerjen ve kalori', 'Allergens and calories')}
        title={t('Alerjen ve kalori', 'Allergens and calories')} sx={{ width: 44, height: 44 }}><InfoOutlinedIcon /></IconButton>}
      {(showMult || (!readOnly && onOpenMultiplier)) && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          {onOpenMultiplier && (
            <Button variant="text" color="inherit" onClick={onOpenMultiplier} aria-label={'× ' + t('Toplu adet', 'Quantity multiplier')} title={t('Toplu adet', 'Quantity multiplier')} aria-keyshortcuts="*" sx={{ minWidth: 44, fontSize: 22, minHeight: 44, whiteSpace: 'nowrap', fontWeight: 600 }}>
              ×
            </Button>
          )}
          <Box aria-live="polite" sx={{ display: 'contents' }}>
            {showMult && (
              <Box
                role="status"
                aria-label={multiplier != null ? t('Çarpan {n}: sonraki ürün bu miktarla eklenir', 'Multiplier {n}: the next product is added in this quantity', { n: multiplierText(multiplier) }) : t('Yazılan adet {n}; onaylamak için × ya da * tuşu', 'Typed quantity {n}; confirm with × or *', { n: multiplierDraft ?? '' })}
                sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, pl: 1.5, pr: 0.5, minHeight: 44, borderRadius: '22px', bgcolor: multiplier != null ? ds.accentSoft : ds.surface2, color: multiplier != null ? ds.accent : ds.ink2, fontWeight: 700 }}
              >
                <span>{multiplier != null ? `${multiplierText(multiplier)} ${t('sonraki ürün', 'next product')}` : `${multiplierDraft}… (× / *)`}</span>
                <Button size="small" onClick={onClearMultiplier} startIcon={<CloseIcon />} aria-label={t('Çarpanı temizle', 'Clear multiplier')} aria-keyshortcuts="Escape" sx={{ minHeight: 44, color: 'inherit' }}>
                  {t('Temizle', 'Clear')}
                </Button>
              </Box>
            )}
          </Box>
        </Box>
      )}
      </Box>
  );
}

export function CatalogPane({
  timezone, currency,
  tabs,
  items,
  showImages = true,
  allItems,
  colors,
  categoryNames,
  query,
  onAdd,
  inTicket,
  subtract,
  loading,
  error,
  onRetry,
  nav,
  category,
  sub,
  onSub,
  readOnly,
  onDetail,
  typed,
  ...searchProps
}: {
  /** Arama kutusuna yazılan sipariş; aramaya uyan ürün yokken ürünlerin yerinde durur. */
  typed?: React.ReactNode;
  tabs?: React.ReactNode;
  timezone?: string;
  currency?: string;
  items: SaleItem[];
  showImages?: boolean;
  allItems: SaleItem[];
  colors: ReadonlyMap<string, string>;
  categoryNames: ReadonlyMap<string, string>;
  query: string;
  onAdd(item: SaleItem): void;
  inTicket: ReadonlyMap<string, number>;
  subtract?: ReadonlyMap<string, () => void>;
  loading: boolean;
  error: unknown;
  onRetry?(): Promise<void>;
  /** Alt kategori çipleri için (POS-1b). */
  nav?: CatalogNav;
  category?: string;
  sub?: string | null;
  onSub?(id: string | null): void;
  /** Panel ön izlemesi: kutucuklar dokunulmaz. */
  readOnly?: boolean;
  /** D1-8: seçeneksiz ürünü "ayrıntıyla ekle" (uzun basma ya da köşe simgesi). */
  onDetail?(item: SaleItem): void;
} & (Omit<CatalogSearchProps, 'query' | 'readOnly'> | { searchRef?: never })) {
  const { t } = useLanguage();

  const products = useRef<HTMLDivElement>(null);
  // Izgara ertelenmiş aramayla çizilir: yazarken kutu hemen güncellenir, ürünler
  // boşta (yalnız bu bölüm yeniden çizilerek) süzülür. Arama değişmediyse
  // (stok, adisyon) ürünler ertelenmeden gösterilir.
  const search = useMemo(() => ({ query, items }), [query, items]);
  const deferred = useDeferredValue(search);
  const shown = deferred.query === query ? search : deferred;
  const shownQuery = shown.query;
  const shownItems = shown.items;
  useLayoutEffect(() => {
    if (products.current) products.current.scrollTop = 0;
  }, [category, sub, shownQuery]);

  // M11: gezinme seviyesi. Alt kategorisi olan seçim o seviyeye iner; yaprak
  // seçimde kardeşleri gösterilir. İki seviyeli menüde seviye hep köktür.
  const root = !query && nav && category && category !== ALL && category !== FAVORITES ? nav.roots.find((c) => c.id === category) : undefined;
  const kids = (id: string) => nav?.children.get(id) ?? [];
  const pathToSub = root && sub ? navPath(nav!, sub) : [];
  const subInTree = !!root && !!sub && (nav!.byId ? pathToSub[0]?.id === root.id : true);
  const levelId = !root ? undefined : !subInTree ? root.id : kids(sub!).length ? sub! : (nav!.parents?.get(sub!) ?? root.id);
  const parent = levelId ? (levelId === root!.id ? root : nav!.byId?.get(levelId)) : undefined;
  const subs = parent ? kids(parent.id) : [];
  const chipValue = !subInTree || sub === levelId ? null : sub!;
  const pick = (id: string | null) => onSub?.(id === null || id === root?.id ? null : id);
  const trail = parent && root && parent.id !== root.id ? navPath(nav!, parent.id) : [];
  const emptyText = t('Bu kategoride ürün yok.', 'No products in this category.');

  const body = (
    <ProductGrid
      timezone={timezone}
      currency={currency}
      loading={loading}
      hasItems={allItems.length > 0}
      items={shownItems}
      error={error}
      onRetry={onRetry}
      query={shownQuery}
      colors={colors}
      category={category}
      categoryNames={categoryNames}
      inTicket={inTicket}
      subtract={subtract}
      onAdd={onAdd}
      readOnly={readOnly}
      emptyText={emptyText}
      onDetail={onDetail}
      showImages={showImages}
    />
  );
  return (
    <Box component="section" aria-label={t('Ürün seçimi', 'Product selection')} sx={{ minWidth: 0, minHeight: 0, pt: { xs: 1, lg: 2 }, display: 'flex', flexDirection: 'column' }}>
      {searchProps.searchRef && <Box sx={{ px: 1.5, pb: 1 }}><CatalogSearch {...searchProps} readOnly={readOnly} query={query} /></Box>}
      {tabs}
      {parent && onSub && (trail.length > 0 || subs.length > 0) && (
        <Box sx={{ px: 1.5 }}>
          {trail.length > 0 && <CategoryTrail path={trail} onPick={pick} onBack={() => pick(nav!.parents?.get(parent.id) ?? null)} />}
          {subs.length > 0 && (
            <SubcategoryChips
              parent={parent}
              subcategories={subs}
              value={chipValue}
              colors={nav!.colors}
              onChange={(id) => pick(id ?? parent.id)}
              hasChildren={(id) => kids(id).length > 0}
            />
          )}
        </Box>
      )}
      <Box ref={products} sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: { xs: 1.5, lg: 3 }, pb: 2 }}>{(!shownItems.length && typed) || body}</Box>
    </Box>
  );
}

// The checkout panel can take 42% of the viewport. Size columns against
// the actual catalog width, preserving two products across on a phone.
const gridSx = {
  display: 'grid', gap: { xs: 1.25, lg: 2 },
  gridTemplateColumns: {
    xs: 'repeat(auto-fill, minmax(min(160px, calc(50% - 5px)), 1fr))',
    lg: 'repeat(auto-fill, minmax(min(188px, calc(50% - 8px)), 1fr))',
  },
  // Alt kenardan 12 + 44 px yer kaplayan azalt düğmesi kartın merkezini örtmesin.
  gridAutoRows: 'minmax(128px, auto)',
} as const;
