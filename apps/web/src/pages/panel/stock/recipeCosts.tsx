/** Reçetede fire, ek maliyet kalemleri ve kaydetmeden maliyet denemesi. Stok ve üretim reçeteleri ortak kullanır. */
import { Alert, Box, InputAdornment, MenuItem, Select, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';

import { currentLocale, t } from '../../../i18n';
import { fmtMoney, fmtPct } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { fmtQty, fmtUnitCost, parseQty, qtyInput } from '../../../lib/stock';
import type { ExtraCosts } from '../../../lib/stock2';
import { useDebounced } from '../../../lib/useDebounced';
import { kurusOf, MoneyField, QtyField, tlInput } from './common';

const MAX_WASTE = 95;

/** Kutudaki fire yüzdesi; boşsa 0, geçersizse null. */
export function wasteOf(text: string): number | null {
  if (!text.trim()) return 0;
  const n = parseQty(text);
  return n !== null && n <= MAX_WASTE && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? n : null;
}

type SavedWaste = { wastePercent?: number; wasteQuantity?: number };
/** Satırın fire kutusu: yüzde ya da satırın birimiyle miktar. */
export interface WasteDraft {
  waste: string;
  wasteIn: 'percent' | 'quantity';
}
export const wasteDraft = (l?: SavedWaste): WasteDraft =>
  l?.wasteQuantity ? { waste: qtyInput(l.wasteQuantity), wasteIn: 'quantity' } : { waste: l?.wastePercent ? qtyInput(l.wastePercent) : '', wasteIn: 'percent' };

/** Kutudaki fire; geçersizse null. */
export function wasteRead(d: WasteDraft): { wastePercent: number; wasteQuantity: number } | null {
  if (d.wasteIn === 'percent') {
    const wastePercent = wasteOf(d.waste);
    return wastePercent === null ? null : { wastePercent, wasteQuantity: 0 };
  }
  const wasteQuantity = d.waste.trim() ? parseQty(d.waste) : 0;
  return wasteQuantity === null || wasteQuantity < 0 ? null : { wastePercent: 0, wasteQuantity };
}

/** Kayıtlı satırlara göre sunucu miktarla fireyi biliyor mu; satır yoksa belli değildir (undefined). */
export const knowsWasteQuantity = (lines: readonly SavedWaste[]): boolean | undefined => (lines.length ? lines.every((l) => l.wasteQuantity !== undefined) : undefined);

/** Gönderilecek fire. Miktar alanı yalnız doluysa ya da sunucunun bildiği görüldüyse gider: 0, kayıtlı miktarı kaldırır. */
export function wasteOut(d: WasteDraft, known: boolean | undefined): { wastePercent: number; wasteQuantity?: number } | null {
  const w = wasteRead(d);
  return w && (known || w.wasteQuantity ? w : { wastePercent: w.wastePercent });
}

const round = (n: number, digits: number) => Number(n.toFixed(digits));
/** Yüzde ile miktar arasında geçiş: brüt miktar aynı kalacak biçimde çevrilir; çevrilemeyen boşalır. */
export function switchWaste(d: WasteDraft, quantityText: string, wasteIn: WasteDraft['wasteIn']): WasteDraft {
  if (d.wasteIn === wasteIn) return d;
  const [w, quantity] = [wasteRead(d), parseQty(quantityText)];
  if (!w || !quantity) return { waste: '', wasteIn };
  const value = wasteIn === 'quantity' ? round((quantity * w.wastePercent) / (100 - w.wastePercent), 4) : round((100 * w.wasteQuantity) / (quantity + w.wasteQuantity), 2);
  return { waste: value && (wasteIn === 'quantity' || value <= MAX_WASTE) ? qtyInput(value) : '', wasteIn };
}

/** "Net 800 g · Brüt 1.000 g"; fire yoksa boş. */
export function netGross(quantity: number | null, percent: number | null | undefined, unit: string, wasteQuantity = 0): string {
  if (!quantity || (!percent && !wasteQuantity)) return '';
  return t('Net {net} {birim} · Brüt {brut} {birim}', { net: fmtQty(quantity), brut: fmtQty((quantity + wasteQuantity) / (1 - (percent ?? 0) / 100)), birim: unit });
}

/** Kutuların dokunma alanı. */
const touchInput = { '& .MuiInputBase-root': { minHeight: 44 } } as const;
/** Malzeme satırının sütunları: ürün, miktar, birim, fire, sil; altında net ve brüt miktar. Dar ekranda fire ikinci sıraya iner. */
export const recipeLineGrid = { ...touchInput, display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr 44px', md: 'minmax(180px, 3fr) 120px 110px 150px 44px' } } as const;
export const recipeLineDelete = { width: 44, height: 44, order: { xs: 1, md: 0 } } as const;

/** Fire kutusu. `unit` verilirse (sunucu miktarla fireyi biliyorsa) yüzde yerine satırın birimi seçilebilir. */
export function WasteField(props: { value: WasteDraft; quantity: string; onChange(v: WasteDraft): void; disabled?: boolean; unit?: string; label: string }) {
  const { value, unit } = props;
  const bad = wasteRead(value) === null;
  const picker = unit ? (
    <InputAdornment position="end">
      <Select
        variant="standard"
        disableUnderline
        disabled={props.disabled}
        value={value.wasteIn}
        onChange={(e) => props.onChange(switchWaste(value, props.quantity, e.target.value as WasteDraft['wasteIn']))}
        inputProps={{ 'aria-label': t('{alan}: yüzde ya da miktar', { alan: props.label }) }}
        sx={{ '& .MuiSelect-select': { minHeight: 44, minWidth: 28, display: 'flex', alignItems: 'center' } }}
      >
        <MenuItem value="percent">%</MenuItem>
        <MenuItem value="quantity">{unit}</MenuItem>
      </Select>
    </InputAdornment>
  ) : undefined;
  return (
    <Box sx={{ order: { xs: 2, md: 0 }, gridColumn: { xs: picker ? '1 / 3' : 'auto', md: 'auto' } }}>
      <QtyField
        label={t('Fire')}
        unit="%"
        value={value.waste}
        onChange={(waste) => props.onChange({ ...value, waste })}
        disabled={props.disabled}
        error={bad}
        helperText={bad ? (value.wasteIn === 'percent' ? t('0–95 arası') : t('Miktarı sayı olarak yazın.')) : undefined}
        fullWidth
        slotProps={{ htmlInput: { 'aria-label': props.label, maxLength: value.wasteIn === 'percent' ? 6 : 14 }, ...(picker ? { input: { endAdornment: picker, sx: { pr: 0.5 } } } : {}) }}
      />
    </Box>
  );
}

export function NetGross(props: { quantity: string; waste: WasteDraft; unit: string }) {
  const w = wasteRead(props.waste);
  const text = w ? netGross(parseQty(props.quantity), w.wastePercent, props.unit, w.wasteQuantity) : '';
  if (!text) return null;
  return (
    <Typography variant="caption" color="text.secondary" sx={{ order: 3, gridColumn: { xs: '1 / -1', md: '2 / -1' }, alignSelf: 'center' }}>
      {text}
    </Typography>
  );
}

/** "%20 fire" ya da "200 g fire"; fire yoksa boş. */
export const wasteText = (l: SavedWaste & { unit: string }) =>
  l.wasteQuantity ? t('{miktar} {birim} fire', { miktar: fmtQty(l.wasteQuantity), birim: l.unit }) : l.wastePercent ? t('%{oran} fire', { oran: fmtQty(l.wastePercent) }) : '';

/** Kayıtlı satırların kısa yazımı: "Un 800 g (%20 fire)". */
export const lineText = (l: SavedWaste & { productName: string; quantity: number; unit: string }) => `${l.productName} ${fmtQty(l.quantity)} ${l.unit}${wasteText(l) ? ` (${wasteText(l)})` : ''}`;

// ---------------------------------------------------------------------------
// Ek kalemler
// ---------------------------------------------------------------------------

type ExtraKey = keyof ExtraCosts;
export type ExtraDraft = Record<ExtraKey, string>;
const EXTRA_KEYS = ['laborCost', 'packagingCost', 'transferCost', 'otherCost'] as const;
const extraLabel = (k: ExtraKey) => (k === 'laborCost' ? t('İşçilik') : k === 'packagingCost' ? t('Paketleme') : k === 'transferCost' ? t('Transfer|gider') : t('Diğer'));

export const extraDraft = (e?: Partial<ExtraCosts> | null): ExtraDraft => ({ laborCost: tlInput(e?.laborCost || null), packagingCost: tlInput(e?.packagingCost || null), otherCost: tlInput(e?.otherCost || null), transferCost: tlInput(e?.transferCost || null) });

/** Kutulardaki kalemler (kuruş); boş kutu 0. Transfer yalnız doluysa ya da kayıtta varsa (`saved`) gider. Geçersizse ileti döner. */
export function extrasOut(d: ExtraDraft, saved?: Partial<ExtraCosts> | null): ExtraCosts | string {
  const out: ExtraCosts = { laborCost: 0, packagingCost: 0, otherCost: 0, ...(saved?.transferCost === undefined ? {} : { transferCost: 0 }) };
  for (const k of EXTRA_KEYS) {
    if (!d[k].trim()) continue;
    const v = kurusOf(d[k]);
    if (v === null) return t('{ad}: geçerli bir tutar girin.', { ad: extraLabel(k) });
    out[k] = v;
  }
  return out;
}

/** `saved`: kayıtlı reçete. Transferi yazmıyorsa sunucu o kalemi bilmez, kutusu çıkmaz. */
export function ExtraCostFields({ value, onChange, hint, saved }: { value: ExtraDraft; onChange(v: ExtraDraft): void; hint: string; saved?: Partial<ExtraCosts> | null }) {
  const keys = EXTRA_KEYS.filter((k) => k !== 'transferCost' || !saved || saved.transferCost !== undefined);
  return (
    <div>
      <Typography variant="subtitle2">{t('Ek maliyetler')}</Typography>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0, mb: 1 }}>
        {hint}
      </Typography>
      <Box role="group" aria-label={t('Ek maliyetler')} sx={{ ...touchInput, display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: `repeat(${keys.length}, 1fr)` } }}>
        {keys.map((k) => (
          <MoneyField key={k} label={extraLabel(k)} value={value[k]} onChange={(v) => onChange({ ...value, [k]: v })} fullWidth />
        ))}
      </Box>
    </div>
  );
}

