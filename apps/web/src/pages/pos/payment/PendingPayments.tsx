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
import type { PosApi } from '../posApi';
import { listOf } from './directCommand';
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
}

export function usePendingPayments(api: PosApi, enabled: boolean) {
  const [rows, setRows] = useState<PendingRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setRows(listOf<PendingRow>(await api.pendingPayments(), 'payments', 'items', 'rows'));
      setError(null);
    } catch (err) {
      setError(payErrorText(err));
    }
  }, [api]);
  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);
  return { rows, error, load };
}

export function PendingPayments({ api, open, onClose, onOpenTicket }: { api: PosApi; open: boolean; onClose(): void; onOpenTicket?(ticketId: string): void }) {
  const ds = useDs();
  const { rows, error, load } = usePendingPayments(api, open);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const act = async (r: PendingRow, kind: 'check' | 'cancel') => {
    const pid = r.paymentId ?? r.id;
    setBusy(pid);
    setMsg(null);
    try {
      if (kind === 'check') await api.checkPayment(r.ticketId, pid);
      else await api.cancelPayment(r.ticketId, pid);
      setMsg({ ok: true, text: kind === 'check' ? 'Durum yoklandı.' : 'Ödeme iptal edildi.' });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: payErrorText(err) });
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
        ) : !rows.length ? (
          <Typography color="text.secondary" sx={{ textAlign: 'center', py: 6 }}>
            Terminalde bekleyen ödeme yok.
          </Typography>
        ) : (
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
                  <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                    <Button variant="contained" onClick={() => void act(r, 'check')} disabled={!!busy} sx={{ minHeight: 44 }}>
                      Kontrol et
                    </Button>
                    <Button color="error" variant="outlined" onClick={() => void act(r, 'cancel')} disabled={!!busy} sx={{ minHeight: 44 }}>
                      İptal et
                    </Button>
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
        )}
      </Box>
    </Drawer>
  );
}
