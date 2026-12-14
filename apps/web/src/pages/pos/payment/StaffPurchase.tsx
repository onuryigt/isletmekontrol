/**
 * Personel puanıyla ödeme: puanla alınabilen kalemler (ürün `staffAllowed`),
 * iki yol: personel PIN'i (yerinde) ya da QR (personel kendi telefonunda
 * `/m/puanim` ile onaylar; ekran 2 sn'de bir durumu yoklar).
 */
import { Alert, Box, Button, ButtonBase, Chip, CircularProgress, Dialog, DialogContent, DialogTitle, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { useDs } from '../../../design/ds';
import { FONT_DISPLAY } from '../../../design/tokens';
import type { TerminalHome, Ticket } from '../../../lib/pos';
import type { PosApi } from '../posApi';
import { qtyText } from '../ticketModel';
import { useFocusRing } from '../ui';
import { listOf, ticketOf } from './directCommand';
import { payErrorText } from './paymentModel';

interface Eligible {
  lineId: string;
  name: string;
  /** Ödenmemiş adet. */
  quantity: number;
  /** Bu adet için gereken toplam puan. */
  points: number;
  eligible: boolean;
  blockedReason: string | null;
}

/** GET /pos/staff-points/eligible satırı: `unpaidQuantity`, `points` (toplam), `eligible`, `blockedReason`. */
function eligibleOf(r: Record<string, unknown>): Eligible {
  const quantity = typeof r.unpaidQuantity === 'number' ? r.unpaidQuantity : Number(r.quantity ?? 0);
  const each = typeof r.pointsEach === 'number' ? r.pointsEach : null;
  const points = typeof r.points === 'number' ? r.points : each !== null ? Math.ceil(each * quantity) : 0;
  return { lineId: String(r.lineId), name: String(r.name ?? ''), quantity, points, eligible: r.eligible !== false && quantity > 0, blockedReason: typeof r.blockedReason === 'string' ? r.blockedReason : null };
}

const BLOCKED: Record<string, string> = { NOT_ALLOWED: 'puanla alınmaz', EXTRAS: 'ek ücretli seçenekli', PAID: 'ödendi' };

interface Purchase {
  id: string;
  token?: string;
  url?: string;
  expiresAt?: string;
  points?: number;
  amount?: number;
  svg?: string;
  status?: string;
}

const POLL_MS = 2000;

export function StaffPurchase({
  api,
  ticket,
  staff,
  onPayPin,
  onTicket,
  onClose,
}: {
  api: PosApi;
  ticket: Ticket;
  staff: TerminalHome['staff'];
  onPayPin(v: { staffMembershipId: string; staffPin: string; lines: { lineId: string; quantity: number }[] }): Promise<void>;
  /** QR yolu tamamlandı: güncel adisyon. */
  onTicket(t: Ticket): void;
  onClose(): void;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const titleId = useId();
  const [rows, setRows] = useState<Eligible[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [tab, setTab] = useState<'pin' | 'qr'>('pin');
  const [who, setWho] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const finished = useRef(false);

  useEffect(() => {
    api.staffEligible(ticket.id).then(
      (r) => {
        const list = listOf<Record<string, unknown>>(r, 'lines', 'items').map(eligibleOf);
        setRows(list);
        setPicked(new Set(list.filter((x) => x.eligible).map((x) => x.lineId)));
      },
      (err) => {
        setRows([]);
        setError(payErrorText(err));
      },
    );
  }, [api, ticket.id]);

  const lines = useMemo(() => (rows ?? []).filter((r) => picked.has(r.lineId)).map((r) => ({ lineId: r.lineId, quantity: r.quantity })), [rows, picked]);
  const points = (rows ?? []).filter((r) => picked.has(r.lineId)).reduce((a, r) => a + r.points, 0);

  // QR: personel onaylayınca tamamlanır.
  useEffect(() => {
    if (!purchase) return;
    const t = setInterval(() => {
      api.staffPurchaseStatus(purchase.id).then(
        async (r) => {
          if (finished.current) return;
          const p = r as Purchase & { ticket?: Ticket };
          const st = (p.status ?? '').toUpperCase();
          const direct = ticketOf(r);
          if (direct && st !== 'PENDING') {
            finished.current = true;
            return onTicket(direct);
          }
          if (st === 'APPROVED' || st === 'CONFIRMED') {
            finished.current = true;
            try {
              const done = ticketOf(await api.completeStaffPurchase(purchase.id));
              if (done) onTicket(done);
              else onTicket(await api.getTicket(ticket.id));
            } catch (err) {
              finished.current = false;
              setError(payErrorText(err));
            }
          } else if (st === 'COMPLETED' || st === 'PAID') {
            finished.current = true;
            onTicket(await api.getTicket(ticket.id));
          } else if (st === 'EXPIRED' || st === 'CANCELLED' || st === 'REJECTED') {
            setPurchase(null);
            setError(st === 'EXPIRED' ? 'QR süresi doldu; yeniden oluşturun.' : 'Personel onaylamadı.');
          }
        },
        () => undefined,
      );
    }, POLL_MS);
    return () => clearInterval(t);
  }, [api, purchase, ticket.id, onTicket]);

  const payPin = async () => {
    if (!who || pin.length < 4 || !lines.length) return;
    setBusy(true);
    setError(null);
    try {
      await onPayPin({ staffMembershipId: who, staffPin: pin, lines });
    } catch (err) {
      setPin('');
      setError(payErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  const makeQr = async () => {
    if (!lines.length) return;
    setBusy(true);
    setError(null);
    try {
      setPurchase((await api.staffPurchase(ticket.id, lines)) as Purchase);
    } catch (err) {
      setError(payErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  const cancelQr = async () => {
    const p = purchase;
    setPurchase(null);
    if (p) await api.cancelStaffPurchase(p.id).catch(() => undefined);
  };

  return (
    <Dialog open onClose={busy ? undefined : () => void cancelQr().then(onClose)} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        Personel puanıyla öde
      </DialogTitle>
      <DialogContent>
        {!rows ? (
          <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
            <CircularProgress aria-label="Yükleniyor" />
          </Box>
        ) : !rows.some((r) => r.eligible) ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            Bu adisyonda personel puanıyla alınabilen ürün yok.
          </Typography>
        ) : (
          <>
            <Box component="ul" aria-label="Puanla alınabilen kalemler" sx={{ listStyle: 'none', m: 0, p: 0, mb: 1.5 }}>
              {rows.map((r) => {
                const on = picked.has(r.lineId);
                return (
                  <Box component="li" key={r.lineId}>
                    <ButtonBase
                      role="checkbox"
                      aria-checked={on}
                      disabled={!!purchase || !r.eligible}
                      onClick={() => setPicked((s) => { const n = new Set(s); if (n.has(r.lineId)) n.delete(r.lineId); else n.add(r.lineId); return n; })}
                      sx={{ width: '100%', minHeight: 48, px: 1.5, justifyContent: 'space-between', borderBottom: `1px solid ${ds.line}`, bgcolor: on ? ds.accentSoft : 'transparent', ...ring }}
                    >
                      <span>
                        {qtyText(r.quantity)} × {r.name}
                        {!r.eligible && r.blockedReason ? ` (${BLOCKED[r.blockedReason] ?? r.blockedReason})` : ''}
                      </span>
                      {r.eligible && <Chip size="small" label={`${r.points.toLocaleString('tr-TR')} puan`} />}
                    </ButtonBase>
                  </Box>
                );
              })}
            </Box>
            <Typography sx={{ fontWeight: 700, mb: 1 }}>Gereken: {points.toLocaleString('tr-TR')} puan</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Günlük içecek hakkı varsa personel tanındığında düşülür.</Typography>
            <ToggleButtonGroup exclusive value={tab} onChange={(_, v) => v && setTab(v)} size="small" sx={{ mb: 1.5 }} aria-label="Doğrulama yolu">
              <ToggleButton value="pin" sx={{ minHeight: 44, px: 2 }} disabled={!!purchase}>
                PIN ile
              </ToggleButton>
              <ToggleButton value="qr" sx={{ minHeight: 44, px: 2 }}>
                QR ile
              </ToggleButton>
            </ToggleButtonGroup>
            {tab === 'pin' ? (
              <Stack spacing={1.5}>
                <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.75 }} role="radiogroup" aria-label="Personel">
                  {staff.map((s) => (
                    <Chip key={s.membershipId} role="radio" aria-checked={who === s.membershipId} label={s.name} onClick={() => setWho(s.membershipId)} color={who === s.membershipId ? 'primary' : 'default'} variant={who === s.membershipId ? 'filled' : 'outlined'} sx={{ minHeight: 44 }} />
                  ))}
                </Stack>
                <TextField
                  label="Personel PIN'i"
                  type="password"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void payPin();
                  }}
                  slotProps={{ htmlInput: { inputMode: 'numeric', autoComplete: 'off' } }}
                />
                <Button variant="contained" onClick={() => void payPin()} disabled={busy || !who || pin.length < 4 || !lines.length} sx={{ minHeight: 52, fontWeight: 700 }}>
                  {busy ? 'Gönderiliyor…' : 'Puanla öde'}
                </Button>
              </Stack>
            ) : purchase ? (
              <Stack alignItems="center" spacing={1}>
                {purchase.svg ? (
                  <Box component="img" alt="Personel onay QR kodu" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(purchase.svg)}`} sx={{ width: 240, height: 240, bgcolor: 'common.white', p: 1, borderRadius: '12px' }} />
                ) : (
                  // Web paketinde QR üreticisi yok; sunucu `svg` verirse QR, yoksa bağlantı.
                  <Typography aria-label="Onay bağlantısı" sx={{ fontFamily: 'monospace', fontSize: 15, wordBreak: 'break-all', textAlign: 'center' }}>
                    {purchase.url ? `${typeof window !== 'undefined' ? window.location.origin : ''}${purchase.url}` : purchase.token}
                  </Typography>
                )}
                <Typography role="status" aria-live="polite" color="text.secondary">
                  Personel telefonunda "Puanım" ekranından onaylasın. Bekleniyor…
                </Typography>
                <Button color="error" onClick={() => void cancelQr()} sx={{ minHeight: 48 }}>
                  QR'ı iptal et
                </Button>
              </Stack>
            ) : (
              <Button variant="contained" onClick={() => void makeQr()} disabled={busy || !lines.length} sx={{ minHeight: 52, fontWeight: 700 }} fullWidth>
                QR oluştur
              </Button>
            )}
          </>
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 1.5 }}>
            {error}
          </Alert>
        )}
        <Button onClick={() => void cancelQr().then(onClose)} disabled={busy} sx={{ mt: 2, minHeight: 48 }}>
          Kapat
        </Button>
      </DialogContent>
    </Dialog>
  );
}
