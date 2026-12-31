/**
 * Şubenin terminalde bekleyen ödemeleri (GET /pos/payments/pending): kart
 * cihazında "Kapat" ile bırakılan ödemeler burada asılı kalmaz; her biri
 * yoklanır, iptal edilir ya da adisyonu açılır.
 */
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Button, Drawer, IconButton, Skeleton, Stack, Typography } from '@mui/material';
import { useCallback, useEffect, useState } from 'react';

import { useDs } from '../../../design/ds';
import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney, timeOf } from '../../../lib/format';
import { ApiError } from '../../../api/client';
import { isRetryable, type PosApi } from '../posApi';
import { useLanguage, useSteadyText } from '../terminalLanguage';
import { ticketOf } from './directCommand';
import { payErrorText } from './paymentModel';

export interface PendingRow {
  id: string;
  paymentId?: string;
  ticketId: string;
  ticketNumber?: number;
  tableName?: string | null;
  name?: string;
  methodName?: string;
  amount: number;
  tip?: number;
  requestedAt?: string | null;
  createdAt?: string;
  takenByName?: string | null;
  status?: 'PENDING' | 'PENDING_DEVICE_VOID';
}

interface PendingRefund {
  id: string;
  ticketId: string;
  ticketNumber: number;
  tableName?: string | null;
  amount: number;
  createdAt: string;
  byName: string;
  payments: { paymentId: string; name: string; amount: number; deviceState?: 'READY' | 'SENT' | 'APPROVED'; failureCode?: string }[];
}

export function usePendingPayments(api: PosApi, enabled: boolean) {
  const tr = useSteadyText();
  const [rows, setRows] = useState<PendingRow[] | null>(null);
  const [refunds, setRefunds] = useState<PendingRefund[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Yanıtta ödeme ya da iade listesi yok: gelenler gösterilir, "bekleyen yok" denmez. */
  const [partial, setPartial] = useState(false);
  const load = useCallback(async () => {
    try {
      const result = await api.pendingPayments();
      const { payments, refunds: back } = (result ?? {}) as { payments?: unknown; refunds?: unknown };
      setRows(Array.isArray(payments) ? payments as PendingRow[] : []);
      setRefunds(Array.isArray(back) ? back as PendingRefund[] : []);
      setPartial(!Array.isArray(payments) || !Array.isArray(back));
      setError(null);
    } catch (err) {
      setError(payErrorText(err, tr));
    }
  }, [api, tr]);
  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);
  return { rows, refunds, partial, error, load };
}

