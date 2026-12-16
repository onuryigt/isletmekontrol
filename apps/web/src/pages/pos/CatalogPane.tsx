/** Kategoriler, alt kategori çipleri, arama kutusu ve ürün ızgarası. */
import CloseIcon from '@mui/icons-material/Close';
import RestaurantMenuIcon from '@mui/icons-material/RestaurantMenu';
import ScaleOutlinedIcon from '@mui/icons-material/ScaleOutlined';
import SearchIcon from '@mui/icons-material/Search';
import TuneIcon from '@mui/icons-material/Tune';
import EditNoteOutlinedIcon from '@mui/icons-material/EditNoteOutlined';
import { Alert, Box, Button, ButtonBase, IconButton, InputAdornment, Skeleton, TextField, Typography } from '@mui/material';
import { type KeyboardEvent, type RefObject, useMemo, useRef, useState } from 'react';
import { useOskField } from './OnScreenKeyboard';

import { errorText } from '../../components/common';
import { API_BASE } from '../../config';
import { useDs } from '../../design/ds';
import { fmtMoney } from '../../lib/format';
import type { SaleCategory, SaleItem } from '../../lib/pos';
import { multiplierText } from '../../lib/posCatalog';
import { qtyText } from './ticketModel';
import { categoryColor, displayNumberSx, Kbd, searchKey, useFocusRing } from './ui';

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
}

export function catalogNav(categories: SaleCategory[]): CatalogNav {
  const sorted = [...categories].sort((a, b) => a.sortOrder - b.sortOrder);
  const ids = new Set(sorted.map((c) => c.id));
  const isRoot = (c: SaleCategory) => !c.parentId || !ids.has(c.parentId);
  const rootList = sorted.filter(isRoot);
  const hidden = new Set<string>();
  for (const c of sorted) if (c.showOnPos === false) hidden.add(c.id);
  for (const c of sorted) if (!isRoot(c) && hidden.has(c.parentId!)) hidden.add(c.id);
  const colors = new Map<string, string>();
  rootList.forEach((c, i) => colors.set(c.id, categoryColor(c.color, i)));
  const children = new Map<string, SaleCategory[]>();
  for (const c of sorted) {
    if (isRoot(c)) continue;
    colors.set(c.id, c.color && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : (colors.get(c.parentId!) ?? categoryColor(null, 0)));
    if (hidden.has(c.id)) continue;
    children.set(c.parentId!, [...(children.get(c.parentId!) ?? []), c]);
  }
  return { roots: rootList.filter((c) => !hidden.has(c.id)), children, hidden, colors };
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
  if (categoryId === ALL) return opts.hidden?.size ? items.filter((i) => !i.categoryId || !opts.hidden!.has(i.categoryId)) : items;
  const target = opts.sub ?? categoryId;
  return items.filter((i) => i.categoryId === target);
}

/** Arama kutusunda Enter: önce birebir barkod (ek barkodlar dahil) ya da kod, yoksa ilk eşleşen. */
export function bestMatch(items: SaleItem[], query: string): SaleItem | null {
  const raw = query.trim();
  if (!raw) return null;
  const exact = items.find((i) => matchesBarcode(i, raw) || (i.code && searchKey(i.code) === searchKey(raw)));
  return exact ?? filterItems(items, ALL, raw)[0] ?? null;
}

