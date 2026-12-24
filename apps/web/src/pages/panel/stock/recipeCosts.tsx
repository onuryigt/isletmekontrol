/** Reçetede fire, ek maliyet kalemleri ve kaydetmeden maliyet denemesi. Stok ve üretim reçeteleri ortak kullanır. */
import { Alert, Box, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';

import { currentLocale, t } from '../../../i18n';
import { fmtMoney } from '../../../lib/format';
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
export const wasteInput = (percent: number | undefined) => (percent ? qtyInput(percent) : '');

/** "Net 800 g · Brüt 1.000 g"; fire yoksa boş. */
export function netGross(quantity: number | null, percent: number | null | undefined, unit: string): string {
  if (!quantity || !percent) return '';
  return t('Net {net} {birim} · Brüt {brut} {birim}', { net: fmtQty(quantity), brut: fmtQty(quantity / (1 - percent / 100)), birim: unit });
}

/** Kutuların dokunma alanı. */
const touchInput = { '& .MuiInputBase-root': { minHeight: 44 } } as const;
/** Malzeme satırının sütunları: ürün, miktar, birim, fire, sil; altında net ve brüt miktar. Dar ekranda fire ikinci sıraya iner. */
export const recipeLineGrid = { ...touchInput, display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr 44px', md: 'minmax(180px, 3fr) 120px 110px 100px 44px' } } as const;
export const recipeLineDelete = { width: 44, height: 44, order: { xs: 1, md: 0 } } as const;

export function WasteField(props: { value: string; onChange(v: string): void; disabled?: boolean; label: string }) {
  const bad = wasteOf(props.value) === null;
  return (
    <Box sx={{ order: { xs: 2, md: 0 } }}>
      <QtyField label={t('Fire')} unit="%" value={props.value} onChange={props.onChange} disabled={props.disabled} error={bad} helperText={bad ? t('0–95 arası') : undefined} fullWidth slotProps={{ htmlInput: { 'aria-label': props.label, maxLength: 6 } }} />
    </Box>
  );
}

export function NetGross(props: { quantity: string; waste: string; unit: string }) {
  const text = netGross(parseQty(props.quantity), wasteOf(props.waste), props.unit);
  if (!text) return null;
  return (
    <Typography variant="caption" color="text.secondary" sx={{ order: 3, gridColumn: { xs: '2 / -1', md: '2 / -1' }, alignSelf: 'center' }}>
      {text}
    </Typography>
  );
}

/** Kayıtlı satırların kısa yazımı: "Un 800 g (%20 fire)". */
export const lineText = (l: { productName: string; quantity: number; unit: string; wastePercent?: number }) =>
  `${l.productName} ${fmtQty(l.quantity)} ${l.unit}${l.wastePercent ? ` (${t('%{oran} fire', { oran: fmtQty(l.wastePercent) })})` : ''}`;

// ---------------------------------------------------------------------------
// Ek kalemler
// ---------------------------------------------------------------------------

export type ExtraDraft = Record<keyof ExtraCosts, string>;
const EXTRA_KEYS = ['laborCost', 'packagingCost', 'otherCost'] as const;
const extraLabel = (k: keyof ExtraCosts) => (k === 'laborCost' ? t('İşçilik') : k === 'packagingCost' ? t('Paketleme') : t('Diğer'));

export const extraDraft = (e?: Partial<ExtraCosts> | null): ExtraDraft => ({ laborCost: tlInput(e?.laborCost || null), packagingCost: tlInput(e?.packagingCost || null), otherCost: tlInput(e?.otherCost || null) });

/** Kutulardaki kalemler (kuruş); boş kutu 0. Geçersizse ileti döner. */
export function extrasOut(d: ExtraDraft): ExtraCosts | string {
  const out = { laborCost: 0, packagingCost: 0, otherCost: 0 };
  for (const k of EXTRA_KEYS) {
    if (!d[k].trim()) continue;
    const v = kurusOf(d[k]);
    if (v === null) return t('{ad}: geçerli bir tutar girin.', { ad: extraLabel(k) });
    out[k] = v;
  }
  return out;
}

export function ExtraCostFields({ value, onChange, hint }: { value: ExtraDraft; onChange(v: ExtraDraft): void; hint: string }) {
  return (
    <div>
      <Typography variant="subtitle2">{t('Ek maliyetler')}</Typography>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0, mb: 1 }}>
        {hint}
      </Typography>
      <Box role="group" aria-label={t('Ek maliyetler')} sx={{ ...touchInput, display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' } }}>
        {EXTRA_KEYS.map((k) => (
          <MoneyField key={k} label={extraLabel(k)} value={value[k]} onChange={(v) => onChange({ ...value, [k]: v })} fullWidth />
        ))}
      </Box>
    </div>
  );
}

/** Sıfır olmayan kalemler, gösterim sırasıyla. */
export const extraRows = (e: Partial<ExtraCosts> | null | undefined) => EXTRA_KEYS.map((k) => ({ key: k, label: extraLabel(k), amount: e?.[k] ?? 0 })).filter((r) => r.amount > 0);

type Costed = { lines: { productId: string; productName: string; wastePercent?: number }[]; extras: Partial<ExtraCosts> | null | undefined };

/** Fire ve ek kalemlerde önceki sürüme göre fark: "Un firesi %0 → %20". */
export function costChanges(before: Costed, after: Costed): string[] {
  const wastes = (c: Costed, id: string) => c.lines.filter((l) => l.productId === id && l.wastePercent).map((l) => `%${fmtQty(l.wastePercent!)}`).join(' + ') || '%0';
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
