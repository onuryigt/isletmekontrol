/**
 * Personel puanıyla ödeme: puanla alınabilen kalemler (ürün `staffAllowed`),
 * iki yol: personel PIN'i (yerinde) ya da QR (personel kendi telefonunda
 * `/m/puanim` ile onaylar; ekran 2 sn'de bir durumu yoklar).
 */
import { RegisterTextField } from '../RegisterTextField';
import { Alert, Box, Button, ButtonBase, Chip, CircularProgress, Dialog, DialogContent, DialogTitle, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../../api/client';
import { useDs } from '../../../design/ds';
import { FONT_DISPLAY } from '../../../design/tokens';
import type { TerminalHome, Ticket } from '../../../lib/pos';
import type { PosApi } from '../posApi';
import { qtyText } from '../ticketModel';
import { type Say, useSteadyText } from '../terminalLanguage';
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

const blockedText = (reason: string, tr: Say) => (reason === 'NOT_ALLOWED' ? tr('puanla alınmaz', 'not available for points') : reason === 'EXTRAS' ? tr('ek ücretli seçenekli', 'has paid extras') : reason === 'PAID' ? tr('ödendi', 'paid') : reason);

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
  hasPaymentNote = false,
  api,
  ticket,
  staff,
  onPayPin,
  onPending,
  onTicket,
  onClose,
}: {
  hasPaymentNote?: boolean;
  api: PosApi;
  ticket: Ticket;
  staff: TerminalHome['staff'];
  onPayPin(v: { staffMembershipId: string; staffPin: string; lines: { lineId: string; quantity: number }[] }): Promise<void>;
  /** QR yolu tamamlandı: güncel adisyon. */
  onPending?(value: boolean): void;
  onTicket(t: Ticket): void;
  onClose(): void;
}) {
  const tr = useSteadyText();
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
  const onTicketRef = useRef(onTicket);
  useEffect(() => () => onPending?.(false), [onPending]);
  onTicketRef.current = onTicket;

  useEffect(() => {
    api.staffEligible(ticket.id).then(
      (r) => {
        const list = listOf<Record<string, unknown>>(r, 'lines', 'items').map(eligibleOf);
        setRows(list);
        setPicked(new Set(list.filter((x) => x.eligible).map((x) => x.lineId)));
      },
      (err) => {
        setRows([]);
        setError(payErrorText(err, tr));
      },
    );
  }, [api, ticket.id, tr]);

  const lines = useMemo(() => (rows ?? []).filter((r) => picked.has(r.lineId)).map((r) => ({ lineId: r.lineId, quantity: r.quantity })), [rows, picked]);
  const points = (rows ?? []).filter((r) => picked.has(r.lineId)).reduce((a, r) => a + r.points, 0);

  // QR: personel onaylayınca tamamlanır.
  useEffect(() => {
    if (!purchase) return;
    let live = true;
    let checking = false;
    let awaitingResult = false;
    let mounted = true;
    const t = setInterval(async () => {
      if (!live || checking) return;
      checking = true;
      try {
        const r = await api.staffPurchaseStatus(purchase.id);
        if (!live) return;
        const response = r as Purchase & { ticketId: string };
        if (response.id !== purchase.id || response.ticketId !== ticket.id) {
          live = false;
          setError(tr('Adisyon değişti. Yeniden tahsil etmeden önce önceki adisyonun ödeme geçmişini kontrol edin.', 'The ticket changed. Check the payment history of the previous ticket before taking payment again.'));
          return;
        }
        const st = (response.status ?? '').toUpperCase();
        if (st === 'EXPIRED' || st === 'CANCELLED' || st === 'REJECTED') {
          live = false;
          setPurchase(null);
          setError(st === 'EXPIRED' ? tr('QR süresi doldu; yeniden oluşturun.', 'The QR code expired; create a new one.') : tr('Personel onaylamadı.', 'The staff member did not approve.'));
          return;
        }
        if (!['APPROVED', 'CONFIRMED', 'COMPLETED', 'PAID'].includes(st)) return;
        // Durum hâlâ onaylıysa önceki istek ulaşmamıştır: yeniden gönderilir (sunucu aynı alımı bir kez öder).
        awaitingResult = true;
        onPending?.(true);
        setBusy(true);
        let done = ticketOf(r);
        if (!done && (st === 'APPROVED' || st === 'CONFIRMED')) {
          done = ticketOf(await api.completeStaffPurchase(purchase.id));
        }
        if (!live) return;
        const current = done ?? await api.getTicket(ticket.id);
        if (!live) return;
        if (current.id !== ticket.id) {
          live = false;
          setError(tr('Adisyon değişti. Yeniden tahsil etmeden önce önceki adisyonun ödeme geçmişini kontrol edin.', 'The ticket changed. Check the payment history of the previous ticket before taking payment again.'));
          return;
        }
        live = false;
        onTicketRef.current(current);
      } catch (err) {
        if (!live) return;
        if (awaitingResult && err instanceof ApiError && err.status >= 400 && err.status < 500 &&
            ![408, 429].includes(err.status)) live = false;
        if (mounted) setError(live && awaitingResult
          ? tr('Ödeme sonucu kontrol ediliyor. Yeniden tahsil etmeyin.', 'Checking the payment result. Do not take payment again.')
          : payErrorText(err, tr));
      } finally {
        checking = false;
        if (mounted && (!live || !awaitingResult)) {
          setBusy(false);
          onPending?.(false);
        }
      }
    }, POLL_MS);
    return () => {
      mounted = false;
      live = false;
      clearInterval(t);
    };
  }, [api, purchase, ticket.id, onPending, tr]);

  const payPin = async () => {
    if (!who || pin.length < 4 || !lines.length) return;
    setBusy(true);
    setError(null);
    try {
      await onPayPin({ staffMembershipId: who, staffPin: pin, lines });
    } catch (err) {
      setPin('');
      setError(payErrorText(err, tr));
    } finally {
      setBusy(false);
    }
  };

  const makeQr = async () => {
    if (hasPaymentNote || !lines.length) return;
    setBusy(true);
    setError(null);
    try {
      setPurchase((await api.staffPurchase(ticket.id, lines)) as Purchase);
    } catch (err) {
      setError(payErrorText(err, tr));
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
        {tr('Personel puanıyla öde', 'Pay with staff points')}
      </DialogTitle>
      <DialogContent>
        {!rows ? (
          <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
            <CircularProgress aria-label={tr('Yükleniyor', 'Loading')} />
          </Box>
        ) : !rows.some((r) => r.eligible) ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            {tr('Bu adisyonda personel puanıyla alınabilen ürün yok.', 'No items on this ticket can be bought with staff points.')}
          </Typography>
        ) : (
          <>
            <Box component="ul" aria-label={tr('Puanla alınabilen kalemler', 'Items available for points')} sx={{ listStyle: 'none', m: 0, p: 0, mb: 1.5 }}>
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
                        {!r.eligible && r.blockedReason ? ` (${blockedText(r.blockedReason, tr)})` : ''}
                      </span>
                      {r.eligible && <Chip size="small" label={tr('{n} puan', '{n} points', { n: r.points.toLocaleString('tr-TR') })} />}
                    </ButtonBase>
                  </Box>
                );
              })}
            </Box>
            <Typography sx={{ fontWeight: 700, mb: 1 }}>{tr('Gereken: {n} puan', 'Required: {n} points', { n: points.toLocaleString('tr-TR') })}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{tr('Günlük içecek hakkı varsa personel tanındığında düşülür.', 'Any daily drink allowance is deducted once the staff member is identified.')}</Typography>
            <ToggleButtonGroup exclusive value={tab} onChange={(_, v) => v && setTab(v)} size="small" sx={{ mb: 1.5 }} aria-label={tr('Doğrulama yolu', 'Verification method')}>
              <ToggleButton value="pin" sx={{ minHeight: 48, px: 2 }} disabled={!!purchase}>
                {tr('PIN ile', 'With PIN')}
              </ToggleButton>
              <ToggleButton disabled={hasPaymentNote} value="qr" sx={{ minHeight: 48, px: 2 }}>
                {tr('QR ile', 'With QR')}
              </ToggleButton>
            </ToggleButtonGroup>
            {hasPaymentNote && <Typography variant="body2">{tr('Ödeme notunu kaydetmek için PIN ile devam edin.', 'Continue with PIN to save the payment note.')}</Typography>}
            {tab === 'pin' ? (
              <Stack spacing={1.5}>
                <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.75 }} role="radiogroup" aria-label={tr('Personel', 'Staff')}>
                  {staff.map((s) => (
                    <Chip key={s.membershipId} role="radio" aria-checked={who === s.membershipId} label={s.name} onClick={() => setWho(s.membershipId)} color={who === s.membershipId ? 'primary' : 'default'} variant={who === s.membershipId ? 'filled' : 'outlined'} sx={{ minHeight: 48 }} />
                  ))}
                </Stack>
                <RegisterTextField
                  label={tr("Personel PIN'i", 'Staff PIN')}
                  type="password"
                  value={pin}
                  onValue={v => setPin(v.replace(/\D/g, '').slice(0, 8))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void payPin();
                  }}
                  mode="numeric" autoComplete="off"
                />
                <Button variant="contained" onClick={() => void payPin()} disabled={busy || !who || pin.length < 4 || !lines.length} sx={{ minHeight: 52, fontWeight: 700 }}>
                  {busy ? tr('Gönderiliyor…', 'Sending…') : tr('Puanla öde', 'Pay with points')}
                </Button>
              </Stack>
            ) : purchase ? (
              <Stack alignItems="center" spacing={1}>
                {purchase.svg ? (
                  <Box component="img" alt={tr('Personel onay QR kodu', 'Staff approval QR code')} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(purchase.svg)}`} sx={{ width: 240, height: 240, bgcolor: 'common.white', p: 1, borderRadius: '12px' }} />
                ) : (
                  // Web paketinde QR üreticisi yok; sunucu `svg` verirse QR, yoksa bağlantı.
                  <Typography aria-label={tr('Onay bağlantısı', 'Approval link')} sx={{ fontFamily: 'monospace', fontSize: 15, wordBreak: 'break-all', textAlign: 'center' }}>
                    {purchase.url ? `${typeof window !== 'undefined' ? window.location.origin : ''}${purchase.url}` : purchase.token}
                  </Typography>
                )}
                <Typography role="status" aria-live="polite" color="text.secondary">
                  {tr('Personel telefonunda "Puanım" ekranından onaylasın. Bekleniyor…', 'The staff member approves it on the “My points” screen of their phone. Waiting…')}
                </Typography>
                <Button color="error" disabled={busy} onClick={() => void cancelQr()} sx={{ minHeight: 48 }}>
                  {tr("QR'ı iptal et", 'Cancel QR')}
                </Button>
              </Stack>
            ) : (
              <Button variant="contained" onClick={() => void makeQr()} disabled={busy || !lines.length} sx={{ minHeight: 52, fontWeight: 700 }} fullWidth>
                {tr('QR oluştur', 'Create QR')}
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
          {tr('Kapat', 'Close')}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
