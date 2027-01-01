/**
 * Zayi sınırı: son 30 tam günde zayi cironun en çok yüzde kaçı olsun, aşan
 * şube ve en çok atılan ürünleri (docs/sozlesme/zayi-siniri.md). Maliyeti ve
 * ciroyu birlikte görmeyene sunucu şube göndermez, bölüm görünmez.
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtMoney, fmtNumber, fmtPct } from '../../../lib/format';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { stockQs } from '../../../lib/stock';

const touch = { minHeight: 44 };
/** Açılmadan gösterilen aşan şube. */
const FIRST = 3;

export interface WasteLimitItem {
  branchId: string;
  branchName: string;
  currency: string;
  limitPct: number | null;
  /** Cirosu olan gün; 14'ten azsa `ratio` null. */
  days: number;
  cost: number;
  unpriced: number;
  /** Cirosu olmayan güne yazılmış, sayılmayan kayıt. */
  noRevenue?: number;
  revenue: number;
  ratio: number | null;
  allowed: number | null;
  over: boolean;
  products: { productId: string; name: string; cost: number }[];
  canEdit: boolean;
}
export interface WasteLimitList { from: string; to: string; items: WasteLimitItem[] }

const parsePct = (v: string): number | null => {
  const s = v.trim().replace(',', '.');
  const n = Number(s);
  return /^\d{1,2}(\.\d)?$/.test(s) && n >= 0.1 && n <= 50 ? n : null;
};

function LimitsDialog({ items, onClose }: { items: WasteLimitItem[]; onClose(): void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(items.map((i) => [i.branchId, i.limitPct === null ? '' : fmtNumber(i.limitPct, 1)])));
  const [bad, setBad] = useState<string | null>(null);
  const save = useAccountMutation((api, list: { branchId: string; limitPct: number | null }[]) => api.put('/stock/wastes/limits', { items: list }), ['stock-waste-limits']);
  const submit = () => {
    const list: { branchId: string; limitPct: number | null }[] = [];
    for (const i of items) {
      const text = values[i.branchId].trim();
      const limitPct = text ? parsePct(text) : null;
      if (text && limitPct === null) return setBad(i.branchId);
      if (limitPct !== i.limitPct) list.push({ branchId: i.branchId, limitPct });
    }
    if (!list.length) return onClose();
    save.mutate(list, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Zayi sınırı')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary">{t('Zayi maliyeti cironun en çok yüzde kaçı olsun? Boş bırakılan şube izlenmez.')}</Typography>
        <Stack spacing={2} sx={{ mt: 2 }}>
          {items.map((i) => (
            <TextField
              key={i.branchId}
              fullWidth
              label={i.branchName}
              value={values[i.branchId]}
              onChange={(e) => { setValues((v) => ({ ...v, [i.branchId]: e.target.value })); setBad(null); }}
              disabled={save.isPending}
              error={bad === i.branchId}
              helperText={bad === i.branchId ? t('0,1 ile 50 arasında bir sayı yazın.') : i.ratio === null ? t('Oran için en az 14 günlük ciro gerekir.') : `${t('Son 30 günde {oran}.', { oran: fmtPct(i.ratio, 2) })} ${uncounted([i])}`.trim()}
              slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 4 }, input: { endAdornment: <InputAdornment position="end">%</InputAdornment> } }}
            />
          ))}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending} sx={touch}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending} sx={touch}>{t('Kaydet')}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Orana girmeyen kayıtlar: sınır aşılmasa da söylenir, yoksa oran olduğundan küçük görünür. */
function uncounted(items: WasteLimitItem[]): string {
  const unpriced = items.reduce((a, i) => a + i.unpriced, 0);
  const noRevenue = items.reduce((a, i) => a + (i.noRevenue ?? 0), 0);
  return [unpriced > 0 && t('Alış fiyatı bilinmeyen {n} kayıt sayılmadı.', { n: unpriced }), noRevenue > 0 && t('Cirosu olmayan günlere yazılan {n} kayıt sayılmadı.', { n: noRevenue })].filter(Boolean).join(' ');
}

function OverLine({ i }: { i: WasteLimitItem }) {
  const money = (k: number) => fmtMoney(k, i.currency);
  return (
    <Box component="li" sx={{ py: 0.5, overflowWrap: 'anywhere' }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        <bdi>{i.branchName}</bdi>{': '}{t('cironun {oran} kadarı, sınır {sinir}', { oran: fmtPct(i.ratio!, 2), sinir: fmtPct(i.limitPct!) })}
      </Typography>
      <Typography variant="body2">
        {t('{zayi} zayi, sınırın {fazla} üstünde.', { zayi: money(i.cost), fazla: money(i.cost - i.allowed!) })}{' '}
        {i.products.length > 0 && t('En çok: {urunler}.', { urunler: i.products.map((p) => `${p.name} ${money(p.cost)}`).join(', ') })}{' '}
        {uncounted([i])}
      </Typography>
    </Box>
  );
}

export function WasteLimits({ branchId }: { branchId?: string }) {
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  const q = useAccountQuery<WasteLimitList>('stock-waste-limits', `/stock/wastes/limits${stockQs({ branchId })}`, true, [branchId]);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const items = q.data?.items ?? [];
  const editable = items.filter((i) => i.canEdit);
  const limited = items.filter((i) => i.limitPct !== null);
  if (!limited.length && !editable.length) return null;
  const over = limited.filter((i) => i.over).sort((a, b) => b.cost - b.allowed! - (a.cost - a.allowed!));
  const waiting = limited.filter((i) => i.ratio === null).length;
  const edit = editable.length > 0 && <Button color="inherit" onClick={() => setEditing(true)} sx={{ ...touch, ml: -1 }}>{limited.length ? t('Zayi sınırını değiştir') : t('Zayi sınırı yaz')}</Button>;
  return (
    <Box component="section" aria-label={t('Zayi sınırı')} sx={{ mb: 2 }}>
      {over.length > 0 ? (
        <Alert severity="warning">
          {over.length === 1 ? t('Son 30 günde 1 şube zayi sınırını aştı.') : t('Son 30 günde {n} şube zayi sınırını aştı.', { n: over.length })}
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 0.5 }}>{(all ? over : over.slice(0, FIRST)).map((i) => <OverLine key={i.branchId} i={i} />)}</Box>
          {over.length > FIRST && <Button color="inherit" onClick={() => setAll(!all)} aria-expanded={all} sx={{ ...touch, ml: -1, mr: 1 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: over.length })}</Button>}
          {edit}
        </Alert>
      ) : (
        <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" sx={{ columnGap: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {!limited.length
              ? t('Zayinin cironun en çok yüzde kaçı olacağını yazın, aşan şubeyi burada görün.')
              : waiting === limited.length
                ? t('Zayi sınırı için en az 14 günlük ciro bekleniyor.')
                : limited.length === 1
                  ? t('Zayi sınırın içinde: son 30 günde cironun {oran} kadarı, sınır {sinir}.', { oran: fmtPct(limited[0].ratio!, 2), sinir: fmtPct(limited[0].limitPct!) })
                  : t('Sınırı olan {n} şubede zayi sınırın içinde.', { n: limited.length - waiting })}{' '}
            {uncounted(limited.filter((i) => i.ratio !== null))}
          </Typography>
          {edit}
        </Stack>
      )}
      {editing && <LimitsDialog items={editable} onClose={() => setEditing(false)} />}
    </Box>
  );
}
