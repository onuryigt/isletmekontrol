/**
 * Şubenin terminalde bekleyen ödemeleri (GET /pos/payments/pending): kart
 * cihazında "Kapat" ile bırakılan ödemeler burada asılı kalmaz; her biri
 * yoklanır, iptal edilir ya da adisyonu açılır.
 */
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Button, Drawer, IconButton, Skeleton, Stack, Typography } from '@mui/material';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useDs } from '../../../design/ds';
import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney, timeOf } from '../../../lib/format';
import type { PosApi } from '../posApi';
import { listOf, ticketOf } from './directCommand';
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
  canCheck?: boolean;
  checkAfter?: string | null;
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

// Bozuk bir yanıt, cihazda bekleyen işlem bulunmadığını kanıtlamaz.
function pendingList(result: unknown) {
  if (!result || typeof result !== 'object') return null;
  if (!Array.isArray(result)) {
    const data = result as Record<string, unknown>;
    const fields = ['payments', 'rows', 'items', 'refunds'].filter(key => key in data);
    if (!fields.length || !fields.every(key => Array.isArray(data[key]))) return null;
  }
  const rows = listOf<PendingRow>(result, 'payments', 'items', 'rows');
  const refunds = Array.isArray(result) ? [] : listOf<PendingRefund>(result, 'refunds');
  const id = (value: unknown) => typeof value === 'string' && !!value.trim();
  const amount = (value: number) => Number.isSafeInteger(value) && value >= 0;
  if (!rows.every(r => id(r?.ticketId) && id(r.paymentId ?? r.id) && amount(r.amount) &&
    amount(r.tip ?? 0) && amount(r.amount + (r.tip ?? 0)) &&
    (r.status === undefined || r.status === 'PENDING' || r.status === 'PENDING_DEVICE_VOID'))) return null;
  if (!refunds.every(r => id(r?.id) && id(r.ticketId) && amount(r.amount) && Array.isArray(r.payments) &&
    r.payments.every(p => id(p?.paymentId) && amount(p.amount)))) return null;
  return { rows, refunds };
}

export function usePendingPayments(api: PosApi, enabled: boolean) {
  const [rows, setRows] = useState<PendingRow[] | null>(null);
  const [refunds, setRefunds] = useState<PendingRefund[]>([]);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    setRows(null);
    setRefunds([]);
    setError(null);
    try {
      const result = await api.pendingPayments();
      if (request !== latest.current) return;
      const list = pendingList(result);
      if (!list) {
        setError('Bekleyen işlemler doğrulanamadı. Listeyi yenileyin.');
        return;
      }
      setRows(list.rows);
      setRefunds(list.refunds);
    } catch (err) {
      if (request === latest.current) setError(payErrorText(err));
    }
  }, [api]);
  useLayoutEffect(() => {
    if (enabled) void load();
    return () => { latest.current++; };
  }, [enabled, load]);
  return { rows, refunds, error, load };
}

