/**
 * k4-sadakat 6: uygulama ödemesinde kısmi iade penceresi. Tutar ya da adisyon
 * kalemi seçilir, neden yazılır; kalan iade edilebilir tutar ve önceki iadeler
 * görünür. Kapalı adisyonda yalnız kalem seçimi (adisyonun kendi iadesi),
 * gel-al siparişinde kısmi iade yok; sunucunun gerekçesi pencerede yazılır.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, List, ListItem, ListItemText, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { ApiError } from '../../../api/client';
import { kurusOf } from '../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { resultUnknown, wasRepeat, withRequestId } from '../../../lib/requestIds';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { unitLabel, useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { t, tx } from '../../../i18n';
import { useApproval } from '../../pos/payment/useApproval';

export interface RefundInfo {
  id: string;
  amount: number;
  refundedAmount: number;
  /** Hesaptan iade edilebilecek kalan. */
  remaining: number;
  /** Hesabın kalanı bütünüyle iade edilirse geri verilecek bahşiş (eski sunucuda yok). */
  tip?: number;
  status: string;
  ticket: { number: number; status: string } | null;
  modes: { amount: string | null; lines: string | null };
  lines: { id: string; name: string; quantity: number; total: number; refundable: number; /** Puanla ödenen pay (eski sunucuda yok). */ points?: number }[];
  refunds: { id: string; amount: number; reason: string; byName: string; ticketAction: string; createdAt: string; lines: { name: string; quantity: number }[] | null; /** Eski sunucuda yok. */ status?: RefundStatus; error?: string | null }[];
  acceptsRequestId?: boolean;
}

export type RefundStatus = 'DONE' | 'PENDING' | 'FAILED';
const STATUS: Record<RefundStatus, string> = { DONE: tx('Tamamlandı'), PENDING: tx('İade sürüyor'), FAILED: tx('Para geri dönmedi') };

/** Seçilen kalemlerin tutarı (sunucuyla aynı: kalem toplamının adet payı). */
export function linesAmount(lines: RefundInfo['lines'], picks: Record<string, number>) {
  return lines.reduce((a, l) => a + (picks[l.id] ? Math.round((l.total * picks[l.id]) / l.quantity) : 0), 0);
}

