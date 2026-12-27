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
import { useLanguage } from '../terminalLanguage';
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
      setError(payErrorText(err));
    }
  }, [api]);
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
      if (payment?.status === 'SUCCESS') setMsg({ ok: true, text: 'Ödeme cihazda onaylandı.' });
      else if (payment?.status === 'FAILED') setMsg({ ok: false, text: payment.failureMessage ?? 'Ödeme gerçekleşmedi.' });
      else setMsg({ ok: false, text: 'Ödeme sonucu henüz doğrulanmadı.' });
      await load();
    } catch (err) {
      // İptal sunucuya ulaşmış olabilir: yeniden denetme, güncel listeyi göster.
      const unknown = kind === 'cancel' && (isRetryable(err) || (err instanceof ApiError && err.status === 408));
      setMsg({ ok: false, text: unknown ? t('İptal sonucu belli değil. Listeye bakın.', 'The cancellation result is unknown. Check the list.') : payErrorText(err) });
      if (unknown) await load();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Drawer anchor="right" open={open} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 460 }, bgcolor: ds.bg }, 'aria-labelledby': 'pos-pending-title' } as object }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        <Typography id="pos-pending-title" component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }}>
          Bekleyen ödemeler
        </Typography>
        <Button onClick={() => void load()} sx={{ minHeight: 48 }}>Yenile</Button>
        <IconButton onClick={onClose} aria-label="Kapat" sx={{ width: 48, height: 48 }}>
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
            Terminalde bekleyen ödeme veya iade yok.
          </Typography>
        ) : rows.length ? (
          <Stack component="ul" spacing={1} aria-label="Bekleyen ödemeler" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {rows.map((r) => {
              const pid = r.paymentId ?? r.id;
              const at = r.requestedAt ?? r.createdAt;
              return (
                <Box component="li" key={pid} sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5 }}>
                  <Stack direction="row" alignItems="baseline" spacing={1}>
                    <Typography fontWeight={700} sx={{ flex: 1 }}>
                      {r.ticketNumber ? `#${r.ticketNumber}` : 'Adisyon'}
                      {r.tableName ? ` · ${r.tableName}` : ''} · {r.name ?? r.methodName ?? 'Kart'}
                    </Typography>
                    <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(r.amount + (r.tip ?? 0))}</Typography>
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {at ? timeOf(at) : ''}
                    {r.takenByName ? ` · ${r.takenByName}` : ''}
                  </Typography>
                  {r.status === 'PENDING_DEVICE_VOID' && (
                    <Alert severity="warning" sx={{ mt: 1 }}>Cihaz iptali doğrulanmadı. Cihaz kayıtlarını kontrol edin.</Alert>
                  )}
                  <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                    {r.status !== 'PENDING_DEVICE_VOID' && (
                      <>
                        <Button variant="contained" onClick={() => void act(r, 'check')} disabled={!!busy} sx={{ minHeight: 48 }}>
                          Kontrol et
                        </Button>
                        <Button color="error" variant="outlined" onClick={() => void act(r, 'cancel')} disabled={!!busy} sx={{ minHeight: 48 }}>
                          İptal et
                        </Button>
                      </>
                    )}
                    {onOpenTicket && (
                      <Button onClick={() => onOpenTicket(r.ticketId)} disabled={!!busy} sx={{ minHeight: 48 }}>
                        Adisyonu aç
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
            <Typography component="h3" fontWeight={700}>Bekleyen iadeler</Typography>
            {refunds.map(r => (
              <Box key={r.id} sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5 }}>
                <Typography fontWeight={700}>#{r.ticketNumber}{r.tableName ? ` · ${r.tableName}` : ''} · {fmtMoney(r.amount)}</Typography>
                <Typography variant="body2" color="text.secondary">{timeOf(r.createdAt)} · {r.byName}</Typography>
                <Alert severity="warning" sx={{ my: 1 }}>Cihaz sonucunu doğrulayın. İadeyi yeniden göndermeyin.</Alert>
                {r.payments.map(p => (
                  <Typography key={p.paymentId} variant="body2">
                    {p.name} · {fmtMoney(p.amount)} · {p.deviceState === 'APPROVED' ? 'Cihaz onayladı' : p.failureCode || (p.deviceState === 'SENT' ? 'Yanıt bekleniyor' : 'İşlem bekliyor')}
                  </Typography>
                ))}
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere', mt: 1 }}>İade kimliği {r.id}</Typography>
                {onOpenTicket && <Button onClick={() => onOpenTicket(r.ticketId)} sx={{ minHeight: 48 }}>Adisyonu aç</Button>}
              </Box>
            ))}
          </Stack>
        )}
      </Box>
    </Drawer>
  );
}
