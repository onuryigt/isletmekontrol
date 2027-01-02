/**
 * POS-5 (D·P14): satış ekranından gelen fişin panelden düzeltilmesi. Fiş
 * ayrıntısında, kaynak "Satış ekranı" ise adisyon okunur: ödeme ekle
 * (yöntem, tutar = kalan, not), adisyonu kapat (kalan varken pasif + neden),
 * kalem kaldır / 14 gün içinde geri al, ödeme sil, yeniden aç, iadeler ve
 * olay günlüğü zaman çizelgesi. Bütün işlemler satış ekranı motorundan
 * geçer (yetki, onay kuralı, tutar eşitliği); kasa kapanışı onaylı günde
 * parasal düzeltme yapılmaz (409 CLOSING_LOCKED).
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useId, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { UserError } from '../../lib/userError';
import { ConfirmDialog, ErrorAlert, Loading, useSteadyClose } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { dsOf } from '../../design/ds';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../lib/format';
import {
  type AdminPaymentStatus,
  type AdminTicket,
  type AdminTicketResponse,
  type AdminTicketPayment,
  closeBlocker,
  eventAt,
  eventText,
  kurusText,
  lineChangeBlocker,
  lineRemoveBlocker,
  PANEL_PAY_KINDS,
  PAYMENT_SOURCE_TEXT,
  MATCH_TEXT,
  PAYMENT_STATUS_TEXT,
  payKindText,
  POS_ADMIN_TICKET_INVALIDATE,
  positiveKurus,
  remainingOf,
  TICKET_STATUS_TEXT,
  useAdminTicket,
} from '../../lib/posPayments';
import { useApproval } from '../pos/payment/useApproval';
import { financeQs } from '../../lib/finance';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { type ChangeTarget, PosLineProductDialog } from './PosLineProductDialog';
import { numberFormat, t as translate, tx } from '../../i18n';

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const frame = (t: Parameters<typeof dsOf>[0]) => ({ border: `1px solid ${dsOf(t).line}`, borderRadius: 2 });

function Title({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mt: 3, mb: 1 }}>
      <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
        {children}
      </Typography>
      {action}
    </Stack>
  );
}

const statusOf = (p: AdminTicketPayment): AdminPaymentStatus => p.status ?? 'SUCCESS';

function samePayment(a: AdminTicketPayment, b: AdminTicketPayment) {
  return a.id === b.id && a.amount === b.amount && a.kind === b.kind && a.source === b.source &&
    a.paymentMethodId === b.paymentMethodId && (a.tip ?? 0) === (b.tip ?? 0) &&
    (a.tendered ?? null) === (b.tendered ?? null) && (a.change ?? 0) === (b.change ?? 0) &&
    a.foreign?.code === b.foreign?.code && a.foreign?.rate === b.foreign?.rate && a.foreign?.amount === b.foreign?.amount;
}

function eligiblePayment({ ticket: t, panel }: AdminTicketResponse, p: AdminTicketPayment) {
  return t.status === 'OPEN' && Number.isSafeInteger(t.version) && panel?.editable && panel.closingLocked === false &&
    panel.can.addPayment === true && panel.can.voidPayment === true && !t.pendingTotal &&
    !t.payments.some(row => row.status === 'PENDING' || row.status === 'PENDING_DEVICE_VOID') &&
    p.status === 'VOIDED' && !p.refundedAmount && !p.returnable && PANEL_PAY_KINDS.includes(p.kind) &&
    (p.source === 'MANUAL' || p.source === 'PANEL') && Number.isSafeInteger(p.amount) &&
    p.amount > 0 && p.amount <= remainingOf(t) && p.amount <= t.total - t.paidTotal;
}

/** İşletmenin ödeme yöntemleri: şubenin işletmesi `/me/branches` ile bulunur. */
type PanelMethod = { id: string; name: string; kind: string; archived?: boolean; terminalType?: string; allowCloseWithoutIntegration?: boolean };
function usePanelMethods(branchId: string, given: PanelMethod[] | undefined, enabled: boolean) {
  const { api, accountId } = useSession();
  const branches = useQuery({
    queryKey: ['pos-admin-branches', accountId],
    queryFn: () => api.get<{ id: string; businessId: string }[]>('/me/branches?permission=SALES_VIEW'),
    enabled: !!accountId && enabled && !given,
  });
  const businessId = branches.data?.find((b) => b.id === branchId)?.businessId;
  const methods = useQuery({
    queryKey: ['pos-payment-methods', accountId, `/pos/payment-methods${financeQs({ businessId })}`],
    queryFn: () => api.get<{ methods: PanelMethod[] }>(`/pos/payment-methods${financeQs({ businessId })}`),
    enabled: !!accountId && enabled && !given && !!businessId,
  });
  const list = (given ?? methods.data?.methods ?? []).filter((m) => !m.archived && PANEL_PAY_KINDS.includes(m.kind)
    && !(m.allowCloseWithoutIntegration === false && (['CARD','MEAL_CARD_APP','MOBILE','BANK_QR'].includes(m.terminalType ?? '') || ['CARD','MEAL_CARD','MOBILE'].includes(m.kind))));
  return { list, pending: !given && (branches.isPending || (!!businessId && methods.isPending)), error: branches.error ?? methods.error };
}

