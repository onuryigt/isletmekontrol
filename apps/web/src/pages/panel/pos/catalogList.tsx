/** Satış kataloğu ürün listesinin süzgeçleri ve görünen sütunları. */
import ViewColumnOutlinedIcon from '@mui/icons-material/ViewColumnOutlined';
import { Button, Checkbox, ListItemIcon, ListItemText, Menu, MenuItem, Stack, TextField } from '@mui/material';
import { useState } from 'react';

import { t as translate, tx } from '../../../i18n';
import { type MenuItem as PosMenuItem, taxLabel } from '../../../lib/pos';
import { readCatalogPref } from '../../../lib/posD1b';
import { useNarrow } from './common';

/** Anahtarlar adres çubuğundaki adlardır; süzülmüş liste bağlantıyla paylaşılır. */
export type ListFilter = { kdv: string; tur: string; durum: string; recete: string };

const KINDS = [
  { value: 'urun', label: tx('Tek ürün'), is: (i: PosMenuItem) => i.kind !== 'SET' },
  { value: 'menu', label: tx('Menü'), is: (i: PosMenuItem) => i.kind === 'SET' },
  { value: 'kg', label: tx('Kilogramla satılan'), is: (i: PosMenuItem) => i.saleUnit === 'KG' },
  { value: 'gece', label: tx('Gecelik satılan'), is: (i: PosMenuItem) => i.saleUnit === 'LODGING' },
];
const STATES = [
  { value: 'acik', label: tx('Satışa açık'), is: (i: PosMenuItem) => i.active },
  { value: 'kapali', label: tx('Satışa kapalı'), is: (i: PosMenuItem) => !i.active },
];
const RECIPES = [
  { value: 'var', label: tx('Reçetesi var'), is: (i: PosMenuItem) => !!i.recipe },
  // Menü ürününün maliyeti bileşenlerinden gelir; eksik sayılmaz.
  { value: 'yok', label: tx('Reçetesi yok'), is: (i: PosMenuItem) => i.kind !== 'SET' && !i.recipe },
];

/** Tanınmayan değer süzgeç sayılmaz; bozuk bağlantı boş liste göstermesin. */
export function readListFilter(params: URLSearchParams): ListFilter {
  const one = (key: string, choices: { value: string }[]) => choices.find((c) => c.value === params.get(key))?.value ?? '';
  const kdv = params.get('kdv') ?? '';
  return { kdv: /^\d{1,5}$/.test(kdv) ? kdv : '', tur: one('tur', KINDS), durum: one('durum', STATES), recete: one('recete', RECIPES) };
}

export function matchesListFilter(i: PosMenuItem, f: ListFilter) {
  const ok = (choices: { value: string; is(i: PosMenuItem): boolean }[], value: string) => !value || !!choices.find((c) => c.value === value)?.is(i);
  // Menü ürününün KDV'si bileşenlerindendir, tek oranı yoktur.
  return (!f.kdv || (i.kind !== 'SET' && i.taxRateBp === Number(f.kdv))) && ok(KINDS, f.tur) && ok(STATES, f.durum) && ok(RECIPES, f.recete);
}

export function ListFilterRow({ items, value, onChange }: { items: PosMenuItem[]; value: ListFilter; onChange(patch: Partial<ListFilter>): void }) {
  const rates = [...new Set([...items.filter((i) => i.kind !== 'SET').map((i) => i.taxRateBp), ...(value.kdv ? [Number(value.kdv)] : [])])].sort((a, b) => a - b);
  const field = (key: keyof ListFilter, label: string, all: string, options: { value: string; label: string }[]) => (
    <TextField select size="small" label={label} value={value[key]} onChange={(e) => onChange({ [key]: e.target.value })} sx={{ flex: '1 1 160px' }} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
      <MenuItem value="">{all}</MenuItem>
      {options.map((o) => <MenuItem key={o.value} value={o.value}>{translate(o.label)}</MenuItem>)}
    </TextField>
  );
  return (
    <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} alignItems="center" flexWrap="wrap" useFlexGap role="group" aria-label={translate('Süzgeçler')}>
      {field('kdv', translate('KDV oranı'), translate('Bütün oranlar'), rates.map((bp) => ({ value: String(bp), label: taxLabel(bp) })))}
      {field('tur', translate('Ürün türü'), translate('Bütün türler'), KINDS)}
      {field('durum', translate('Satış durumu'), translate('Bütün durumlar'), STATES)}
      {field('recete', translate('Reçete'), translate('Reçeteli ve reçetesiz'), RECIPES)}
      <Button disabled={!Object.values(value).some(Boolean)} onClick={() => onChange({ kdv: '', tur: '', durum: '', recete: '' })} sx={{ minHeight: 40 }}>
        {translate('Süzgeçleri temizle')}
      </Button>
    </Stack>
  );
}

export const CATALOG_COLUMNS = [
  { value: 'kategori', label: tx('Kategori'), on: true },
  { value: 'kod', label: tx('Kısa kod'), on: false },
  { value: 'barkod', label: tx('Barkod'), on: false },
  { value: 'fiyat', label: tx('Fiyat · KDV'), on: true },
  { value: 'maliyet', label: tx('Maliyet ve marj'), on: true },
  { value: 'hazirlama', label: tx('Hazırlama'), on: false },
  { value: 'degisiklik', label: tx('Son değişiklik'), on: false },
  { value: 'satis', label: tx('Son 30 günün satışı'), on: true },
  { value: 'durum', label: tx('Satışta'), on: true },
] as const;
export type CatalogColumn = (typeof CATALOG_COLUMNS)[number]['value'];

export function readColumns(prefKey: string | null): CatalogColumn[] {
  const saved = readCatalogPref(prefKey).columns;
  return CATALOG_COLUMNS.filter((c) => (Array.isArray(saved) ? saved.includes(c.value) : c.on)).map((c) => c.value);
}

/** Telefonda liste kart olarak gelir; sütun seçimi yalnız tabloda anlamlıdır. */
export function ColumnMenu({ value, hasSales, onChange }: { value: readonly CatalogColumn[]; hasSales: boolean; onChange(next: CatalogColumn[]): void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const narrow = useNarrow();
  if (narrow) return null;
  // Kategori sütunu yalnız bütün listede, satış sütunu yalnız kategori içinde görünür.
  const choices = CATALOG_COLUMNS.filter((c) => c.value !== (hasSales ? 'kategori' : 'satis'));
  return (
    <>
      <Button variant="outlined" startIcon={<ViewColumnOutlinedIcon />} aria-haspopup="menu" aria-expanded={!!anchor} onClick={(e) => setAnchor(e.currentTarget)} sx={{ minHeight: 40 }}>
        {translate('Sütunlar')}
      </Button>
      <Menu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} slotProps={{ list: { 'aria-label': translate('Sütunlar'), dense: true } }}>
        {choices.map((c) => {
          const on = value.includes(c.value);
          return (
            <MenuItem key={c.value} role="menuitemcheckbox" aria-checked={on} onClick={() => onChange(CATALOG_COLUMNS.map((x) => x.value).filter((x) => (x === c.value ? !on : value.includes(x))))}>
              <ListItemIcon><Checkbox edge="start" size="small" checked={on} tabIndex={-1} disableRipple slotProps={{ input: { 'aria-hidden': true } }} /></ListItemIcon>
              <ListItemText>{translate(c.label)}</ListItemText>
            </MenuItem>
          );
        })}
      </Menu>
    </>
  );
}