/** Sıfır olmayan kalemler, gösterim sırasıyla. */
export const extraRows = (e: Partial<ExtraCosts> | null | undefined) => EXTRA_KEYS.map((k) => ({ key: k, label: extraLabel(k), amount: e?.[k] ?? 0 })).filter((r) => r.amount > 0);

type Costed = { lines: (SavedWaste & { productId: string; productName: string; unit: string })[]; extras: Partial<ExtraCosts> | null | undefined };

/** Fire ve ek kalemlerde önceki sürüme göre fark: "Un firesi %0 → %20". */
export function costChanges(before: Costed, after: Costed): string[] {
  const wastes = (c: Costed, id: string) => c.lines.filter((l) => l.productId === id && (l.wastePercent || l.wasteQuantity)).map((l) => (l.wasteQuantity ? `${fmtQty(l.wasteQuantity)} ${l.unit}` : fmtPct(l.wastePercent!, 2))).join(' + ') || fmtPct(0);
  const out: string[] = [];
  for (const [id, name] of new Map(after.lines.map((l) => [l.productId, l.productName]))) {
    const [was, is] = [wastes(before, id), wastes(after, id)];
    if (was !== is) out.push(t('{ad} firesi {once} → {sonra}', { ad: name, once: was, sonra: is }));
  }
  if (before.extras && after.extras)
    for (const k of EXTRA_KEYS) {
      const [was, is] = [before.extras[k] ?? 0, after.extras[k] ?? 0];
      if (was !== is) out.push(`${extraLabel(k)} ${fmtMoney(was)} → ${fmtMoney(is)}`);
    }
  return out;
}