export function PartialRefundDialog({ businessId, paymentId, onClose, invalidate }: { businessId: string; paymentId: string; onClose: () => void; invalidate: string[] }) {
  const currency = useLoyaltyCurrency();
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const info = useQuery({
    queryKey: ['mobile-payment-refunds', accountId, paymentId],
    queryFn: () => api.get<RefundInfo>(`/mobile-admin/payments/${paymentId}/refunds?${new URLSearchParams({ businessId })}`),
  });
  const [mode, setMode] = useState<'amount' | 'lines'>('amount');
  const [text, setText] = useState('');
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  // Onay penceresi iadeyi beklerken açılır; vazgeçilirse null döner.
  const approval = useApproval(null);
  const save = useAccountMutation(
    (a, body: { amount?: number; lines?: { lineId: string; quantity: number }[]; reason: string }) => withRequestId(info.data?.acceptsRequestId, ['refund', paymentId, body], (id) => approval.run((ok) => a.post<{ refund?: { status?: RefundStatus } }>(`/mobile-admin/payments/${paymentId}/refunds`, { businessId, ...body, ...id, ...(ok ? { approval: ok } : {}) }))),
    [...invalidate, 'mobile-payment-refunds'],
  );
  // Adisyonda iade edilen ama ödeme kuruluşunun geri göndermediği tutar.
  const retry = useAccountMutation((a, refundId: string) => a.post<{ refund?: { status?: RefundStatus } }>(`/mobile-admin/payments/${paymentId}/refunds/${refundId}/retry`, { businessId }), [...invalidate, 'mobile-payment-refunds']);
  // Hata da kayıt bırakabilir (para dönmedi, sonuç bekleniyor): liste her durumda yenilenir.
  const reload = () => { for (const key of [...invalidate, 'mobile-payment-refunds']) void qc.invalidateQueries({ queryKey: [key] }); };
  const d = info.data;
  const waiting = !!d?.refunds.some((r) => r.status === 'PENDING');
  const owed = !!d?.refunds.some((r) => r.status === 'FAILED');
  // Sunucu tutarla iadeyi kapatmışsa (kapalı adisyon) kalem seçimine geç.
  const active = d && mode === 'amount' && d.modes.amount && !d.modes.lines ? 'lines' : mode;
  const amount = !d ? 0 : active === 'amount' ? kurusOf(text) ?? 0 : linesAmount(d.lines, picks);
  const block = d ? (active === 'amount' ? d.modes.amount : d.modes.lines) : null;
  const mixed = save.error instanceof ApiError && save.error.code === 'MOBILE_REFUND_MIXED';
  const over = !!d && amount > d.remaining;
  const valid = !!d && !block && !waiting && amount > 0 && !over && reason.trim().length >= 2;
  const submit = () => {
    if (!valid) return;
    const body = active === 'amount'
      ? { amount, reason: reason.trim() }
      : { lines: Object.entries(picks).filter(([, q]) => q > 0).map(([lineId, quantity]) => ({ lineId, quantity })), reason: reason.trim() };
    save.mutate(body, { onSuccess: (done) => { if (!done) return; setText(''); setPicks({}); setReason(''); }, onError: reload });
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="mobile-refund-title">
      <DialogTitle id="mobile-refund-title">{t('Kısmi iade')}</DialogTitle>
      <DialogContent>
        {info.isPending ? <Loading /> : !d ? <ErrorAlert error={info.error} /> : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography role="status">
              {t('Ödenen')}: {fmtMoney(d.amount, currency)} · {t('İade edilen')}: {fmtMoney(d.refundedAmount, currency)} · <strong>{t('Kalan iade edilebilir')}: {fmtMoney(d.remaining, currency)}</strong>
            </Typography>
            {!!d.tip && <Typography variant="body2" color="text.secondary">{t('Hesabın kalanı bütünüyle iade edilirse {tutar} bahşiş de üyeye döner.', { tutar: fmtMoney(d.tip, currency) })}</Typography>}
            {d.ticket && <Typography variant="body2" color="text.secondary">{t('Adisyon')} #{d.ticket.number} · {d.ticket.status === 'OPEN' ? t('Açık: uygulama ödemesi silinip kalan tutar yeniden işlenir.') : t('Kapalı: iade adisyonun kendi iadesiyle yapılır.')}</Typography>}
            {waiting && <Alert severity="info">{t('İade sürüyor. Ödeme kuruluşu yanıt verince tamamlanır; yeni iade o zaman yapılır.')}</Alert>}
            {owed && <Alert severity="warning">{t('Adisyonda iade edilen para üyeye dönmedi. Aşağıdaki listeden yeniden deneyin.')}</Alert>}
            <RadioGroup row value={active} onChange={(e) => setMode(e.target.value as 'amount' | 'lines')} aria-label={t('İade biçimi')}>
              <FormControlLabel value="amount" control={<Radio />} label={t('Tutar')} disabled={!!d.modes.amount} />
              <FormControlLabel value="lines" control={<Radio />} label={t('Kalem|belge')} disabled={!!d.modes.lines} />
            </RadioGroup>
            {block && <Alert severity="info">{block}</Alert>}
            {!block && active === 'amount' && (
              <TextField label={unitLabel(t('İade tutarı (TL)'), currency)} value={text} onChange={(e) => setText(e.target.value)} autoFocus slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                error={over} helperText={over ? t('Kalan iade edilebilir tutarı aşıyor.') : ' '} />
            )}
            {!block && active === 'lines' && (
              d.lines.some((l) => l.refundable > 0) ? (
                <Stack spacing={1} role="group" aria-label={t('İade edilecek kalemler')}>
                  {d.lines.filter((l) => l.refundable > 0).map((l) => (
                    <Stack key={l.id} direction="row" spacing={1} alignItems="center">
                      <Typography component="div" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                        {l.name} · {fmtMoney(l.total, currency)}
                        {!!l.points && <Typography variant="body2" color="text.secondary">{t('{tutar} puan dahil', { tutar: fmtMoney(l.points, currency) })}</Typography>}
                      </Typography>
                      <TextField size="small" type="number" sx={{ width: 96 }} label={t('Adet')} disabled={!!l.points} value={picks[l.id] ?? ''}
                        slotProps={{ htmlInput: { min: 0, max: l.refundable, step: 1, 'aria-label': `${l.name} ${t('iade adedi')}` } }}
                        onChange={(e) => setPicks((p) => ({ ...p, [l.id]: Math.max(0, Math.min(l.refundable, Number(e.target.value) || 0)) }))} />
                      <Typography variant="caption" color="text.secondary">/ {l.refundable}</Typography>
                    </Stack>
                  ))}
                  {d.lines.some((l) => l.refundable > 0 && !!l.points) && <Alert severity="info">{t('Puanla ödenen ürünün iadesini kasadan, adisyondan yapın. Puan üyeye puan olarak döner, para olarak verilmez.')}</Alert>}
                  <Typography role="status" color={over ? 'error' : undefined}>{t('Seçilen tutar')}: {fmtMoney(amount, currency)}{over ? ` · ${t('Kalan iade edilebilir tutarı aşıyor.')}` : ''}</Typography>
                </Stack>
              ) : <Alert severity="info">{t('İade edilebilir kalem kalmadı.')}</Alert>
            )}
            {!block && <TextField label={t('İade nedeni')} value={reason} onChange={(e) => setReason(e.target.value)} required slotProps={{ htmlInput: { maxLength: 200 } }} />}
            {mixed ? <Alert severity="error">{t('Bu adisyonda puan ya da başka bir ödeme daha var. İadeyi kasadan, adisyondan yapın.')}</Alert> : <ErrorAlert error={save.error} />}
            {d.acceptsRequestId && !!save.error && resultUnknown(save.error) && <Alert severity="info">{t('İade yapılmış olabilir. Aynı bilgilerle yeniden deneyin; ikinci kez iade edilmez.')}</Alert>}
            {save.isSuccess && save.data && (wasRepeat(save.data) ? <Alert severity="info">{t('Bu istek daha önce alınmıştı, ikinci kez yapılmadı.')}</Alert> : save.data.refund?.status === 'PENDING' ? null : <Alert severity="success">{t('Kısmi iade yapıldı.')}</Alert>)}
            <ErrorAlert error={retry.error} />
            {!!d.refunds.length && (
              <div>
                <Typography variant="subtitle2">{t('Önceki iadeler')}</Typography>
                <List dense aria-label={t('Önceki iadeler')}>
                  {d.refunds.map((r) => (
                    <ListItem key={r.id} disableGutters sx={{ gap: 1, flexWrap: 'wrap' }}>
                      <ListItemText primary={`${fmtMoney(r.amount, currency)} · ${r.reason}`} secondary={`${fmtDateTime(r.createdAt)} · ${r.byName}${r.lines?.length ? ' · ' + r.lines.map((l) => `${l.quantity} × ${l.name}`).join(', ') : ''}${r.status && r.status !== 'DONE' ? ' · ' + t(STATUS[r.status]) : ''}${r.status === 'FAILED' && r.error ? ': ' + r.error : ''}`} />
                      {r.status === 'FAILED' && <Button size="small" variant="outlined" disabled={retry.isPending || save.isPending} onClick={() => retry.mutate(r.id, { onError: reload })} aria-label={t('{tutar} iadesini yeniden dene', { tutar: fmtMoney(r.amount, currency) })}>{t('Yeniden dene')}</Button>}
                    </ListItem>
                  ))}
                </List>
              </div>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Kapat')}</Button>
        <Button variant="contained" disabled={!valid || save.isPending || retry.isPending} onClick={submit}>{t('İade et')}</Button>
      </DialogActions>
      {approval.layer}
    </Dialog>
  );
}
