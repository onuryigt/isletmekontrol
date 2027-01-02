/**
 * Royalty oranları (rapor3): şube başına yüzde. Değiştirme satış yönetimi
 * izni ister; her değişiklik işlem geçmişine yazılır. Oran tarihlidir
 * (s-rapor): "Geçerlilik başlangıcı" verilirse yeni oran o günden itibaren
 * uygulanır, önceki günler eski oranla kalır; boşsa bütün dönemlere.
 */
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate, fmtPct } from '../../../lib/format';
import { type RoyaltyRate, useRoyaltyRates, useSetRoyaltyRate } from '../../../lib/reportShortcuts';
import { t as translate } from '../../../i18n';

const parse = (text: string): number | null | 'invalid' => {
  const t = text.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 50 || Math.round(n * 100) !== n * 100) return 'invalid';
  return n;
};

const pct = (n: number) => fmtPct(n, 2);

/** Şubenin oran geçmişi tek satırda: "%5 (bütün dönemler) → %6, 01.03.2027'den". */
export function historyText(r: Pick<RoyaltyRate, 'history'>): string | null {
  const h = r.history ?? [];
  if (h.length < 2 && !h.some((x) => x.validFrom)) return null;
  return h.map((x) => (x.validFrom ? translate('{oran}, {tarih} tarihinden itibaren', { oran: pct(x.percent), tarih: fmtDate(x.validFrom) }) : translate('{pct} (bütün dönemler)', { pct: pct(x.percent) }))).join(' → ');
}

export function RoyaltyRatesDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const rates = useRoyaltyRates(open);
  const save = useSetRoyaltyRate();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [validFrom, setValidFrom] = useState('');
  useEffect(() => {
    if (rates.data) setDraft(Object.fromEntries(rates.data.map((r) => [r.branchId, r.percent === null ? '' : String(r.percent).replace('.', ',')])));
  }, [rates.data]);
  const changed = (rates.data ?? []).filter((r) => r.canManage && parse(draft[r.branchId] ?? '') !== 'invalid' && parse(draft[r.branchId] ?? '') !== r.percent);
  const invalid = (rates.data ?? []).some((r) => parse(draft[r.branchId] ?? '') === 'invalid');
  const submit = async () => {
    for (const r of changed) await save.mutateAsync({ branchId: r.branchId, percent: parse(draft[r.branchId] ?? '') as number | null, ...(validFrom ? { validFrom } : {}) });
    onClose();
  };
  return (
    <Dialog open={open} onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="royalty-title">
      <DialogTitle id="royalty-title">{translate('Royalty oranları')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('Şubenin net cirosundan genel merkeze düşen pay. Boş bırakılan şube rapor toplamına katılmaz. Değişiklikler işlem geçmişine yazılır.')}
        </Typography>
        <TextField
          size="small"
          type="date"
          label={translate('Geçerlilik başlangıcı')}
          value={validFrom}
          onChange={(e) => setValidFrom(e.target.value)}
          disabled={save.isPending}
          helperText={validFrom ? translate('Yeni oran bu günden itibaren uygulanır; önceki günler eski oranla hesaplanır.') : translate('Boş bırakılırsa oran bütün dönemlere uygulanır.')}
          slotProps={{ inputLabel: { shrink: true } }}
          sx={{ mb: 2 }}
        />
        {rates.isLoading && <Loading rows={3} />}
        <ErrorAlert error={rates.error} onRetry={() => void rates.refetch()} />
        {rates.data && rates.data.length === 0 && <EmptyState title={translate('Şube yok')} text={translate('Görebildiğiniz etkin şube bulunmuyor.')} />}
        <Stack spacing={1.5}>
          {(rates.data ?? []).map((r) => {
            const bad = parse(draft[r.branchId] ?? '') === 'invalid';
            const past = historyText(r);
            return (
              <TextField
                key={r.branchId}
                size="small"
                label={`${r.branchName} · ${r.businessName}`}
                value={draft[r.branchId] ?? ''}
                disabled={!r.canManage || save.isPending}
                onChange={(e) => setDraft((d) => ({ ...d, [r.branchId]: e.target.value }))}
                error={bad}
                helperText={bad ? translate('0 ile 50 arasında, en çok iki ondalık') : !r.canManage ? translate('Bu şubenin oranını değiştirme yetkiniz yok') : past ? translate('Geçmiş: {past}', { past }) : undefined}
                slotProps={{ input: { startAdornment: <InputAdornment position="start">%</InputAdornment> }, htmlInput: { inputMode: 'decimal' } }}
              />
            );
          })}
        </Stack>
        <ErrorAlert error={save.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={!changed.length || invalid || save.isPending} onClick={() => void submit()}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
