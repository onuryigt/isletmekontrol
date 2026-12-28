/** Sevkte parti seçimi ve son kullanması yakın parti onayı. */
import { Alert, Box, Button, Chip, Stack, TextField, Typography } from '@mui/material';

import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { useAccountListQuery } from '../../../lib/queries';
import { fmtQty, parseQty, stockQs } from '../../../lib/stock';
import { fmtDay } from '../../../lib/stock-lots';
import { t } from '../../../i18n';

interface LotOptions {
  product: { unit: string; minShipDays: number | null };
  items: { lotId: string; lotNo: string; expiryDate: string | null; daysLeft: number | null; remaining: number; shortLife: boolean; blocked: 'RECALLED' | 'QUARANTINED' | null }[];
}

export interface LotWarning {
  lotId: string;
  lotNo: string;
  productName: string;
  expiryDate: string | null;
  daysLeft: number | null;
  minDays: number | null;
}

/** Parti kimliği → yazılan miktar (sevk satırının birimiyle). */
export type LotPicks = Record<string, string>;

/** Seçilen partiler; geçersiz ya da satırı aşan seçimde null. */
export function pickedLots(picks: LotPicks | undefined, lineQuantity: number): { lotId: string; quantity: number }[] | null {
  const out = [];
  let sum = 0;
  for (const [lotId, text] of Object.entries(picks ?? {})) {
    if (!text.trim()) continue;
    const quantity = parseQty(text);
    if (quantity === null) return null;
    if (quantity > 0) out.push({ lotId, quantity });
    sum += quantity;
  }
  return sum > lineQuantity + 1e-9 ? null : out;
}

export function LotPick({ warehouseId, productId, productName, unit, value, onChange }: { warehouseId: string; productId: string; productName: string; unit: string; value: LotPicks; onChange(v: LotPicks): void }) {
  const q = useAccountListQuery<LotOptions>('stock-lot-options', `/stock/transfers/lot-options${stockQs({ warehouseId, productId })}`);
  if (q.error) return <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Loading rows={1} label={t('Partiler yükleniyor')} />;
  if (!q.data.items.length) return <Alert severity="info">{t('Bu depoda ürünün partisi yok.')}</Alert>;
  return (
    <Stack spacing={1} role="group" aria-label={t('{urun} partileri', { urun: productName })} sx={{ borderInlineStart: 2, borderColor: 'divider', paddingInlineStart: 1.5 }}>
      <Typography variant="caption" color="text.secondary">
        {t('Boş bırakılan miktar, son kullanması en yakın partiden gider.')}
      </Typography>
      {q.data.items.map((l) => (
        <Stack key={l.lotId} direction="row" spacing={1} alignItems="center">
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              {l.lotNo}
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block">
              {[l.expiryDate ? fmtDay(l.expiryDate) : t('Tarih yok'), t('kalan {miktar}', { miktar: `${fmtQty(l.remaining)} ${q.data!.product.unit}` })].join(' · ')}
            </Typography>
            {l.blocked ? (
              <Chip size="small" color="error" variant="outlined" label={l.blocked === 'RECALLED' ? t('Geri çağrıldı') : t('Karantinada')} />
            ) : (
              l.shortLife && <Chip size="small" color="warning" variant="outlined" label={(l.daysLeft ?? 0) < 0 ? t('{n} gün geçti', { n: Math.abs(l.daysLeft!) }) : t('{n} gün kaldı', { n: l.daysLeft ?? 0 })} />
            )}
          </Box>
          <TextField
            size="small"
            sx={{ width: 120 }}
            label={unit}
            value={value[l.lotId] ?? ''}
            disabled={!!l.blocked}
            onChange={(e) => onChange({ ...value, [l.lotId]: e.target.value })}
            slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': t('{parti} partisinden sevk miktarı', { parti: l.lotNo }) } }}
          />
        </Stack>
      ))}
    </Stack>
  );
}

/** Kısa ömür uyarısı bekleyen hata ise partileri, değilse null. */
export function shortLifeOf(e: unknown): LotWarning[] | null {
  return e instanceof ApiError && e.code === 'LOT_SHORT_LIFE' ? ((e.details as { lotWarnings?: LotWarning[] } | undefined)?.lotWarnings ?? []) : null;
}

export function ShortLifeAlert({ warnings, disabled, onConfirm }: { warnings: LotWarning[]; disabled: boolean; onConfirm(): void }) {
  return (
    <Alert severity="warning">
      {t('Bu partilerin son kullanma tarihi yakın. Henüz bir şey gönderilmedi.')}
      <Box component="ul" sx={{ m: 0, my: 0.5, paddingInlineStart: 2.5 }}>
        {warnings.map((w) => (
          <li key={w.lotId}>
            {`${w.productName} · ${w.lotNo} · ${fmtDay(w.expiryDate)}`}
            {w.daysLeft !== null && ` · ${w.daysLeft < 0 ? t('{n} gün geçti', { n: Math.abs(w.daysLeft) }) : t('{n} gün kaldı', { n: w.daysLeft })}`}
            {w.minDays !== null && ` ${t('(en az {n} gün isteniyor)', { n: w.minDays })}`}
          </li>
        ))}
      </Box>
      <Button color="inherit" variant="outlined" size="small" disabled={disabled} onClick={onConfirm}>
        {t('Kontrol ettim, gönder')}
      </Button>
    </Alert>
  );
}