/** Alt kategori çipleri: ilki üst kategorinin kendi ürünleri. */
export function SubcategoryChips({
  parent,
  subcategories,
  value,
  colors,
  onChange,
}: {
  parent: SaleCategory;
  subcategories: SaleCategory[];
  value: string | null;
  colors: ReadonlyMap<string, string>;
  onChange(id: string | null): void;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const chips = [{ id: null as string | null, name: parent.name, color: colors.get(parent.id) ?? ds.ink3 }, ...subcategories.map((c) => ({ id: c.id as string | null, name: c.name, color: colors.get(c.id) ?? ds.ink3 }))];
  return (
    <Box component="nav" aria-label={`${parent.name} alt kategorileri`} sx={{ display: 'flex', gap: 0.75, overflowX: 'auto', pb: 1 }}>
      {chips.map((c) => {
        const active = c.id === value;
        return (
          <ButtonBase
            key={c.id ?? 'parent'}
            onClick={() => onChange(c.id)}
            aria-pressed={active}
            sx={{
              flex: 'none',
              gap: 1,
              minHeight: 44,
              px: 1.75,
              borderRadius: '22px',
              fontSize: 14.5,
              fontWeight: active ? 700 : 500,
              color: active ? ds.ink : ds.ink2,
              bgcolor: active ? ds.surface2 : ds.surface,
              border: `1px solid ${active ? c.color : ds.line}`,
              ...ring,
            }}
          >
            <Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: c.color }} />
            {c.name}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

/** Ürün görseli; yüklenemezse renkli kutu (adın baş harfi). */
function TileImage({ src, alt, color }: { src: string; alt: string; color: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <Box aria-hidden data-testid="tile-image-fallback" sx={{ height: 116, bgcolor: color, color: 'common.white', display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 24 }}>
        {alt.slice(0, 1).toLocaleUpperCase('tr')}
      </Box>
    );
  }
  return <Box component="img" src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} sx={{ display: 'block', width: '100%', height: 116, objectFit: 'cover' }} />;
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

export function CategoryRail({
  categories,
  colors,
  value,
  onChange,
}: {
  categories: SaleCategory[];
  colors: ReadonlyMap<string, string>;
  value: string;
  onChange(id: string): void;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const { t } = useLanguage();
  const all = [{ id: ALL, name: t('Tümü', 'All'), color: ds.ink3 }, ...categories.map((c) => ({ id: c.id, name: c.name, color: colors.get(c.id)! }))];
  return (
    <Box
      component="nav"
      aria-label="Kategoriler"
      sx={{
        bgcolor: ds.surface,
        borderBottom: `1px solid ${ds.line}`,
        overflow: 'auto',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'row',
        gap: 0.75,
        p: 1,
      }}
    >
      {all.map((c) => {
        const active = c.id === value;
        return (
          <ButtonBase
            key={c.id}
            onClick={() => onChange(c.id)}
            aria-pressed={active}
            sx={{
              flex: 'none',
              justifyContent: 'flex-start',
              gap: 1.25,
              minHeight: 44,
              px: 1.5,
              borderRadius: '8px',
              textAlign: 'left',
              fontWeight: active ? 700 : 500,
              fontSize: 15,
              color: active ? ds.ink : ds.ink2,
              bgcolor: active ? ds.surface2 : 'transparent',
              boxShadow: active ? `inset 0 -3px 0 ${ds.button}` : 'none',
              '&:hover': { bgcolor: ds.surface2 },
              ...ring,
            }}
          >
            <Box aria-hidden sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c.color, flex: 'none' }} />
            <Box component="span" sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {c.name}
            </Box>
          </ButtonBase>
        );
      })}
    </Box>
  );
}

export function CatalogPane({
  camera,
  items,
  showImages = true,
  allItems,
  colors,
  categoryNames,
  query,
  onQuery,
  onAdd,
  onSearchEnter,
  searchRef,
  inTicket,
  loading,
  error,
  nav,
  category,
  sub,
  onSub,
  multiplier,
  multiplierDraft,
  onClearMultiplier,
  onOpenMultiplier,
  readOnly,
  onDetail,
}: {
  camera?: React.ReactNode;
  items: SaleItem[];
  showImages?: boolean;
  allItems: SaleItem[];
  colors: ReadonlyMap<string, string>;
  categoryNames: ReadonlyMap<string, string>;
  query: string;
  onQuery(q: string): void;
  onAdd(item: SaleItem): void;
  onSearchEnter(): void;
  searchRef: RefObject<HTMLInputElement | null>;
  inTicket: ReadonlyMap<string, number>;
  loading: boolean;
  error: unknown;
  /** Alt kategori çipleri için (POS-1b). */
  nav?: CatalogNav;
  category?: string;
  sub?: string | null;
  onSub?(id: string | null): void;
  /** Bekleyen toplu kalem çarpanı ve yazılmakta olan sayı. */
  multiplier?: number | null;
  multiplierDraft?: string;
  onClearMultiplier?(): void;
  onOpenMultiplier?(): void;
  /** Panel ön izlemesi: kutucuklar dokunulmaz. */
  readOnly?: boolean;
  /** D1-8: seçeneksiz ürünü "ayrıntıyla ekle" (uzun basma ya da köşe simgesi). */
  onDetail?(item: SaleItem): void;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  // D1-8: uzun basma (550 ms) ayrıntı penceresini açar; ardından gelen tıklama eklemez.
  const press = useRef<{ timer?: ReturnType<typeof setTimeout>; fired: boolean }>({ fired: false });
  const cancelPress = () => clearTimeout(press.current.timer);
  // D1-12: ekran klavyesi (ayar açıksa); barkod okutma ve F2 klavyeyi açmaz.
  const osk = useOskField({ value: query, onChange: onQuery, onEnter: onSearchEnter, label: 'Ürün ara' });
  const { t } = useLanguage();
  const fallback = ds.line2;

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

  const parent = !query && nav && category && category !== ALL ? nav.roots.find((c) => c.id === category) : undefined;
  const subs = parent ? (nav!.children.get(parent.id) ?? []) : [];
  const emptyText = parent && subs.length && !sub ? 'Bu kategorinin kendi ürünü yok; yukarıdan bir alt kategori seçin.' : 'Bu kategoride ürün yok.';

  const body = useMemo(() => {
    if (loading) {
      return (
        <Box role="status" aria-label="Ürünler yükleniyor" sx={gridSx}>
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} variant="rounded" height={104} sx={{ borderRadius: '12px' }} />
          ))}
        </Box>
      );
    }
    if (!allItems.length) {
      return (
        <Box sx={{ display: 'grid', placeItems: 'center', textAlign: 'center', py: 8, px: 2 }}>
          {error ? (
            <Alert severity="warning">{errorText(error)}</Alert>
          ) : (
            <Box>
              <Typography variant="h6" component="p" fontWeight={700}>
                Satışta ürün yok
              </Typography>
              <Typography color="text.secondary">
                Panelden ürün ekleyin: <b>Panel › Satış ekranı › Katalog</b>. Eklenen ürünler bir dakika içinde burada görünür.
              </Typography>
            </Box>
          )}
        </Box>
      );
    }
    if (!items.length) {
      return (
        <Typography color="text.secondary" sx={{ py: 6, textAlign: 'center' }}>
          {query ? `"${query}" ile eşleşen ürün yok.` : emptyText}
        </Typography>
      );
    }
    return (
      <Box component="ul" aria-label="Ürünler" sx={{ ...gridSx, listStyle: 'none', m: 0, p: 0 }}>
        {items.map((item) => {
          const color = item.categoryId ? (colors.get(item.categoryId) ?? fallback) : fallback;
          const count = inTicket.get(item.id) ?? 0;
          const cat = item.categoryId ? categoryNames.get(item.categoryId) : undefined;
          const isSet = item.kind === 'SET';
          const hasOptions = !isSet && (item.groupIds?.length ?? 0) > 0;
          const kg = item.saleUnit === 'KG';
          const kindText = isSet ? ', menü' : hasOptions ? ', seçenekli' : kg ? ', kilogramla, miktar sorulur' : '';
          const soldOut = !!item.soldOut;
          const daily = item.dailyRemaining == null ? '' : item.dailyRemaining === 0 ? 'Günlük sınır doldu'
            : `Bugün ${item.dailyRemaining.toLocaleString('tr-TR')} ${kg ? 'kg' : 'adet'} kaldı`;
          const demoPosition = showImages && !item.imageUrl ? demoImagePosition(item.name) : undefined;
          const detail = !!onDetail && !readOnly && !soldOut && !isSet && !hasOptions && !kg;
          return (
            <Box component="li" key={item.id} sx={{ position: 'relative' }}>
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
                aria-label={`${item.name}, ${fmtMoney(item.price)}${kg ? ' / kg' : ''}${kindText}${daily ? ', ' + daily : ''}${soldOut ? ', tükendi' : item.remaining ? `, ${item.remaining} adet kaldı` : ''}${count ? `, adisyonda ${qtyText(count)}` : ''}`}
                aria-haspopup={!readOnly && !soldOut && (isSet || hasOptions || kg) ? 'dialog' : undefined}
                sx={{
                  position: 'relative',
                  width: '100%',
                  height: '100%',
                  minHeight: 104,
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  justifyContent: 'space-between',
                  textAlign: 'left',
                  gap: 0,
                  p: 0,
                  overflow: 'hidden',
                  borderRadius: '12px',
                  bgcolor: ds.surface,
                  border: 0,
                  transition: 'transform .08s, border-color .15s',
                  '&:hover': { bgcolor: ds.surface2 },
                  '&:active': { transform: 'scale(0.97)' },
                  '&.Mui-disabled': { opacity: 0.6 },
                  ...ring,
                }}
              >
                {!soldOut && item.remaining !== undefined && (
                  <Box aria-hidden sx={{ position: 'absolute', bottom: 8, right: detail ? 48 : 8, px: 0.75, height: 20, borderRadius: '6px', bgcolor: item.remaining <= 3 ? ds.warnSoft : ds.surface2, color: item.remaining <= 3 ? ds.warn : ds.ink2, fontSize: 11, fontWeight: 700, display: 'grid', placeItems: 'center' }}>
                    {item.remaining} kaldı
                  </Box>
                )}
                {soldOut && (
                  <Box aria-hidden sx={{ position: 'absolute', top: 8, right: 8, px: 0.75, height: 22, borderRadius: '6px', bgcolor: ds.critSoft, color: ds.crit, fontSize: 11.5, fontWeight: 700, display: 'grid', placeItems: 'center' }}>
                    Tükendi{count > 0 ? ` · ${qtyText(count)}` : ''}
                  </Box>
                )}
                <Box sx={{ width: '100%' }}>
                  {item.imageUrl && showImages ? (
                    <TileImage src={imageSrc(item.imageUrl)} alt={item.name} color={color} />
                  ) : demoPosition ? (
                    <Box aria-hidden sx={{ width: '100%', aspectRatio: '1.45', overflow: 'hidden', display: 'grid', alignItems: 'center',
                      '&::before': { content: '""', width: '100%', aspectRatio: '1', gridArea: '1/1', backgroundImage: 'url(/demo-menu.webp)', backgroundSize: '400% 200%', backgroundPosition: demoPosition },
                      gridTemplateRows: 'minmax(0, 1fr)' }} />
                  ) : (
                    <Box aria-hidden sx={{ height: 116, bgcolor: ds.surface2, display: 'grid', placeItems: 'center', color: ds.ink2, fontSize: 32, fontWeight: 700 }}>
                      {item.name.slice(0, 1).toLocaleUpperCase('tr')}
                    </Box>
                  )}
                  <Box sx={{ px: 1.25, pt: 1 }}>
                  <Typography
                    sx={{ fontWeight: 700, fontSize: 15, lineHeight: 1.25, pr: count || soldOut ? 3.5 : 0, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}
                  >
                    {item.name}
                  </Typography>
                  {daily && <Typography variant="caption" component="p" fontWeight={700} color={soldOut ? 'error' : 'text.secondary'}>{daily}</Typography>}
                  {(cat || item.code) && (
                    <Typography variant="caption" sx={{ color: ds.ink3, display: 'block', mt: 0.25 }} noWrap>
                      {[cat, item.code].filter(Boolean).join(' · ')}
                    </Typography>
                  )}
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5, flexWrap: 'wrap', minWidth: 0, px: 1.25, pb: 1, pt: 0.5, pr: detail ? 5.5 : 1.25 }}>
                  <Typography sx={{ ...displayNumberSx, fontSize: 18, whiteSpace: 'nowrap' }}>
                    {fmtMoney(item.price)}
                    {kg && (
                      <Box component="span" sx={{ fontSize: 13, fontWeight: 600, color: ds.ink3, ml: 0.25 }}>
                        /kg
                      </Box>
                    )}
                  </Typography>
                  {kg && !isSet && !hasOptions && (
                    <Box aria-hidden sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4, px: 0.75, height: 22, borderRadius: '6px', fontSize: 11.5, fontWeight: 700, flex: 'none', bgcolor: ds.surface2, color: ds.ink2 }}>
                      <ScaleOutlinedIcon sx={{ fontSize: 14 }} />
                      Kg
                    </Box>
                  )}
                  {(isSet || hasOptions) && (
                    <Box
                      aria-hidden
                      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4, px: 0.75, height: 22, borderRadius: '6px', fontSize: 11.5, fontWeight: 700, flex: 'none', bgcolor: isSet ? ds.accentSoft : ds.surface2, color: isSet ? ds.accent : ds.ink2 }}
                    >
                      {isSet ? <RestaurantMenuIcon sx={{ fontSize: 14 }} /> : <TuneIcon sx={{ fontSize: 14 }} />}
                      {isSet ? 'Menü' : 'Seçenekli'}
                    </Box>
                  )}
                </Box>
                {count > 0 && !soldOut && (
                  <Box
                    aria-hidden
                    sx={{ position: 'absolute', top: 8, right: 8, minWidth: 26, height: 26, px: 0.75, borderRadius: '13px', bgcolor: ds.button, color: ds.buttonText, fontSize: 13, fontWeight: 700, display: 'grid', placeItems: 'center' }}
                  >
                    {qtyText(count)}
                  </Box>
                )}
              </ButtonBase>
              {detail && (
                <IconButton
                  aria-label={`${item.name}: ayrıntıyla ekle (not, adet)`}
                  aria-haspopup="dialog"
                  onClick={() => onDetail!(item)}
                  sx={{ position: 'absolute', right: 2, bottom: 2, width: 44, height: 44, color: ds.ink3, '&:hover': { color: ds.accent } }}
                >
                  <EditNoteOutlinedIcon sx={{ fontSize: 22 }} />
                </IconButton>
              )}
            </Box>
          );
        })}
      </Box>
    );
  }, [loading, allItems.length, items, error, query, colors, categoryNames, inTicket, ds, ring, fallback, onAdd, readOnly, emptyText, onDetail, showImages]);
  const showMult = !readOnly && (multiplier != null || !!multiplierDraft);

  return (
    <Box component="section" aria-label="Ürün seçimi" sx={{ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ p: 1.5, pb: 1, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <TextField
          inputRef={searchRef}
          sx={{ flex: '1 1 180px', minWidth: 0 }}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={onKey}
          placeholder={t('Ürün adı, kodu ya da barkod', 'Name, code or barcode')}
          autoComplete="off"
          slotProps={{
            htmlInput: { 'aria-label': 'Ürün ara', 'aria-keyshortcuts': 'F2', enterKeyHint: 'search', ...osk },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ color: ds.ink3 }} />
                </InputAdornment>
              ),
              endAdornment: (
                <InputAdornment position="end">
                  {camera}
                  <Kbd>F2</Kbd>
                </InputAdornment>
              ),
              sx: { height: 48, borderRadius: '10px', bgcolor: ds.surface, fontSize: 16 },
            },
          }}
        />
      {(showMult || (!readOnly && onOpenMultiplier)) && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          {onOpenMultiplier && (
            <Button variant="text" color="inherit" onClick={onOpenMultiplier} aria-keyshortcuts="*" sx={{ minHeight: 44, whiteSpace: 'nowrap', fontWeight: 600 }}>
              × Toplu adet
            </Button>
          )}
          <Box aria-live="polite" sx={{ display: 'contents' }}>
            {showMult && (
              <Box
                role="status"
                aria-label={multiplier != null ? `Çarpan ${multiplierText(multiplier)}: sonraki ürün bu miktarla eklenir` : `Yazılan adet ${multiplierDraft}; onaylamak için × ya da * tuşu`}
                sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, pl: 1.5, pr: 0.5, minHeight: 44, borderRadius: '22px', bgcolor: multiplier != null ? ds.accentSoft : ds.surface2, color: multiplier != null ? ds.accent : ds.ink2, fontWeight: 700 }}
              >
                <span>{multiplier != null ? `${multiplierText(multiplier)} sonraki ürün` : `${multiplierDraft}… (× ya da *)`}</span>
                <Button size="small" onClick={onClearMultiplier} startIcon={<CloseIcon />} aria-label="Çarpanı temizle" aria-keyshortcuts="Escape" sx={{ minHeight: 44, color: 'inherit' }}>
                  Temizle
                </Button>
              </Box>
            )}
          </Box>
        </Box>
      )}
      </Box>
      {parent && subs.length > 0 && onSub && (
        <Box sx={{ px: 1.5 }}>
          <SubcategoryChips parent={parent} subcategories={subs} value={sub ?? null} colors={nav!.colors} onChange={onSub} />
        </Box>
      )}
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 1.5, pb: 1.5 }}>{body}</Box>
    </Box>
  );
}

const gridSx = { display: 'grid', gap: 1.25, gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }, gridAutoRows: 'minmax(200px, auto)' } as const;
