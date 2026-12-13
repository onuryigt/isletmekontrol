/** Kategoriler, arama kutusu ve ürün ızgarası. */
import RestaurantMenuIcon from '@mui/icons-material/RestaurantMenu';
import SearchIcon from '@mui/icons-material/Search';
import TuneIcon from '@mui/icons-material/Tune';
import { Alert, Box, ButtonBase, InputAdornment, Skeleton, TextField, Typography } from '@mui/material';
import { type KeyboardEvent, type RefObject, useMemo } from 'react';

import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import { fmtMoney } from '../../lib/format';
import type { SaleCategory, SaleItem } from '../../lib/pos';
import { displayNumberSx, Kbd, searchKey, useFocusRing } from './ui';

export const ALL = 'all';

/** Arama: ad, kod ve barkodda; kategoriye bakmaz. */
export function filterItems(items: SaleItem[], categoryId: string, query: string): SaleItem[] {
  const q = searchKey(query);
  if (q) {
    return items.filter((i) => searchKey(i.name).includes(q) || (i.code && searchKey(i.code).includes(q)) || (i.barcode && i.barcode.includes(q)));
  }
  return categoryId === ALL ? items : items.filter((i) => i.categoryId === categoryId);
}

/** Arama kutusunda Enter: önce birebir barkod/kod, yoksa ilk eşleşen. */
export function bestMatch(items: SaleItem[], query: string): SaleItem | null {
  const raw = query.trim();
  if (!raw) return null;
  const exact = items.find((i) => i.barcode === raw || (i.code && searchKey(i.code) === searchKey(raw)));
  return exact ?? filterItems(items, ALL, raw)[0] ?? null;
}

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
  const all = [{ id: ALL, name: 'Tümü', color: ds.ink3 }, ...categories.map((c) => ({ id: c.id, name: c.name, color: colors.get(c.id)! }))];
  return (
    <Box
      component="nav"
      aria-label="Kategoriler"
      sx={{
        bgcolor: ds.surface,
        borderRight: { md: `1px solid ${ds.line}` },
        borderBottom: { xs: `1px solid ${ds.line}`, md: 0 },
        overflow: 'auto',
        minHeight: 0,
        display: 'flex',
        flexDirection: { xs: 'row', md: 'column' },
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
              minHeight: 52,
              px: 1.5,
              borderRadius: '10px',
              textAlign: 'left',
              fontWeight: active ? 700 : 500,
              fontSize: 15,
              color: active ? ds.ink : ds.ink2,
              bgcolor: active ? ds.surface2 : 'transparent',
              border: `1px solid ${active ? ds.line2 : 'transparent'}`,
              boxShadow: active ? `inset 4px 0 0 ${c.color}` : 'none',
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
  items,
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
}: {
  items: SaleItem[];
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
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const fallback = ds.line2;

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onSearchEnter();
    } else if (e.key === 'Escape' && query) {
      e.preventDefault();
      e.stopPropagation();
      onQuery('');
    }
  };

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
          {query ? `"${query}" ile eşleşen ürün yok.` : 'Bu kategoride ürün yok.'}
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
          const kindText = isSet ? ', menü' : hasOptions ? ', seçenekli' : '';
          const soldOut = !!item.soldOut;
          return (
            <li key={item.id}>
              <ButtonBase
                onClick={() => onAdd(item)}
                disabled={soldOut}
                aria-label={`${item.name}, ${fmtMoney(item.price)}${kindText}${soldOut ? ', tükendi' : item.remaining ? `, ${item.remaining} adet kaldı` : ''}${count ? `, adisyonda ${count}` : ''}`}
                aria-haspopup={isSet || hasOptions ? 'dialog' : undefined}
                sx={{
                  position: 'relative',
                  width: '100%',
                  height: '100%',
                  minHeight: 104,
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  justifyContent: 'space-between',
                  textAlign: 'left',
                  gap: 1,
                  p: 1.5,
                  pl: 2,
                  borderRadius: '12px',
                  bgcolor: ds.surface,
                  border: `1px solid ${count ? ds.line2 : ds.line}`,
                  boxShadow: `inset 5px 0 0 ${color}`,
                  transition: 'transform .08s, border-color .15s',
                  '&:hover': { borderColor: ds.line2 },
                  '&:active': { transform: 'scale(0.97)' },
                  '&.Mui-disabled': { opacity: 0.5, boxShadow: `inset 5px 0 0 ${ds.line2}` },
                  ...ring,
                }}
              >
                {!soldOut && item.remaining !== undefined && (
                  <Box aria-hidden sx={{ position: 'absolute', bottom: 8, right: 8, px: 0.75, height: 20, borderRadius: '6px', bgcolor: item.remaining <= 3 ? ds.warnSoft : ds.surface2, color: item.remaining <= 3 ? ds.warn : ds.ink2, fontSize: 11, fontWeight: 700, display: 'grid', placeItems: 'center' }}>
                    {item.remaining} kaldı
                  </Box>
                )}
                {soldOut && (
                  <Box aria-hidden sx={{ position: 'absolute', top: 8, right: 8, px: 0.75, height: 22, borderRadius: '6px', bgcolor: ds.critSoft, color: ds.crit, fontSize: 11.5, fontWeight: 700, display: 'grid', placeItems: 'center' }}>
                    Tükendi
                  </Box>
                )}
                <Box>
                  <Typography
                    sx={{ fontWeight: 600, fontSize: 15, lineHeight: 1.25, pr: count ? 3.5 : 0, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
                  >
                    {item.name}
                  </Typography>
                  {(cat || item.code) && (
                    <Typography variant="caption" sx={{ color: ds.ink3, display: 'block', mt: 0.25 }} noWrap>
                      {[cat, item.code].filter(Boolean).join(' · ')}
                    </Typography>
                  )}
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                  <Typography sx={{ ...displayNumberSx, fontSize: 18 }}>{fmtMoney(item.price)}</Typography>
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
                {count > 0 && (
                  <Box
                    aria-hidden
                    sx={{ position: 'absolute', top: 8, right: 8, minWidth: 26, height: 26, px: 0.75, borderRadius: '13px', bgcolor: ds.button, color: ds.buttonText, fontSize: 13, fontWeight: 700, display: 'grid', placeItems: 'center' }}
                  >
                    {count}
                  </Box>
                )}
              </ButtonBase>
            </li>
          );
        })}
      </Box>
    );
  }, [loading, allItems.length, items, error, query, colors, categoryNames, inTicket, ds, ring, fallback, onAdd]);

  return (
    <Box component="section" aria-label="Ürün seçimi" sx={{ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ p: 1.5, pb: 1 }}>
        <TextField
          inputRef={searchRef}
          fullWidth
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={onKey}
          placeholder="Ürün adı, kodu ya da barkod"
          autoComplete="off"
          slotProps={{
            htmlInput: { 'aria-label': 'Ürün ara', 'aria-keyshortcuts': 'F2', enterKeyHint: 'search' },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ color: ds.ink3 }} />
                </InputAdornment>
              ),
              endAdornment: (
                <InputAdornment position="end">
                  <Kbd>F2</Kbd>
                </InputAdornment>
              ),
              sx: { height: 48, borderRadius: '10px', bgcolor: ds.surface, fontSize: 16 },
            },
          }}
        />
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 1.5, pb: 1.5 }}>{body}</Box>
    </Box>
  );
}

const gridSx = { display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gridAutoRows: 'minmax(104px, auto)' } as const;
