/**
 * Cari sayfası, "Ödeme sözleri" sekmesi: tarih, tutar, söz veren kişi ve not.
 * Durum (bekliyor / tutuldu / kısmen / tutulmadı) sözün alındığı gün ile söz
 * günü arasındaki onaylı ödeme ya da tahsilatlardan hesaplanır.
 */
import { Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { fmtDate, fmtMoney } from '../../../lib/format';
import type { PartyDetail } from '../../../lib/ledger';
import { parseKurus, PROMISE_BADGE, type PaymentPromise, type Side, usePartyPromises, useRelMutation } from '../../../lib/partyRelations';
import { useSafePost } from '../../../lib/safePost';
import { DayField } from './common';
import { CancelDialog } from './PartyPlansTab';
import { t } from '../../../i18n';

const NUM = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const;

function PromiseDialog({ p, today, onClose }: { p: PartyDetail; today: string; onClose(): void }) {
  const [side, setSide] = useState<Side>(p.isSupplier && !p.isCustomer ? 'PAYABLE' : 'RECEIVABLE');
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  const [by, setBy] = useState(p.contactName ?? '');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const safe = useSafePost();
  const save = useRelMutation((api, body: object) => safe.post<PaymentPromise>(api, `/finance/parties/${p.id}/payment-promises`, body));
  const submit = () => {
    const kurus = parseKurus(amount);
    if (!date) return setError(t('Söz gününü girin.'));
    if (date < today) return setError(t('Söz günü bugünden önce olamaz.'));
    if (!kurus || kurus <= 0) return setError(t('Tutarı girin.'));
    setError(null);
    save.mutate({ side, promiseDate: date, amount: kurus, promisedBy: by.trim() || null, note: note.trim() || null }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="promise-title">
      <DialogTitle id="promise-title">{t('Ödeme sözü ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {p.isSupplier && p.isCustomer && (
            <TextField select size="small" label={t('Kim ödeyecek')} value={side} onChange={(e) => setSide(e.target.value as Side)}>
              <MenuItem value="RECEIVABLE">{t('Cari bize ödeyecek (tahsilat)')}</MenuItem>
              <MenuItem value="PAYABLE">{t('Biz cariye ödeyeceğiz (ödeme)')}</MenuItem>
            </TextField>
          )}
          <DayField label={t('Söz günü')} value={date} onChange={setDate} min={today} required fullWidth />
          <TextField size="small" label={t('Tutar (TL)')} value={amount} onChange={(e) => setAmount(e.target.value)} required slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
          <TextField size="small" label={t('Söz veren kişi')} value={by} onChange={(e) => setBy(e.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          {error && <Alert severity="warning">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Söz tablosu: cari sayfasında ve mutabakat sayfasındaki "vadesi geçen sözler" listesinde ortak. */
export function PromiseTable({ items, showParty, canManage, onCancel }: { items: PaymentPromise[]; showParty?: boolean; canManage?: boolean; onCancel?(p: PaymentPromise): void }) {
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label={t('Ödeme sözleri')}>
        <TableHead>
          <TableRow>
            <TableCell>{t('Söz günü')}</TableCell>
            {showParty && <TableCell>{t('Cari')}</TableCell>}
            <TableCell align="right">{t('Tutar')}</TableCell>
            <TableCell align="right">{t('Gelen')}</TableCell>
            <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t('Söz veren')}</TableCell>
            <TableCell>{t('Durum')}</TableCell>
            {canManage && <TableCell />}
          </TableRow>
        </TableHead>
        <TableBody>
          {items.map((s) => (
            <TableRow key={s.id} sx={s.state === 'CANCELLED' ? { opacity: 0.6 } : undefined}>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                {fmtDate(s.promiseDate)}
                <Typography variant="caption" color="text.secondary" component="div">
                  {s.side === 'PAYABLE' ? t('Bizim ödememiz') : t('Tahsilat')} · {t('alındı {tarih}', { tarih: fmtDate(s.givenOn) })}
                </Typography>
              </TableCell>
              {showParty && <TableCell>{s.partyName ?? '–'}</TableCell>}
              <TableCell align="right" sx={NUM}>
                {fmtMoney(s.amount)}
              </TableCell>
              <TableCell align="right" sx={NUM}>
                {fmtMoney(s.collected)}
              </TableCell>
              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                {s.promisedBy ?? '–'}
                {s.note && (
                  <Typography variant="caption" color="text.secondary" component="div">
                    {s.note}
                  </Typography>
                )}
              </TableCell>
              <TableCell>
                <StatusBadge status={PROMISE_BADGE[s.state]} label={s.stateLabel} />
                {s.cancelReason && (
                  <Typography variant="caption" color="text.secondary" component="div">
                    {s.cancelReason}
                  </Typography>
                )}
              </TableCell>
              {canManage && (
                <TableCell align="right">
                  {s.state === 'PENDING' && onCancel && (
                    <Button size="small" color="error" onClick={() => onCancel(s)} aria-label={t('{tarih} tarihli sözü iptal et', { tarih: fmtDate(s.promiseDate) })}>
                      {t('İptal|eylem')}
                    </Button>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export function PartyPromisesTab({ p }: { p: PartyDetail }) {
  const list = usePartyPromises(p.id);
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState<PaymentPromise | null>(null);
  const canManage = !!list.data?.canManage && !p.archived;
  const overdue = (list.data?.items ?? []).filter((s) => s.overdue);
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {t('Verilen ödeme sözlerini kaydedin; tutulup tutulmadığı onaylı ödeme ve tahsilatlardan kendiliğinden izlenir.')}
        </Typography>
        {canManage && (
          <Button variant="contained" onClick={() => setAdding(true)}>
            {t('Söz ekle')}
          </Button>
        )}
      </Stack>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
      {overdue.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('{n} sözün günü geçti ve tamamı gelmedi: eksik {tutar}.', { n: overdue.length, tutar: fmtMoney(overdue.reduce((a, s) => a + s.missing, 0)) })}
        </Alert>
      )}
      {list.data && list.data.items.length === 0 && <EmptyState title={t('Ödeme sözü yok')} text={t('Bu cari için kaydedilmiş ödeme sözü yok.')} />}
      {list.data && list.data.items.length > 0 && <PromiseTable items={list.data.items} canManage={canManage} onCancel={setCancelling} />}
      {adding && list.data && <PromiseDialog p={p} today={list.data.today} onClose={() => setAdding(false)} />}
      {cancelling && (
        <CancelDialog title={t('Sözü iptal et')} text={t('Söz silinmez; gerekçesiyle birlikte iptal edildi olarak kalır.')} path={`/finance/payment-promises/${cancelling.id}/cancel`} onClose={() => setCancelling(null)} />
      )}
    </Box>
  );
}