export function PendingPayments({ api, open, onClose, onOpenTicket, canOperate = true }: { canOperate?: boolean; api: PosApi; open: boolean; onClose(): void; onOpenTicket?(ticketId: string): void }) {
  const ds = useDs();
  const { rows, refunds, error, load } = usePendingPayments(api, open);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Kapanan pencerenin banka yanıtı yeni adisyona aitmiş gibi gösterilmez.
  const active = useRef<{ api: PosApi; load: typeof load } | null>(null);
  const inFlight = useRef(false);
  useLayoutEffect(() => {
    active.current = open ? { api, load } : null;
    setMsg(null);
    return () => { active.current = null; };
  }, [open, api, load]);

  // Bekleme süresinde yalnızca liste okunur. Cihaz sorgusunu kasiyer başlatır.
  useEffect(() => {
    if (!open || busy || !canOperate || !rows) return;
    const now = Date.now();
    const times = rows.filter(r => r.canCheck === false && r.status !== 'PENDING_DEVICE_VOID')
      .map(r => Date.parse(r.checkAfter ?? '') - now).filter(ms => ms > 0 && ms <= 60_000);
    if (!times.length) return;
    const timer = window.setTimeout(() => void load(), Math.min(...times) + 50);
    return () => window.clearTimeout(timer);
  }, [open, busy, canOperate, rows, load]);

  const act = async (r: PendingRow, kind: 'check' | 'cancel') => {
    const session = active.current;
    if (!canOperate || (kind === 'check' && r.canCheck === false) || !session || inFlight.current || r.status === 'PENDING_DEVICE_VOID') return;
    const pid = r.paymentId ?? r.id;
    inFlight.current = true;
    setBusy(pid);
    setMsg(null);
    try {
      const result = kind === 'check' ? await api.checkPayment(r.ticketId, pid) : await api.cancelPayment(r.ticketId, pid);
      if (active.current !== session) return;
      const ticket = ticketOf(result);
      const reported = 'payment' in result ? result.payment as { id?: string; status?: string; failureMessage?: string } | null : undefined;
      const candidate = reported === undefined ? ticket?.payments?.find(p => p.id === pid) : reported;
      const payment = ticket?.id === r.ticketId && candidate?.id === pid ? candidate : undefined;
      if (payment?.status === 'SUCCESS') setMsg({ ok: true, text: 'Ödeme cihazda onaylandı.' });
      else if (payment?.status === 'FAILED') setMsg({ ok: false, text: payment.failureMessage ?? 'Ödeme gerçekleşmedi.' });
      else setMsg({ ok: false, text: 'Ödeme sonucu henüz doğrulanmadı.' });
    } catch (err) {
      if (active.current === session) setMsg({ ok: false, text: payErrorText(err) });
    } finally {
      // Yanıt kaybolsa da cihaz işlemi uygulamış olabilir. Sadece listeyi yeniden oku.
      if (active.current?.api === api) await active.current.load();
      inFlight.current = false;
      setBusy(null);
    }
  };

  return (
    <Drawer anchor="right" open={open} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 460 }, bgcolor: ds.bg }, 'aria-labelledby': 'pos-pending-title' } as object }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        <Typography id="pos-pending-title" component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }}>
          Bekleyen ödemeler
        </Typography>
        <Button disabled={!!busy} onClick={() => { setMsg(null); void load(); }} sx={{ minHeight: 44 }}>Yenile</Button>
        <IconButton onClick={onClose} aria-label="Kapat">
          <CloseIcon />
        </IconButton>
      </Stack>
      <Box sx={{ p: 1.5, overflow: 'auto' }}>
        {msg && (
          <Alert severity={msg.ok ? 'success' : 'error'} sx={{ mb: 1 }}>
            {msg.text}
          </Alert>
        )}
        {error ? (
          <Alert severity="warning">{error}</Alert>
        ) : !rows ? (
          <Stack spacing={1}>
            {[0, 1].map((i) => (
              <Skeleton key={i} variant="rounded" height={96} />
            ))}
          </Stack>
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
                    {canOperate && r.status !== 'PENDING_DEVICE_VOID' && (
                      <>
                        <Button variant="contained" onClick={() => void act(r, 'check')} disabled={!!busy || r.canCheck === false} sx={{ minHeight: 44 }}>
                          Kontrol et
                        </Button>
                        <Button color="error" variant="outlined" onClick={() => void act(r, 'cancel')} disabled={!!busy} sx={{ minHeight: 44 }}>
                          İptal et
                        </Button>
                      </>
                    )}
                    {onOpenTicket && (
                      <Button onClick={() => onOpenTicket(r.ticketId)} disabled={!!busy} sx={{ minHeight: 44 }}>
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
                {onOpenTicket && <Button onClick={() => onOpenTicket(r.ticketId)} disabled={!!busy} sx={{ minHeight: 44 }}>Adisyonu aç</Button>}
              </Box>
            ))}
          </Stack>
        )}
      </Box>
    </Drawer>
  );
}