/** Fiş ayrıntısının POS bölümü. Fiş POS adisyonu değilse ya da okunamıyorsa sessizce bilgi verir. */
export function PosReceiptActions({ saleId, branchId, currency: saleCurrency }: { saleId: string; branchId: string; currency?: string | null }) {
  const q = useAdminTicket(saleId, true);
  const [confirmClose, setConfirmClose] = useState('');
  const [adding, setAdding] = useState(false);
  const [stalePayment, setStalePayment] = useState(false);
  const [reasonFor, setReasonFor] = useState<ReasonTarget | null>(null);
  const startPaymentChange = (target: Extract<ReasonTarget, { kind: 'return' | 'void' }>) => {
    setStalePayment(false);
    setReasonFor(target);
  };
  const [changing, setChanging] = useState<ChangeTarget | null>(null);
  const close =useAccountMutation((api, id: string) => api.post(`/pos-admin/tickets/${id}/close`, {}), POS_ADMIN_TICKET_INVALIDATE);
  const restore = useAccountMutation((api, v: { id: string; lineId: string }) => api.post(`/pos-admin/tickets/${v.id}/lines/${v.lineId}/restore`, {}), POS_ADMIN_TICKET_INVALIDATE);
  const { accountId } = useSession();
  const [selected, select] = useState<{ account: typeof accountId; ticket: string; version?: number; currency?: string | null; payment: AdminTicketPayment } | null>(null);
  const sending = useRef(false);
  const undo = useAccountMutation(async (api, v: { id: string; p: AdminTicketPayment; before: AdminTicket }) => {
    const result = await api.post<{ ticket: AdminTicket } | null>(`/pos-admin/tickets/${v.id}/payments/${v.p.id}/restore`, { expectedVersion: v.before.version });
    const ticket = result?.ticket;
    const rows = Array.isArray(ticket?.payments) ? ticket.payments.filter(row => row?.id === v.p.id) : [];
    const paid = v.before.paidTotal + v.p.amount;
    const left = v.before.total - paid;
    if (ticket?.id !== v.id || rows.length !== 1 || rows[0].status !== 'SUCCESS' || !samePayment(rows[0], v.p) ||
        !Number.isSafeInteger(ticket.version) || (ticket.version ?? 0) <= (v.before.version ?? 0) ||
        ticket.total !== v.before.total || ticket.paidTotal !== paid || ticket.pendingTotal !== 0 ||
        ticket.remaining !== left || !(ticket.status === 'OPEN' || (ticket.status === 'PAID' && left === 0))) {
      throw new UserError(translate('Ödeme doğrulanamadı. Fişi yeniden kontrol edin.'));
    }
  }, POS_ADMIN_TICKET_INVALIDATE);
  const closeHintId = useId();

  if (q.isPending) return <Loading label={translate('Adisyon yükleniyor')} rows={2} />;
  if (q.error) {
    const e = q.error;
    if (e instanceof ApiError && e.status === 404) return null;
    if (e instanceof ApiError && e.status === 403)
      return (
        <Alert severity="info" sx={{ mt: 2 }}>
          {translate('Bu adisyonu panelden düzeltme yetkiniz yok.')}
        </Alert>
      );
    return <ErrorAlert error={e} />;
  }
  const data = q.data!;
  const t = data.ticket;
  const currency = data.currency ?? saleCurrency;
  const panel = data.panel;
  const can = panel?.can ?? { addPayment: false, close: false, removeLine: false, reopen: false, voidPayment: false, returnPayment: false };
  const chosen = selected && selected.account === accountId && selected.ticket === t.id && selected.version === t.version && selected.currency === currency
    ? t.payments.find(p => samePayment(p, selected.payment) && p.voidedAt === selected.payment.voidedAt && eligiblePayment(data, p)) : undefined;
  const rest = remainingOf(t);
  const blocker = closeBlocker(t, currency);
  const locked = !!panel?.closingLocked;
  const open = t.status === 'OPEN';
  const addBlocker = !can.addPayment ? translate('Ödeme alma yetkiniz yok.') : locked ? translate('Günün kasa kapanışı onaylı.') : !open ? translate('Adisyon açık değil; önce yeniden açın.') : rest <= 0 ? translate('Kalan tutar yok.') : null;
  const st = TICKET_STATUS_TEXT[t.status] ?? { label: t.status, status: 'info' as const };
  const restorable = new Set(panel?.restorable ?? []);
  // Silinen kalemlerin tamamı fişin "Silinen kalemler" bölümünde; burada yalnız geri alınabilenler.
  const removed = (t.removed ?? []).filter((r) => restorable.has(r.id));
  const events = data.events ?? [];
  const refunds = data.refunds ?? [];

  return (
    <Box component="section" aria-label={translate('Adisyon düzeltme')} sx={{ mt: 3 }}>
      <Title>{translate('Satış ekranı adisyonu #{no}', { no: t.number })}</Title>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        <StatusBadge status={st.status} label={translate(st.label)} />
        {(t.reopenCount ?? 0) > 0 && <StatusBadge status="behind" label={translate('{n} kez yeniden açıldı', { n: t.reopenCount ?? 0 })} />}
        {t.partyName && <StatusBadge status="info" label={translate('Cari: {cari}', { cari: t.partyName })} />}
        {(t.offline || t.payments.some((p) => p.offline)) && <StatusBadge status="info" label={translate('Çevrimdışı')} />}
        {t.payments.some((p) => p.matchStatus === 'UNMATCHED') && <StatusBadge status="behind" label={translate('Kart ödemesi eşlenecek (Ödeme raporları)')} />}
      </Stack>
      <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(5, 1fr)' }, gap: 2, m: 0 }}>
        <Fact label={translate('Toplam')} value={fmtMoney(t.total, currency)} />
        <Fact label={translate('Ödenen')} value={fmtMoney(t.paidTotal, currency)} />
        <Fact label={translate('Kalan')} value={fmtMoney(rest, currency)} strong={rest > 0} />
        {(t.pendingTotal ?? 0) > 0 && <Fact label={translate('Bekleyen')} value={fmtMoney(t.pendingTotal!, currency)} />}
        {(t.tipTotal ?? 0) > 0 && <Fact label={translate('Bahşiş')} value={translate('{tutar} (toplama girmez)', { tutar: fmtMoney(t.tipTotal!, currency) })} />}
        {(t.refundedTotal ?? 0) > 0 && <Fact label={translate('İade')} value={fmtMoney(t.refundedTotal!, currency)} />}
      </Box>
      {locked && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          {panel?.closingApprovedByName ? translate('Bu iş gününün kasa kapanışı {kisi} tarafından onaylandı; ödeme eklenemez, ödeme silinemez ve kalem kaldırılamaz. Önce kapanışın onayını geri alın.', { kisi: panel.closingApprovedByName }) : translate('Bu iş gününün kasa kapanışı onaylandı; ödeme eklenemez, ödeme silinemez ve kalem kaldırılamaz. Önce kapanışın onayını geri alın.')}
        </Alert>
      )}
      {stalePayment && <Alert severity="warning" onClose={() => setStalePayment(false)}>
        {translate('Ödeme doğrulanamadı. Fişi yeniden kontrol edin.')}
      </Alert>}
      <ErrorAlert error={close.error ?? restore.error ?? (!chosen ? undo.error : null)} />
      {chosen && <ConfirmDialog open
        title={translate('Silinen ödeme geri alınsın mı?')}
        text={translate('{yontem} · {tutar} adisyona geri eklenecek. Müşteriden tekrar para alınmayacak. Kalan tutar {kalan}.', {
          yontem: chosen.foreign ? [
            chosen.name, translate('Alınan') + ' ' + fmtMoney(chosen.foreign.amount, chosen.foreign.code) +
              (chosen.tendered != null ? ' = ' + fmtMoney(chosen.tendered, currency) : ''),
            chosen.change ? translate('Para üstü') + ' ' + fmtMoney(chosen.change, currency) : null,
          ].filter(Boolean).join(' · ') : chosen.name, tutar: fmtMoney(chosen.amount, currency), kalan: fmtMoney(rest - chosen.amount, currency),
        })}
        confirmLabel={translate('Geri al')} busy={undo.isPending} error={undo.error}
        onClose={() => { if (!sending.current) select(null); }}
        onConfirm={() => {
          if (sending.current) return;
          sending.current = true;
          undo.mutate({ id: t.id, p: chosen, before: t }, {
            onSuccess: () => select(null),
            onError: (err) => {
              select(null);
              if (err instanceof ApiError && err.code === 'TICKET_VERSION') {
                undo.reset();
                setStalePayment(true);
              }
              void q.refetch();
            },
            onSettled: () => { sending.current = false; },
          });
        }} />}
      <ConfirmDialog open={confirmClose === t.id && open && !blocker && can.close}
        title={translate('Adisyon #{no} kapatılsın mı?', { no: t.number })}
        text={translate('{tutar} tutarındaki adisyonun kalan bakiyesi yok. Kapatma işlemi günlüğe kaydedilecek.', { tutar: fmtMoney(t.total, currency) })}
        confirmLabel={translate('Kapatmayı onayla')} busy={close.isPending} error={close.error}
        onClose={() => setConfirmClose('')}
        onConfirm={() => close.mutate(t.id, { onSuccess: () => setConfirmClose('') })} />
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 2 }} alignItems="center">
        <DisabledHint hint={addBlocker}>
          <Button variant="contained" startIcon={<AddIcon />} disabled={!!addBlocker} onClick={() => setAdding(true)}>
            {translate('Ödeme ekle')}
          </Button>
        </DisabledHint>
        {open && (
          <Button variant="outlined" disabled={!!blocker || !can.close || close.isPending} aria-describedby={closeHintId} onClick={() => { close.reset(); setConfirmClose(t.id); }}>
            {translate('Adisyonu kapat')}
          </Button>
        )}
        {t.status === 'PAID' && panel?.cancel && Number.isSafeInteger(t.version) && (
          <DisabledHint hint={panel.cancel.allowed ? null : panel.cancel.reason}>
            <Button variant="outlined" color="error" disabled={!panel.cancel.allowed} onClick={() => {
              setStalePayment(false);
              setReasonFor({ kind: 'cancel', ticketId: t.id, expectedVersion: t.version!, reasons: panel.cancel!.reasons,
                label: translate('Adisyon #{no} · {tutar}', { no: t.number, tutar: fmtMoney(t.total, currency) }) });
            }}>
              {translate('Adisyonu iptal et')}
            </Button>
          </DisabledHint>
        )}
        {t.status === 'PAID' && can.reopen && (
          <Button variant="outlined" onClick={() => setReasonFor({ kind: 'reopen', ticketId: t.id })}>
            {translate('Yeniden aç')}
          </Button>
        )}
        <Tooltip title={translate('Fiş yazdırma, yazıcı bağlantısıyla (POS-6) gelir.')}>
          <span>
            <Button disabled>{translate('Tekrar yazdır')}</Button>
          </span>
        </Tooltip>
      </Stack>
      {t.status === 'PAID' && panel?.cancel?.reason && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
          {translate('Tek adımda iptal edilemez: {neden}', { neden: panel.cancel.reason })}
        </Typography>
      )}
      {open && (
        <Typography id={closeHintId} variant="body2" color={blocker ? 'text.secondary' : 'success.main'} sx={{ mt: 0.75 }}>
          {blocker ?? (can.close ? translate('Ödemeler toplamı tutuyor; adisyon kapatılabilir.') : translate('Adisyonu kapatma yetkiniz yok.'))}
        </Typography>
      )}

      <Title>{translate('Ödemeler')}</Title>
      {t.payments.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Bu adisyona henüz ödeme alınmadı.')}
        </Typography>
      ) : (
        <TableContainer sx={frame}>
          <Table size="small" aria-label={translate('Adisyon ödemeleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Yöntem')}</TableCell>
                <TableCell>{translate('Durum')}</TableCell>
                <TableCell>{translate('Kaynak')}</TableCell>
                <TableCell>{translate('Alan')}</TableCell>
                <TableCell align="right">{translate('Tutar')}</TableCell>
                <TableCell align="right">{translate('İşlem|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {t.payments.map((p) => {
                const s = statusOf(p);
                const badge = PAYMENT_STATUS_TEXT[s] ?? { label: s, status: 'locked' as const };
                const voidable = Number.isSafeInteger(t.version) && open && can.voidPayment && !locked && !p.returnable && (s === 'SUCCESS' || s === 'PENDING');
                // Kasası sayılmış ödeme silinmez; para bugünden iade edilir, eski günün kapanışı değişmez.
                const returnable = Number.isSafeInteger(t.version) && open && !!can.returnPayment && !!p.returnable;
                return (
                  <TableRow key={p.id}>
                    <TableCell>
                      {p.name}
                      <Box component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>
                        {[payKindText(p.kind), p.bankName, p.cardLast4 ? `•••• ${p.cardLast4}` : null, p.note, p.voidReason ? translate('Silme sebebi: {neden}', { neden: p.voidReason }) : null, p.edited ? translate('Düzenlendi') : null, p.offline ? translate('Çevrimdışı alındı') + (p.clientAt ? ` (${fmtDateTime(p.clientAt)})` : '') : null, p.matchStatus ? translate('Kart: {durum}', { durum: MATCH_TEXT[p.matchStatus] ? translate(MATCH_TEXT[p.matchStatus].label) : p.matchStatus }) : null].filter(Boolean).join(' · ')}
                      </Box>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={badge.status} label={translate(badge.label)} />
                    </TableCell>
                    <TableCell>{p.source ? (PAYMENT_SOURCE_TEXT[p.source] ? translate(PAYMENT_SOURCE_TEXT[p.source]) : p.source) : '–'}</TableCell>
                    <TableCell>{p.takenByName ?? '–'}</TableCell>
                    <TableCell align="right" sx={numeric}>
                      {fmtMoney(p.amount, currency)}
                      {(p.tip ?? 0) > 0 && (
                        <Box component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>
                          + {translate('{tutar} bahşiş', { tutar: fmtMoney(p.tip!, currency) })}
                        </Box>
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {eligiblePayment(data, p) ? (
                        <Button size="small" disabled={undo.isPending} aria-label={translate('{name} ödemesini geri al', { name: p.name })}
                          onClick={() => {
                            undo.reset();
                            setStalePayment(false);
                            select({ account: accountId, ticket: t.id, version: t.version, currency, payment: p });
                          }}>
                          {translate('Geri al')}
                        </Button>
                      ) : returnable ? (
                        <Button size="small" color="error" onClick={() => startPaymentChange({ kind: 'return', ticketId: t.id, expectedVersion: t.version!, paymentId: p.id, label: `${p.name} ${fmtMoney(p.amount, currency)}` })} aria-label={translate('{name} ödemesini iade et', { name: p.name })}>
                          {translate('İade et')}
                        </Button>
                      ) : voidable ? (
                        <Button size="small" color="error" onClick={() => startPaymentChange({ kind: 'void', ticketId: t.id, expectedVersion: t.version!, paymentId: p.id, label: `${p.name} ${fmtMoney(p.amount, currency)}` })} aria-label={translate('{name} ödemesini sil', { name: p.name })}>
                          {translate('Sil')}
                        </Button>
                      ) : (
                        '–'
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {t.status === 'PAID' && can.voidPayment && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
          {translate('Kapanmış adisyonda ödeme silinmez: önce yeniden açın ya da satış ekranından iade alın.')}
        </Typography>
      )}

      <Title>{translate('Adisyon kalemleri')}</Title>
      {t.lines.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Adisyonda kalem yok.')}
        </Typography>
      ) : (
        <TableContainer sx={frame}>
          <Table size="small" aria-label={translate('Adisyon kalemleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Ürün')}</TableCell>
                <TableCell align="right">{translate('Adet')}</TableCell>
                <TableCell align="right">{translate('Ödenen adet')}</TableCell>
                <TableCell align="right">{translate('Tutar')}</TableCell>
                <TableCell align="right">{translate('İşlem|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {t.lines.map((l) => {
                const why = lineRemoveBlocker(l, t.status, panel);
                const changeWhy = lineChangeBlocker(l, t.status, panel);
                const entry = data.entries?.find((e) => e.lineId === l.id);
                const entered = [
                  entry?.byName ?? l.addedByName,
                  entry && fmtDateTime(entry.at) + (entry.deviceTime ? ` (${translate('Cihaz saati')})` : ''),
                  entry?.round ? translate('{n}. sipariş', { n: entry.round }) : null,
                ].filter(Boolean).join(' · ');
                return (
                  <TableRow key={l.id}>
                    <TableCell>
                      {l.name}
                      {entered && (
                        <Box component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>
                          {entered}
                        </Box>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={numeric}>
                      {fmtNumber(l.quantity, 3)}
                    </TableCell>
                    <TableCell align="right" sx={numeric}>
                      {fmtNumber(l.paidQuantity ?? 0, 3)}
                      {(l.refundedQuantity ?? 0) > 0 && ' ' + translate('(iade {n})', { n: l.refundedQuantity ?? 0 })}
                    </TableCell>
                    <TableCell align="right" sx={numeric}>
                      {fmtMoney(l.netTotal ?? l.displayTotal ?? l.total, currency)}
                    </TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                        <DisabledHint hint={changeWhy}>
                          <Button size="small" disabled={!!changeWhy} onClick={() => setChanging({ ticketId: t.id, lineId: l.id, name: l.name, quantity: l.quantity, amount: l.netTotal ?? l.displayTotal ?? l.total })} aria-label={translate('{name} kaleminin ürününü değiştir', { name: l.name })}>
                            {translate('Ürünü değiştir')}
                          </Button>
                        </DisabledHint>
                        <DisabledHint hint={why}>
                          <Button size="small" color="error" disabled={!!why} onClick={() => setReasonFor({ kind: 'remove', ticketId: t.id, lineId: l.id, label: l.name, max: l.quantity - (t.status === 'OPEN' ? (l.paidQuantity ?? 0) : 0) })} aria-label={translate('{name} kalemini kaldır', { name: l.name })}>
                            {translate('Kaldır')}
                          </Button>
                        </DisabledHint>
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {panel?.editUntil && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
          {translate('Kapanmış adisyonda kalem kaldırma, geri alma ve ürün değiştirme {tarih} tarihine kadar ({n} gün) yapılabilir; işlem adisyonu yeniden açıp kapatır.', { tarih: fmtDateTime(panel.editUntil), n: panel.editWindowDays })}
        </Typography>
      )}

      {removed.length > 0 && (
        <>
          <Title>{translate('Geri alınabilir kalemler')}</Title>
          <TableContainer sx={frame}>
            <Table size="small" aria-label={translate('Geri alınabilir kalemler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Ürün')}</TableCell>
                  <TableCell align="right">{translate('Adet')}</TableCell>
                  <TableCell align="right">{translate('Tutar')}</TableCell>
                  <TableCell>{translate('Kaldıran')}</TableCell>
                  <TableCell>{translate('Sebep')}</TableCell>
                  <TableCell align="right">{translate('İşlem|eylem')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {removed.map((r) => {
                  const ok = can.removeLine && !locked;
                  return (
                    <TableRow key={r.id}>
                      <TableCell>{r.name}</TableCell>
                      <TableCell align="right" sx={numeric}>
                        {fmtNumber(r.quantity, 3)}
                      </TableCell>
                      <TableCell align="right" sx={numeric}>
                        {fmtMoney(r.total, currency)}
                      </TableCell>
                      <TableCell>
                        {r.byName ?? '–'}
                        {r.at && (
                          <Box component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>
                            {fmtDateTime(r.at)}
                          </Box>
                        )}
                      </TableCell>
                      <TableCell>{[r.reason, r.note].filter(Boolean).join(' · ') || '–'}</TableCell>
                      <TableCell align="right">
                        {ok ? (
                          <Button size="small" disabled={restore.isPending} onClick={() => restore.mutate({ id: t.id, lineId: r.id })} aria-label={translate('{name} kalemini geri al', { name: r.name })}>
                            {translate('Geri al')}
                          </Button>
                        ) : (
                          <Typography variant="body2" color="text.secondary" component="span">
                            {locked ? translate('Kasa kapanışı onaylı') : translate('Yetki yok')}
                          </Typography>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}

      {refunds.length > 0 && (
        <>
          <Title>{translate('İadeler')}</Title>
          <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={translate('İadeler')}>
            {refunds.map((r) => (
              <Box component="li" key={r.id} sx={(th) => ({ ...frame(th), p: 1.25 })}>
                <Stack direction="row" justifyContent="space-between" spacing={1}>
                  <Typography sx={{ fontWeight: 600, fontSize: 14 }}>
                    {r.kind === 'OPEN_RETURN' ? translate('Açık adisyon iadesi') : r.kind === 'FULL' ? translate('Tam iade') : translate('Kısmi iade')}
                    {r.seq ? ` #${r.seq}` : ''}
                  </Typography>
                  <Typography sx={{ fontWeight: 600, fontSize: 14, ...numeric }}>{fmtMoney(r.amount, currency)}</Typography>
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  {[r.byName, fmtDateTime(r.createdAt), r.reason].filter(Boolean).join(' · ')}
                </Typography>
                {!!r.lines?.length && (
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    {r.lines.map((l) => `${l.quantity} × ${l.name}`).join(', ')}
                  </Typography>
                )}
              </Box>
            ))}
          </Stack>
        </>
      )}

      <Title>{translate('Olay günlüğü')}</Title>
      {events.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Kayıtlı olay yok.')}
        </Typography>
      ) : (
        <Box component="ol" aria-label={translate('Olay günlüğü')} sx={{ listStyle: 'none', p: 0, m: 0, borderLeft: (th) => `2px solid ${dsOf(th).line}`, pl: 2 }}>
          {events.map((e) => (
            <Box component="li" key={e.id} sx={{ position: 'relative', pb: 1.25 }}>
              <Box aria-hidden sx={(th) => ({ position: 'absolute', left: -21, top: 6, width: 8, height: 8, borderRadius: '50%', bgcolor: e.panel ? dsOf(th).accent : dsOf(th).ink3 })} />
              <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{eventText(e)}</Typography>
                {e.amount !== null && e.amount !== undefined && e.amount !== 0 && <Typography sx={{ fontSize: 13, ...numeric }}>{fmtMoney(e.amount, currency)}</Typography>}
                {e.panel && <StatusBadge status="info" label={translate('Panel')} />}
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {[eventAt(e) ? fmtDateTime(eventAt(e)) : null, e.actorName, e.terminalName && e.terminalName !== 'Panel' ? e.terminalName : null, e.approverName ? translate('onay: {kisi}', { kisi: e.approverName }) : null, eventReason(e.payload)]
                  .filter(Boolean)
                  .join(' · ')}
              </Typography>
            </Box>
          ))}
        </Box>
      )}

      {adding && <AddPaymentDrawer ticket={t} branchId={branchId} currency={currency} given={data.paymentMethods} remaining={rest} onClose={() => setAdding(false)} />}
      {reasonFor && <ReasonDialog target={reasonFor} onVersionConflict={() => {
        setReasonFor(null);
        setStalePayment(true);
        void q.refetch();
      }} onClose={() => setReasonFor(null)} />}
      {changing && <PosLineProductDialog target={changing} currency={currency} onClose={() => setChanging(null)} />}
    </Box>
  );
}

function eventReason(p: Record<string, unknown> | null | undefined): string | null {
  if (!p) return null;
  const parts = [p.reason, p.reasonNote ?? p.note].filter((x): x is string => typeof x === 'string' && !!x);
  return parts.length ? parts.join(' · ') : null;
}

function Fact({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography component="dt" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary' }}>
        {label}
      </Typography>
      <Typography component="dd" sx={{ m: 0, fontSize: 14, fontWeight: strong ? 700 : 400, ...numeric }}>
        {value}
      </Typography>
    </Box>
  );
}

/** Pasif düğmenin nedeni ipucunda (pasif düğme olay almadığı için sarmalanır). */
function DisabledHint({ hint, children }: { hint: string | null; children: ReactNode }) {
  if (!hint) return <>{children}</>;
  return (
    <Tooltip title={hint}>
      <span>{children}</span>
    </Tooltip>
  );
}

// ---- Ödeme ekle çekmecesi ----

function AddPaymentDrawer({ ticket, branchId, currency, given, remaining, onClose }: { ticket: AdminTicket; branchId: string; currency?: string | null; given: { id: string; name: string; kind: string; archived?: boolean }[] | undefined; remaining: number; onClose(): void }) {
  const methods = usePanelMethods(branchId, given, true);
  const foreign = currency && currency !== 'TRY';
  const [methodId, setMethodId] = useState('');
  const [amount, setAmount] = useState(kurusText(remaining));
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useAccountMutation((api, body: { paymentMethodId: string; amount: number; note: string | null }) => api.post(`/pos-admin/tickets/${ticket.id}/payments`, body), POS_ADMIN_TICKET_INVALIDATE);
  const picked = methodId || methods.list[0]?.id || '';
  const titleId = useId();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const k = positiveKurus(amount);
    if (!picked) return setProblem(translate('Ödeme yöntemi seçin.'));
    if (k === null) return setProblem(foreign || currency === '' ? translate('Geçerli bir tutar yazın (ör. 250 ya da 99,90).') : translate('Tutarı TL olarak yazın (ör. 120 ya da 85,50).'));
    if (k > remaining) return setProblem(translate('Tutar kalandan ({kalan}) fazla olamaz.', { kalan: fmtMoney(remaining, currency) }));
    setProblem(null);
    save.mutate({ paymentMethodId: picked, amount: k, note: note.trim() || null }, { onSuccess: onClose });
  };
  return (
    <Drawer anchor="right" open onClose={save.isPending ? undefined : onClose} sx={{ zIndex: theme => theme.zIndex.modal + 1 }} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 400 }, p: 2.5 }, role: 'dialog', 'aria-labelledby': titleId } as object }}>
      <Box component="form" onSubmit={submit} noValidate>
        <Typography id={titleId} component="h2" sx={{ fontSize: 18, fontWeight: 600, mb: 0.5 }}>
          {translate('Ödeme ekle')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('Adisyon #{no} · kalan {kalan}. Ödeme "Panel" kaynağıyla kaydedilir ve olay günlüğüne yazılır.', { no: ticket.number, kalan: fmtMoney(remaining, currency) })}
        </Typography>
        <Stack spacing={2}>
          {methods.pending ? (
            <Loading label={translate('Ödeme yöntemleri yükleniyor')} rows={1} />
          ) : (
            <TextField select slotProps={{ select: { MenuProps: { sx: { zIndex: theme => theme.zIndex.modal + 2 } } } }} label={translate('Ödeme yöntemi')} value={picked} onChange={(e) => setMethodId(e.target.value)} required helperText={methods.list.length ? translate('Cari, sadakat, personel puanı ve ödenmez satış ekranından alınır.') : translate('Panelden alınabilecek açık ödeme yöntemi yok.')}>
              {methods.list.map((m) => (
                <MenuItem key={m.id} value={m.id}>
                  {m.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <ErrorAlert error={methods.error} />
          <TextField label={currency === '' ? translate('Tutar') : foreign ? `${translate('Tutar')} (${currency})` : translate('Tutar (TL)')} value={amount} onChange={(e) => setAmount(e.target.value)} required slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }} helperText={translate('Kalanın tamamı önerilir; kısmi ödeme de olur.')} />
          <TextField label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} multiline minRows={2} helperText={translate('İsteğe bağlı. Örn. müşteri havaleyle ödedi.')} />
          {problem && (
            <Alert severity="error" role="alert">
              {problem}
            </Alert>
          )}
          <ErrorAlert error={save.error} />
          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
            <Button type="submit" variant="contained" disabled={save.isPending || !methods.list.length}>
              {translate('Ödemeyi kaydet')}
            </Button>
          </Stack>
        </Stack>
      </Box>
    </Drawer>
  );
}

// ---- Sebep isteyen işlemler ----

type ReasonTarget =
  | { kind: 'remove'; ticketId: string; lineId: string; label: string; max: number }
  | { kind: 'void'; ticketId: string; expectedVersion: number; paymentId: string; label: string }
  | { kind: 'return'; ticketId: string; expectedVersion: number; paymentId: string; label: string }
  | { kind: 'reopen'; ticketId: string }
  | { kind: 'cancel'; ticketId: string; expectedVersion: number; label: string; reasons: { name: string; needsNote: boolean }[] };

const REASON_COPY: Record<ReasonTarget['kind'], { title: string; action: string; reasons: string[]; hint: string }> = {
  remove: { title: tx('Kalemi kaldır'), action: tx('Kaldır'), reasons: [tx('Hatalı giriş'), tx('Müşteri vazgeçti'), tx('Ürün gelmedi'), tx('Diğer')], hint: tx('Kalem iptal edilir; tutarı adisyondan düşer. 14 gün içinde geri alınabilir.') },
  void: { title: tx('Ödemeyi sil'), action: tx('Sil'), reasons: [tx('Yanlış yöntem'), tx('Yanlış tutar'), tx('Müşteri vazgeçti'), tx('Diğer')], hint: tx('Kart ödemesi cihazda iptal edilir. Silinen ödeme fişte "silindi" olarak kalır, toplamlara girmez.') },
  return: { title: tx('Ödemeyi iade et'), action: tx('İade et'), reasons: [tx('Müşteri iade etti'), tx('Hatalı tahsilat'), tx('Ürün hatalı'), tx('Şikâyet'), tx('Diğer')], hint: tx('Bu ödemenin kasası sayıldı. Nakit iade şimdi açık olan kasadan çıkar; sayılmış kasa ve o günün kapanışı değişmez.') },
  reopen: { title: tx('Adisyonu yeniden aç'), action: tx('Yeniden aç'), reasons: [tx('Ödeme düzeltme'), tx('Ürün eklenecek'), tx('Yanlış kapatıldı'), tx('Diğer')], hint: tx('Adisyon açılır; ödemeler kalır. Düzeltmeden sonra yeniden kapatın.') },
  cancel: { title: tx('Adisyonu iptal et'), action: tx('İptal et'), reasons: [], hint: tx('Alınan ödemeler silinir, satış cirodan düşer, satıştan düşülen stok geri gelir. Müşteriye parasını geri verin. Adisyon ve yapılan işlem kayıtlarda kalır.') },
};

function ReasonDialog({ target, onClose, onVersionConflict }: { target: ReasonTarget; onClose(): void; onVersionConflict(): void }) {
  const copy = REASON_COPY[target.kind];
  // İptal sebepleri işletmenin kendi listesindendir; öteki işlemlerde hazır liste.
  const reasons = target.kind === 'cancel' ? target.reasons : copy.reasons.map((name) => ({ name, needsNote: name === 'Diğer' }));
  const versioned = target.kind === 'void' || target.kind === 'return' || target.kind === 'cancel';
  const [reason, setReason] = useState('');
  const noteRequired = !!reasons.find((r) => r.name === reason)?.needsNote;
  const [note, setNote] = useState('');
  const [qty, setQty] = useState(target.kind === 'remove' ? String(target.max) : '');
  const [problem, setProblem] = useState<string | null>(null);
  // Alınmış ödemeyi silmek ya da iade etmek onay isteyebilir; onay penceresinden vazgeçilirse null döner ve bu pencere açık kalır.
  const approval = useApproval(null);
  const run = useAccountMutation((api, body: Record<string, unknown>): Promise<unknown> => {
    if (target.kind === 'remove') return api.post(`/pos-admin/tickets/${target.ticketId}/lines/${target.lineId}/remove`, body);
    if (target.kind === 'void' || target.kind === 'return') return approval.run((ok) => api.post<object>(`/pos-admin/tickets/${target.ticketId}/payments/${target.paymentId}/${target.kind}`, { ...body, expectedVersion: target.expectedVersion, ...(ok ? { approval: ok } : {}) }), target.label);
    if (target.kind === 'cancel') return approval.run((ok) => api.post<object>(`/pos-admin/tickets/${target.ticketId}/cancel`, { ...body, expectedVersion: target.expectedVersion, ...(ok ? { approval: ok } : {}) }), target.label);
    return api.post(`/pos-admin/tickets/${target.ticketId}/reopen`, body);
  }, POS_ADMIN_TICKET_INVALIDATE);
  const titleId = useId();
  const close = useSteadyClose(true, onClose);
  const subject = useMemo(() => ('label' in target ? target.label : null), [target]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!reason) return setProblem(translate('Sebep seçin.'));
    if (noteRequired && !note.trim()) return setProblem(reason === 'Diğer' ? translate('"Diğer" seçince açıklama yazın.') : translate('Bu sebepte açıklama yazın.'));
    const body: Record<string, unknown> = { reason, reasonNote: note.trim() || null };
    if (target.kind === 'remove') {
      const n = Number(qty.replace(',', '.'));
      if (!Number.isFinite(n) || n <= 0 || n > target.max) return setProblem(translate('Adet 0 ile {n} arasında olmalı.', { n: fmtNumber(target.max, 3) }));
      if (n !== target.max) body.quantity = n;
    }
    setProblem(null);
    run.mutate(body, {
      onSuccess: (done) => { if (!versioned || done) onClose(); },
      onError: (err) => {
        if (versioned && err instanceof ApiError && err.code === 'TICKET_VERSION') onVersionConflict();
      },
    });
  };
  return (
    <>
      <Dialog open onClose={run.isPending ? undefined : close} maxWidth="xs" fullWidth aria-labelledby={titleId}>
        <form onSubmit={submit} noValidate>
          <DialogTitle id={titleId}>{translate(copy.title)}</DialogTitle>
          <DialogContent>
            {subject && <Typography sx={{ fontWeight: 600, mb: 1 }}>{subject}</Typography>}
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {translate(copy.hint)}
            </Typography>
            <Stack spacing={2}>
              <TextField select label={translate('Sebep')} value={reason} onChange={(e) => setReason(e.target.value)} required>
                {reasons.map(({ name: r }) => (
                  <MenuItem key={r} value={r}>
                    {translate(r)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField label={translate('Açıklama')} value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} multiline minRows={2} required={noteRequired} />
              {target.kind === 'remove' && target.max > 1 && (
                <TextField label={translate('Adet')} value={qty} onChange={(e) => setQty(e.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 8 } }} helperText={translate('En çok {toLocaleString}', { toLocaleString: numberFormat().format(target.max) })} />
              )}
              {problem && (
                <Alert severity="error" role="alert">
                  {problem}
                </Alert>
              )}
              <ErrorAlert error={run.error} />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose} disabled={run.isPending}>{translate('Vazgeç')}</Button>
            <Button type="submit" variant="contained" color={target.kind === 'reopen' ? 'primary' : 'error'} disabled={run.isPending}>
              {translate(copy.action)}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
      {approval.layer}
    </>
  );
}