export function PendingPayments({ api, open, onClose, onOpenTicket }: { api: PosApi; open: boolean; onClose(): void; onOpenTicket?(ticketId: string): void }) {
  const ds = useDs();
  const { t } = useLanguage();
  const { rows, refunds, partial, error, load } = usePendingPayments(api, open);
  const unread = t('Bekleyen işlemlerin tamamı okunamadı. Yenileyin.', 'Not all pending transactions could be read. Refresh the list.');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const act = async (r: PendingRow, kind: 'check' | 'cancel') => {
    const pid = r.paymentId ?? r.id;
    setBusy(pid);
    setMsg(null);
    try {
      const result = kind === 'check' ? await api.checkPayment(r.ticketId, pid) : await api.cancelPayment(r.ticketId, pid);
      const payment = ticketOf(result)?.payments?.find(p => p.id === pid);
      if (payment?.status === 'SUCCESS') setMsg({ ok: true, text: t('Ödeme cihazda onaylandı.', 'The payment was approved on the device.') });
      else if (payment?.status === 'FAILED') setMsg({ ok: false, text: payment.failureMessage ?? t('Ödeme gerçekleşmedi.', 'The payment did not go through.') });
      else setMsg({ ok: false, text: t('Ödeme sonucu henüz doğrulanmadı.', 'The payment result is not confirmed yet.') });
      await load();
    } catch (err) {
      // İptal sunucuya ulaşmış olabilir: yeniden denetme, güncel listeyi göster.
      const unknown = kind === 'cancel' && (isRetryable(err) || (err instanceof ApiError && err.status === 408));
      setMsg({ ok: false, text: unknown ? t('İptal sonucu belli değil. Listeye bakın.', 'The cancellation result is unknown. Check the list.') : payErrorText(err, t) });
      if (unknown) await load();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Drawer anchor="right" open={open} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 460 }, bgcolor: ds.bg }, 'aria-labelledby': 'pos-pending-title' } as object }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        <Typography id="pos-pending-title" component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }}>
          {t('Bekleyen ödemeler', 'Pending payments')}
        </Typography>
        <Button onClick={() => void load()} sx={{ minHeight: 48 }}>{t('Yenile', 'Refresh')}</Button>
        <IconButton onClick={onClose} aria-label={t('Kapat', 'Close')} sx={{ width: 48, height: 48 }}>
          <CloseIcon />
        </IconButton>
      </Stack>
      <Box sx={{ p: 1.5, overflow: 'auto' }}>
        {msg && (
          <Alert severity={msg.ok ? 'success' : 'error'} sx={{ mb: 1 }}>
            {msg.text}
          </Alert>
        )}
        {partial && !error && !!(rows?.length || refunds.length) && (
          <Alert severity="warning" role="status" sx={{ mb: 1 }}>{unread}</Alert>
        )}
        {error ? (
          <Alert severity="warning">{error}</Alert>
        ) : !rows ? (
          <Stack spacing={1}>
            {[0, 1].map((i) => (
              <Skeleton key={i} variant="rounded" height={96} />
            ))}
          </Stack>
        ) : partial && !rows.length && !refunds.length ? (
          <Alert severity="warning">{unread}</Alert>
        ) : !rows.length && !refunds.length ? (
          <Typography color="text.secondary" sx={{ textAlign: 'center', py: 6 }}>
            {t('Terminalde bekleyen ödeme veya iade yok.', 'No pending payments or refunds.')}
          </Typography>
        ) : rows.length ? (
          <Stack component="ul" spacing={1} aria-label={t('Bekleyen ödemeler', 'Pending payments')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {rows.map((r) => {
              const pid = r.paymentId ?? r.id;
              const at = r.requestedAt ?? r.createdAt;
              return (
                <Box component="li" key={pid} sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5 }}>
                  <Stack direction="row" alignItems="baseline" spacing={1}>
                    <Typography fontWeight={700} sx={{ flex: 1 }}>
                      {r.ticketNumber ? `#${r.ticketNumber}` : t('Adisyon', 'Ticket')}
                      {r.tableName ? ` · ${r.tableName}` : ''} · {r.name ?? r.methodName ?? t('Kart', 'Card')}
                    </Typography>
                    <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(r.amount + (r.tip ?? 0))}</Typography>
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {at ? timeOf(at) : ''}
                    {r.takenByName ? ` · ${r.takenByName}` : ''}
                  </Typography>
                  {r.status === 'PENDING_DEVICE_VOID' && (
                    <Alert severity="warning" sx={{ mt: 1 }}>{t('Cihaz iptali doğrulanmadı. Cihaz kayıtlarını kontrol edin.', 'The void is not confirmed on the device. Check the device records.')}</Alert>
                  )}
                  <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                    {r.status !== 'PENDING_DEVICE_VOID' && (
                      <>
                        <Button variant="contained" onClick={() => void act(r, 'check')} disabled={!!busy} sx={{ minHeight: 48 }}>
                          {t('Kontrol et', 'Check status')}
                        </Button>
                        <Button color="error" variant="outlined" onClick={() => void act(r, 'cancel')} disabled={!!busy} sx={{ minHeight: 48 }}>
                          {t('İptal et', 'Cancel payment')}
                        </Button>
                      </>
                    )}
                    {onOpenTicket && (
                      <Button onClick={() => onOpenTicket(r.ticketId)} disabled={!!busy} sx={{ minHeight: 48 }}>
                        {t('Adisyonu aç', 'Open ticket')}
                      </Button>
                    )}
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        ) : null}
        {!error && refunds.length > 0 && (
          <Stack spacing={1} sx={{ mt: rows?.length ? 2 : 0 }}>
            <Typography component="h3" fontWeight={700}>{t('Bekleyen iadeler', 'Pending refunds')}</Typography>
            {refunds.map(r => (
              <Box key={r.id} sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5 }}>
                <Typography fontWeight={700}>#{r.ticketNumber}{r.tableName ? ` · ${r.tableName}` : ''} · {fmtMoney(r.amount)}</Typography>
                <Typography variant="body2" color="text.secondary">{timeOf(r.createdAt)} · {r.byName}</Typography>
                <Alert severity="warning" sx={{ my: 1 }}>{t('Cihaz sonucunu doğrulayın. İadeyi yeniden göndermeyin.', 'Confirm the result on the device. Do not send the refund again.')}</Alert>
                {r.payments.map(p => (
                  <Typography key={p.paymentId} variant="body2">
                    {p.name} · {fmtMoney(p.amount)} · {p.deviceState === 'APPROVED' ? t('Cihaz onayladı', 'Approved by the device') : p.failureCode || (p.deviceState === 'SENT' ? t('Yanıt bekleniyor', 'Awaiting response') : t('İşlem bekliyor', 'Waiting'))}
                  </Typography>
                ))}
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere', mt: 1 }}>{t('İade kimliği', 'Refund ID')} {r.id}</Typography>
                {onOpenTicket && <Button onClick={() => onOpenTicket(r.ticketId)} sx={{ minHeight: 48 }}>{t('Adisyonu aç', 'Open ticket')}</Button>}
              </Box>
            ))}
          </Stack>
        )}
      </Box>
    </Drawer>
  );
}
