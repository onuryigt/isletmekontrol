/**
 * Sabit giderin günü gelince açılan taslak alış faturası
 * (docs/sozlesme/sabit-gider-faturasi.md): açma ayarı, kalemin faturası ve elle açma.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Link, Stack, Switch, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { FINANCE_INVALIDATE, type Occurrence, type RecurringCost, type RecurringCostDetail } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { INVOICE_STATUS_BADGE, invoicePath, LEDGER_INVALIDATE } from '../../../lib/ledger';
import { useAccountMutation } from '../../../lib/queries';
import { t, tx } from '../../../i18n';

const INVALIDATE = [...FINANCE_INVALIDATE, ...LEDGER_INVALIDATE];
const STATUS_TEXT = { DRAFT: tx('Taslak'), PENDING: tx('Onay bekliyor'), APPROVED: tx('Onaylandı'), REJECTED: tx('Reddedildi'), CANCELLED: tx('İptal edildi') } as const;

/** Ödeme durumunun kişinin dilindeki adı. */
export const occurrenceStatus = (o: Occurrence) => (o.status === 'PENDING' ? t('Bekliyor') : o.status === 'SKIPPED' ? t('Atlandı') : openInvoiceOf(o) ? t('Faturalandı') : t('Ödendi'));

/** Bekleyen kalemin açık faturası: varken "ödendi" ya da "atla" denmez, gider iki kez yazılırdı. */
export const openInvoiceOf = (o: Occurrence) => o.invoice ?? null;

function SettingsDialog({ cost, onClose }: { cost: RecurringCost; onClose(): void }) {
  const [on, setOn] = useState(!!cost.autoInvoice);
  const [vat, setVat] = useState(cost.invoiceVatRate == null ? '' : String(cost.invoiceVatRate));
  const save = useAccountMutation((api, body: object) => api.patch(`/finance/recurring-costs/${cost.id}`, body), INVALIDATE);
  const text = vat.trim();
  const rate = text === '' ? null : /^\d{1,3}$/.test(text) && Number(text) <= 100 ? Number(text) : undefined;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="sabit-fatura-baslik">
      <DialogTitle id="sabit-fatura-baslik">{t('Kendiliğinden taslak fatura')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <FormControlLabel control={<Switch checked={on} onChange={(e) => setOn(e.target.checked)} />} label={t('Günü gelince taslak alış faturası aç')} />
          <TextField
            size="small"
            label={t('Tutarın içindeki KDV oranı (%)')}
            value={vat}
            onChange={(e) => setVat(e.target.value)}
            error={rate === undefined}
            helperText={rate === undefined ? t('Oran 0 ile 100 arasında tam sayı olmalı.') : t('Boş bırakırsanız faturaya KDV yazılmaz.')}
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }}
          />
          {on && !cost.autoInvoice && <Typography variant="body2" color="text.secondary">{t('Geçmişte bekleyen ödemelere kendiliğinden fatura açılmaz; onları ödeme planından tek tek açabilirsiniz.')}</Typography>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={rate === undefined || save.isPending} onClick={() => save.mutate({ autoInvoice: on, invoiceVatRate: rate }, { onSuccess: onClose })}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Ayar kartı. Eski sunucu `autoInvoice` alanını vermez; o zaman hiç görünmez. */
export function RecurringInvoiceCard({ cost: c, supplier }: { cost: RecurringCost; supplier: RecurringCostDetail['supplier'] }) {
  const [editing, setEditing] = useState(false);
  if (c.autoInvoice === undefined) return null;
  const ready = !!supplier && !supplier.archived;
  return (
    <SectionCard title={t('Kendiliğinden taslak fatura')} padding={2}>
      <Stack spacing={1.5} alignItems="flex-start">
        <StatusBadge status={c.autoInvoice ? 'ontrack' : 'locked'} label={c.autoInvoice ? t('Açık|ayar') : t('Kapalı|ayar')} />
        <Typography variant="body2" color="text.secondary">
          {c.autoInvoice
            ? [
                t('{tarih} gününden başlayarak her ödeme için taslak alış faturası açılır. Gider, faturayı onaylayınca yazılır.', { tarih: fmtDate(c.autoInvoiceFrom ?? c.startDate) }),
                c.invoiceVatRate == null ? t('Faturaya KDV yazılmaz.') : t('Tutarın içinde %{oran} KDV var.', { oran: c.invoiceVatRate }),
              ].join(' ')
            : t('Açarsanız ödeme günü gelince taslak alış faturası kendiliğinden hazır olur; siz yalnız kontrol edip onaylarsınız.')}
        </Typography>
        {c.autoInvoiceProblem === 'NO_SUPPLIER' && <Alert severity="warning">{t('Tedarikçi kartı kaldırılmış ya da arşivlenmiş, bu yüzden fatura açılamıyor. Sabit maliyeti düzenleyip bir tedarikçi kartı seçin.')}</Alert>}
        {c.canManage && !c.archivedAt && !ready && !c.autoInvoice && <Alert severity="info">{t('Önce sabit maliyeti düzenleyip bir tedarikçi kartı seçin.')}</Alert>}
        {c.canManage && !c.archivedAt && (ready || c.autoInvoice) && (
          <Button variant="outlined" onClick={() => setEditing(true)}>
            {c.autoInvoice ? t('Ayarı değiştir') : t('Etkinleştir')}
          </Button>
        )}
      </Stack>
      {editing && <SettingsDialog cost={c} onClose={() => setEditing(false)} />}
    </SectionCard>
  );
}

/** Kalemin faturası: numara, durum ve değişken tutarda uyarı. */
export function OccurrenceInvoice({ occurrence: o, canOpen }: { occurrence: Occurrence; canOpen: boolean }) {
  const inv = openInvoiceOf(o);
  if (!inv) return null;
  return (
    <Stack spacing={0.5} alignItems="flex-start">
      <span>
        {canOpen ? (
          <Link component={RouterLink} to={invoicePath(inv.id)} underline="hover" aria-label={t('{no} faturasına git', { no: inv.documentNo })}>
            {inv.documentNo}
          </Link>
        ) : (
          inv.documentNo
        )}{' '}
        · {fmtMoney(inv.grandTotal)}
      </span>
      <StatusBadge status={INVOICE_STATUS_BADGE[inv.status]} label={t(STATUS_TEXT[inv.status])} />
      {o.amountType === 'VARIABLE' && inv.status !== 'APPROVED' && (
        <Typography variant="caption" color="text.secondary">
          {t('Tutar her dönem değişir: onaylamadan önce faturadaki tutarı kontrol edin.')}
        </Typography>
      )}
    </Stack>
  );
}

/** Bekleyen kalemin faturasını elle açar; açık faturası varsa sunucu ikincisini açmaz. */
export const useOpenInvoice = () => useAccountMutation((api, id: string) => api.post<Occurrence>(`/finance/recurring-costs/occurrences/${id}/invoice`), INVALIDATE);