// ---------------------------------------------------------------------------
// Deneme
// ---------------------------------------------------------------------------

interface Preview {
  cost: number;
  min: number;
  max: number;
  unitCost: number | null;
  incomplete: boolean;
  missing: string[];
  grossProfit: number | null;
  margin: number | null;
}

/**
 * Yazılan içeriğin maliyeti; kayıt oluşmaz. `body` boşsa (form eksik ya da
 * değişmemiş) gösterilmez. Maliyeti göremeyen kişide sunucu reddeder, alan gizli kalır.
 */
export function RecipeTrial({ body, unit }: { body: Record<string, unknown> | null; unit?: string }) {
  const { api, accountId } = useSession();
  const text = body ? JSON.stringify(body) : '';
  const settled = useDebounced(text, 400);
  const q = useQuery({
    queryKey: ['stock-recipe-preview', accountId, settled],
    queryFn: () => api.post<Preview>('/stock/recipes/preview', JSON.parse(settled)),
    enabled: !!settled && !!body,
    retry: false,
    placeholderData: (previous) => previous,
  });
  const p = q.data;
  if (!body || !p || q.isError) return null;
  return (
    <Alert severity={p.incomplete ? 'warning' : 'success'} role="status" aria-label={t('Maliyet denemesi')} icon={false} sx={{ opacity: settled !== text || q.isPlaceholderData ? 0.6 : 1 }}>
      <Stack spacing={0.25}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {t('Yeni maliyet: {tutar}', { tutar: fmtMoney(p.cost) })}
          {p.max !== p.min ? t(' (opsiyonlarla {enAz} – {enCok})', { enAz: fmtMoney(p.min), enCok: fmtMoney(p.max) }) : ''}
          {p.unitCost !== null ? ` · ${t('Birim maliyet')} ${fmtUnitCost(p.unitCost)}${unit ? ` / ${unit}` : ''}` : ''}
        </Typography>
        {p.margin !== null && (
          <Typography variant="body2">
            {t('Kâr {tutar} · Kâr oranı %{oran}', { tutar: fmtMoney(p.grossProfit ?? 0), oran: p.margin.toLocaleString(currentLocale()) })}
          </Typography>
        )}
        {p.incomplete && <Typography variant="body2">{t('Alış fiyatı olmayan malzeme: {liste}', { liste: p.missing.join(', ') })}</Typography>}
        <Typography variant="caption">{t('Deneme: henüz kaydedilmedi.')}</Typography>
      </Stack>
    </Alert>
  );
}
