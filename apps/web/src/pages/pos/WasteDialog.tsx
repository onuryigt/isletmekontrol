import { useOfflineOptional } from './offline/OfflineContext';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { searchKey } from '../../lib/searchKey';
import { numberFormat } from '../../i18n';
import { ItemCurrency } from './itemCurrency';
import { fmtMoney } from '../../lib/format';
import type { SaleItem, SalePackage } from '../../lib/pos';
import type { PosSettingsValues } from '../../lib/posFloor';
import { approvalRequest, opsErrorText, type ApprovalRequest, type TerminalOps } from '../../lib/posTicketOps';
import { ApprovalDialog } from './ApprovalDialog';
import { OptionDialog, type OptionDialogResult } from './OptionDialog';
import { ReasonDialog } from './ReasonDialog';
import { RefundTicketMatches, type RefundPick } from './RefundTicketMatches';
import { RegisterTextField } from './RegisterTextField';
import { SetMenuDialog, type SetMenuDialogResult } from './SetMenuDialog';
import { ReasonPrompt, reasonsFor } from './payment/ReasonPrompt';
import { isExternalCard, parseAmount } from './payment/paymentModel';
import { classifyPosError, newOpId, type PosApi, type LooseRefundBody, type LooseRefundReceipt, type WasteBody, type WasteReceipt } from './posApi';
import { useLanguage } from './terminalLanguage';

type Row = WasteBody['items'][number];
type Saved = { closingOpId?: string; receipts: (WasteReceipt & { currency?: string })[]; pendingCurrency?: string; pending?: WasteBody | LooseRefundBody; undo?: { ticketId: string; clientOpId: string } };
/** Adisyona bakmak için ayrılınca saklanan seçim; geri dönünce kaldığı yerden sürer. */
export type RefundDraft = { scope: string; currency?: string; rows: Row[]; amount: string; methodId: string; restock: boolean };
type Props = { refund?: boolean; draft?: RefundDraft; onSearch?(draft: RefundDraft): void; onTicket?(pick: RefundPick, draft: RefundDraft): void; timeZone?: string; scope: string; api: PosApi; settings: PosSettingsValues; online: boolean; onFatal?(err: unknown): boolean; onClose(): void };

// Oturum veya ağ hatası, önceki yazmanın sunucuya ulaşmadığı anlamına gelmez.
function rejected(err: unknown) {
  return err instanceof ApiError && classifyPosError(err) === 'other' &&
    (err.status === 400 || err.status === 403 || err.status === 409);
}

function validEntry(body: WasteBody) {
  return typeof body?.clientOpId === 'string' && !!body.clientOpId.trim() &&
    Array.isArray(body.items) && body.items.length > 0 && body.items.length <= 40 &&
    body.items.every(row => typeof row?.menuItemId === 'string' && !!row.menuItemId.trim() &&
      Number.isFinite(row.quantity) && row.quantity >= 0.001 && row.quantity <= 100 &&
      (row.unitPrice == null || (Number.isSafeInteger(row.unitPrice) && row.unitPrice >= 0 && row.unitPrice <= 100_000_000)));
}

// Sunucu tutar belirtilmezse tam iade yapar. Eksik yerel kayıtla yeniden deneme yapılmaz.
function validBody(body: WasteBody | LooseRefundBody, refund: boolean) {
  if (!validEntry(body)) return false;
  if (!refund) return !('methodId' in body);
  return 'methodId' in body && typeof body.methodId === 'string' && !!body.methodId.trim() &&
    Number.isSafeInteger(body.amount) && body.amount > 0 && body.amount <= 100_000_000 &&
    typeof body.restock === 'boolean';
}

function matchesRefund(receipt: LooseRefundReceipt, body: LooseRefundBody) {
  const payment = receipt?.payments?.[0];
  return !!receipt?.refundId && !!receipt.ticketId && Number.isSafeInteger(receipt.number) && receipt.number > 0 &&
    receipt.amount === body.amount && receipt.payments?.length === 1 && payment?.methodId === body.methodId &&
    payment.amount === body.amount && payment.status === 'SUCCESS' && receipt.restock === body.restock &&
    typeof receipt.duplicate === 'boolean';
}

function validWaste(result: WasteReceipt) {
  return typeof result?.ticketId === 'string' && !!result.ticketId.trim() &&
    Number.isSafeInteger(result.number) && result.number > 0 &&
    Number.isSafeInteger(result.amount) && result.amount >= 0 &&
    Number.isSafeInteger(result.count) && result.count > 0 &&
    typeof result.duplicate === 'boolean' && typeof result.undoUntil === 'string' &&
    Number.isFinite(Date.parse(result.undoUntil));
}

function restore(key: string, refund: boolean): Saved | null {
  const data = JSON.parse(sessionStorage.getItem(key) ?? '{"receipts":[]}') as Saved;
  if (data.undo && (refund || data.pending !== undefined ||
      typeof data.undo.clientOpId !== 'string' || !data.undo.clientOpId.trim() ||
      !data.receipts.some(r => r.ticketId === data.undo?.ticketId && validWaste(r)))) return null;
  const pending = data.pending;
  if (data.closingOpId !== undefined && (!pending || data.closingOpId !== pending.clientOpId)) return null;
  if (pending !== undefined) {
    if (!validBody(pending, refund)) return null;
    if (pending.expectedCurrency !== undefined && data.pendingCurrency !== undefined &&
        pending.expectedCurrency !== data.pendingCurrency) return null;
  }
  return { ...data, receipts: data.receipts.filter(r => r.ticketId === data.undo?.ticketId || Date.parse(r.undoUntil) > Date.now()) };
}

export function WasteDialog(props: Props) {
  return <EntryDialog key={(props.refund ? 'refund:' : 'waste:') + props.scope} {...props} />;
}

function EntryDialog({ refund = false, draft: given, onSearch, onTicket, timeZone, scope, api, settings, online, onFatal, onClose }: Props) {
  const rt = useOfflineOptional()?.rt;
  const { t } = useLanguage();
  const key = (refund ? 'pos:loose-refund:' : 'pos:waste:') + scope;
  const draft = given?.scope === scope ? given : undefined;
  const [amountText, setAmount] = useState(draft?.amount ?? '');
  const [methodId, setMethod] = useState(draft?.methodId ?? '');
  const [restock, setRestock] = useState(draft?.restock ?? false);
  const amount = parseAmount(amountText);
  const [saved, setSaved] = useState<Saved | null>(() => {
    try { return restore(key, refund); } catch { return null; }
  });
  const [data, setData] = useState<{ menu: SalePackage; ops: TerminalOps }>();
  const menuCurrency = useRef<string | undefined>(draft?.currency);
  const [reload, refresh] = useState(0);
  const [search, filter] = useState('');
  const [rows, setRows] = useState<Row[]>(draft?.rows ?? []);
  const [reason, ask] = useState(false);
  const [approval, setApproval] = useState<{ request: ApprovalRequest; body: WasteBody | LooseRefundBody }>();
  const [choice, choose] = useState<SaleItem>();
  const [price, setPrice] = useState('');
  const [unitPrice, setUnit] = useState<number>();
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  // Eski kasiyerin gecikmiş yanıtı yeni işlemi silmesin veya yeni oturumu kapatmasın.
  // Kapanan penceredeki istek aynı işlem kimliğiyle doğrulanana dek bekler.
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [notice, notify] = useState('');
  // Önceden kaydedilen iadede yöntem menüden kalkmış olabilir.
  useEffect(() => {
    if (refund && notice) void rt?.refreshDrawer();
  }, [refund, notice, rt]);
  const [confirmUndo, setUndo] = useState<string>();
  useEffect(() => {
    if (!online) return;
    let active = true;
    Promise.all([api.menu(), api.ops()]).then(([menu, ops]) => {
      if (!active) return;
      if (menuCurrency.current !== undefined && menuCurrency.current !== menu.terminal?.currency) {
        setRows([]);
        setAmount('');
        setMethod('');
        setRestock(false);
        setUnit(undefined);
        setPrice('');
        choose(undefined);
        ask(false);
        setApproval(undefined);
        fail(t('Para birimi değişti. Tutarı kontrol edip ödeme ekranını yeniden açın.', 'Currency changed. Check the amount and reopen payment.'));
      }
      menuCurrency.current = menu.terminal?.currency;
      setData({ menu, ops });
    }, e => { if (active && !onFatal?.(e)) fail(opsErrorText(e, t)); });
    return () => { active = false; };
  }, [api, online, reload, onFatal, t]);
  const currency = data?.menu.terminal?.currency;
  const pendingCurrency = saved?.pending ? saved.pendingCurrency : currency;
  const unit = currency === 'TRY' ? 'TL' : (currency ?? '—');
  const recorded = (value: number, code?: string) => code && /^[A-Z]{3}$/.test(code)
    ? fmtMoney(value, code) : numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value / 100);
  function previousRefund(number: number, amount: number, code?: string | null) {
    const known = !!code && /^[A-Z]{3}$/.test(code);
    const advice = known
      ? t('Müşterinin parayı alıp almadığını kontrol edin. Yalnızca almadıysa ödemeyi tamamlayın.', 'Check whether the customer received the refund. Complete the payout only if they have not.')
      : t('Para birimi bilinmiyor. Ödeme yapmadan önce iade raporunu ve para teslimini kontrol edin.', 'Currency unknown. Check the refund report and payment handover before paying out.');
    return t('İade kaydı bulundu.', 'Refund record found.') + ' ' + advice + ' ' +
      t('Tekrar ödeme yapmayın.', 'Do not pay twice.') + ' · #' + number + ' · ' + recorded(amount, code ?? undefined);
  }
  const groups = useMemo(() => new Map(data?.menu.optionGroups.map(g => [g.id, g])), [data]);
  const items = data?.menu.items ?? [];
  const methods = refund ? data?.menu.paymentMethods.filter(m =>
    (m.kind === 'CASH' || (['CARD', 'MEAL_CARD', 'MOBILE'].includes(m.kind) && isExternalCard(m))) && !data.ops.restrictedPaymentMethodIds?.includes(m.id)) ?? [] : [];
  const method = methods.find(m => m.id === methodId);
  const refundReady = !!method && !!amount && amount > 0 && amount <= 100_000_000;
  const pendingRefund = refund && saved?.pending && 'methodId' in saved.pending ? saved.pending : null;
  const selected = saved?.pending?.items ?? rows;
  const query = searchKey(search);
  const matches = items.filter(i => i.saleUnit !== 'LODGING' && (!query ||
    [i.name, i.code, i.barcode, ...(i.barcodes ?? [])].some(s => s && searchKey(s).includes(query))));
  const names = useMemo(() => new Map(data?.menu.optionGroups.flatMap(g => g.options.map(o => [o.id, o.name] as const))), [data]);
  function selection(row: Row) {
    const item = items.find(i => i.id === row.menuItemId);
    if (!item) return '';
    const count = (n = 1) => n > 1 ? n + ' × ' : '';
    const options = (picks: Row['options'] = []) => picks.map(o => count(o.quantity) + (names.get(o.optionId) ?? o.optionId)).join(', ');
    const parts = (row.components ?? []).map(c => {
      const slot = item.slots.find(s => s.id === c.slotId);
      const product = slot?.components.find(p => p.menuItemId === c.menuItemId);
      const extras = options(c.options);
      return (slot ? slot.name + ': ' : '') + count(c.quantity) + (product?.name ?? c.menuItemId) + (extras ? ' (' + extras + ')' : '');
    });
    return [options(row.options), ...parts].filter(Boolean).join(' · ');
  }
  const [limit, setLimit] = useState(30);
  const unavailable = t('İnternet gerekli', 'Internet required');
  const storageError = t('İşlem kaydı korunamıyor. Cihaz depolamasını kontrol edin.', 'Could not save on this device. Check free space and storage permissions.');
  const unverified = t('İade doğrulanamadı. Para vermeyin. İade raporunu kontrol edin.', 'Unverified refund. Do not pay out. Check the refund report.');
  const leaving = (): RefundDraft => ({ scope, currency, rows, amount: amountText, methodId, restock });
  const frozen = busy || !!saved?.pending || !!saved?.undo || !saved;

  // Onay PIN’i saklanmaz. Yanıt kaybolursa aynı işlem numarasıyla devam edilir.
  function persist(next: Saved) {
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
      setSaved(next);
      return true;
    } catch {
      fail(storageError);
      return false;
    }
  }
  const [closable, setClosable] = useState<string>();
  const wasteError = t('Zayi kaydı doğrulanamadı. Sonucu kontrol edin.', 'Waste entry not verified. Check the result.');
  // Sorgu yazmaz. Vazgeçme yalnız sunucu geç gelen isteği de engelleyebiliyorsa sunulur.
  async function checkEntry(close = false) {
    const pending = saved?.pending;
    if (!active.current || !online || !saved || !pending?.clientOpId || sending.current ||
        (close && closable !== pending.clientOpId)) return;
    sending.current = true;
    setBusy(true);
    setClosable(undefined);
    fail('');
    notify('');
    const invalid = refund ? unverified : wasteError;
    try {
      // Vazgeçme isteği yoldayken ekran kapanabilir. Sonucu bilinmeden yeni kayıt başlatma.
      if (close && !persist({ ...saved, closingOpId: pending.clientOpId })) return;
      const status = close ? await api.closeLooseOp(pending.clientOpId) : await api.opStatus(pending.clientOpId);
      if (!active.current) return;
      if (status.clientOpId !== pending.clientOpId || status.hidden) { fail(invalid); return; }
      if (status.applied === false && !status.ticket && !status.ticketId && !status.loose && !status.type) {
        if (status.closed === true) {
          if (persist({ receipts: saved.receipts })) {
            setRows([]); setAmount(''); setMethod(''); setRestock(false);
            notify(t('İşlem kaydedilmeden kapatıldı.', 'Operation closed without recording.'));
          }
          return;
        }
        if (!close && status.acceptsClose === true) {
          setClosable(pending.clientOpId);
          return;
        }
      }
      if (status.applied !== true || status.closed) { fail(invalid); return; }
      const receipt = status.loose;
      if (receipt) {
        if (receipt.duplicate !== true || receipt.ticketId !== status.ticketId) { fail(invalid); return; }
        if (pendingRefund && status.type === 'REFUND' && 'refundId' in receipt && matchesRefund(receipt, pendingRefund)) {
          if (!persist({ receipts: [] })) return;
          setRows([]); filter(''); setAmount(''); setRestock(false); setMethod('');
          notify(previousRefund(receipt.number, pendingRefund.amount, receipt.currency));
        } else if (!refund && status.type === 'WASTE_LINE' && 'undoUntil' in receipt && validWaste(receipt)) {
          const row = { ...receipt, currency: receipt.currency ?? undefined };
          if (!persist({ receipts: [row, ...saved.receipts.filter(r => r.ticketId !== row.ticketId)] })) return;
          setRows([]); filter('');
          notify(t('Zayi kaydedildi', 'Waste recorded') + ' · #' + row.number + ' · ' + recorded(row.amount, row.currency));
        } else fail(invalid);
        return;
      }
      if (!pendingRefund) { fail(invalid); return; }
      const ticket = status.ticket;
      const entry = ticket?.refunds?.[0];
      const part = entry?.payments?.[0];
      if (status.type !== 'REFUND' ||
          !ticket?.id || status.ticketId !== ticket.id ||
          ticket.status !== 'CANCELLED' || !Number.isSafeInteger(ticket.number) || ticket.number <= 0 ||
          ticket.refundedTotal !== pendingRefund.amount || ticket.refunds?.length !== 1 ||
          !entry?.id || entry.kind !== 'LOOSE' || entry.amount !== pendingRefund.amount ||
          !('restock' in entry) || entry.restock !== pendingRefund.restock ||
          entry.payments?.length !== 1 || !part || part.amount !== pendingRefund.amount ||
          !('methodId' in part) || part.methodId !== pendingRefund.methodId ||
          !('status' in part) || part.status !== 'SUCCESS') {
        fail(unverified);
        return;
      }
      if (!persist({ receipts: [] })) return;
      setRows([]); filter(''); setAmount(''); setRestock(false); setMethod('');
      notify(previousRefund(ticket.number, pendingRefund.amount, 'currency' in ticket && typeof ticket.currency === 'string' ? ticket.currency : undefined));
    } catch (err) {
      if (active.current && !onFatal?.(err)) fail(invalid);
    } finally {
      sending.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function send(body: WasteBody | LooseRefundBody, pin?: { membershipId: string; pin: string }) {
    if (!validBody(body, refund)) { fail(storageError); return; }
    if (!active.current || !online || !saved || sending.current || saved.undo || saved.closingOpId) return;
    sending.current = true;
    setBusy(true);
    fail('');
    notify('');
    try {
      // Özellikle bağlantı sonrası aynı rakamı başka birimde göndermeyelim.
      let current: SalePackage;
      try {
        current = await api.menu();
      } catch (err) {
        if (active.current && !onFatal?.(err)) {
          ask(false); setApproval(undefined); fail(opsErrorText(err, t));
        }
        return;
      }
      if (!active.current) return;
      if (!pendingCurrency || !/^[A-Z]{3}$/.test(pendingCurrency) || current.terminal?.currency !== pendingCurrency) {
        ask(false);
        setApproval(undefined);
        if (!saved.pending) refresh(n => n + 1);
        fail(t('Para birimi değişti veya doğrulanamadı. İşlem gönderilmedi.', 'Currency changed or could not be verified. Nothing was sent.'));
        return;
      }
      setClosable(undefined);
      if (current.terminal.acceptsExpectedCurrency === true) {
        body = { ...body, expectedCurrency: pendingCurrency };
      } else if (body.expectedCurrency !== undefined) {
        ask(false); setApproval(undefined); fail(refund ? unverified : wasteError);
        return;
      }
      if (!persist({ receipts: saved.receipts, pending: body, pendingCurrency })) { ask(false); setApproval(undefined); return; }
      ask(false);
      let result: WasteReceipt;
      try {
        if ('methodId' in body) {
          const receipt = await api.looseRefund(body, pin);
          if (!active.current) return;
          setApproval(undefined);
          if (!matchesRefund(receipt, body)) {
            fail(unverified);
            return;
          }
          // Eski sunucu kaydın birimini döndürmez. En azından yazma sırasında
          // değişen birimi yakala. Bu kontrol sunucudaki işlem kilidinin yerini tutmaz.
          const resultCurrency = receipt.currency === undefined && !body.expectedCurrency
            ? await api.menu().then(menu => menu.terminal?.currency, () => undefined)
            : receipt.currency;
          if (!active.current) return;
          if (resultCurrency !== pendingCurrency) {
            fail(unverified);
            return;
          }
          if (!persist({ receipts: [] })) return;
          setRows([]); filter(''); setAmount(''); setRestock(false); setMethod('');
          notify(receipt.duplicate
            ? previousRefund(receipt.number, receipt.amount, receipt.currency)
            : t('İade kaydedildi', 'Refund recorded') + ' · #' + receipt.number + ' · ' + fmtMoney(receipt.amount, pendingCurrency));
          return;
        }
        result = await api.waste(body, pin);
        if (!active.current) return;
      } catch (err) {
        if (!active.current) return;
        const request = approvalRequest(err);
        if (request && 'methodId' in body && (request.action !== 'REFUND' || request.amount !== body.amount)) {
          setApproval(undefined);
          fail(unverified);
          return;
        }
        // İlk açık ret yazma yapılmadığını bildirir. Daha önce sonucu kaybolmuş
        // bir isteğin yeniden reddedilmesi ilk denemenin sonucunu kanıtlamaz.
        if (request && !pin) {
          if (!(err instanceof ApiError) || err.status !== 403) { fail(opsErrorText(err, t)); return; }
          if (!saved.pending && !persist({ receipts: saved.receipts })) return;
          setApproval({ request, body });
          return;
        }
        if (err instanceof ApiError && err.status === 409 && err.code === 'POS_CURRENCY_CHANGED') {
          setApproval(undefined);
          if (!saved.pending) {
            if (!persist({ receipts: saved.receipts })) return;
            refresh(n => n + 1);
          }
          fail(t('Para birimi değişti. Kaydı kontrol edin.', 'Currency changed. Check the record.'));
          return;
        }
        if (onFatal?.(err)) { setApproval(undefined); return; }
        if (pin && (rejected(err) || (err instanceof ApiError && err.code === 'POS_PIN_LOCKED'))) {
          if (!saved.pending) persist({ receipts: saved.receipts });
          throw err;
        }
        setApproval(undefined);
        if (rejected(err)) {
          if (saved.pending) { fail(opsErrorText(err, t)); return; }
          setRows(body.items);
          if (persist({ receipts: saved.receipts })) fail(opsErrorText(err, t));
        }
        return;
      }
      setApproval(undefined);
      if (!validWaste(result) || ((body.expectedCurrency || result.currency !== undefined) && result.currency !== pendingCurrency)) {
        fail(wasteError);
        return;
      }
      if (!persist({ receipts: [{ ...result, currency: pendingCurrency }, ...saved.receipts.filter(r => r.ticketId !== result.ticketId)] })) return;
      setRows([]);
      filter('');
      notify(t('Zayi kaydedildi', 'Waste recorded') + ' · #' + result.number + ' · ' + fmtMoney(result.amount, pendingCurrency));
    } finally { sending.current = false; setBusy(false); }
  }
  async function undo(ticketId: string) {
    if (!active.current || !online || !saved || sending.current || saved.pending) return;
    const op = saved.undo ?? { ticketId, clientOpId: newOpId() };
    sending.current = true;
    setBusy(true);
    fail('');
    notify('');
    setUndo(undefined);
    try {
      if (!persist({ receipts: saved.receipts, undo: op })) return;
      const result = await api.undoWaste(op.ticketId, op.clientOpId);
      if (!active.current) return;
      const original = saved.receipts.find(r => r.ticketId === op.ticketId);
      if (!original || result?.ticketId !== original.ticketId || result.number !== original.number ||
          result.count !== original.count || typeof result.duplicate !== 'boolean') {
        fail(t('Zayinin geri alındığı doğrulanamadı.', 'Waste reversal not verified.'));
        return;
      }
      if (!persist({ receipts: saved.receipts.filter(r => r.ticketId !== op.ticketId) })) return;
      notify(t('Zayi geri alındı', 'Waste reversed'));
    } catch (err) {
      if (!active.current || onFatal?.(err)) return;
      if (rejected(err)) {
        persist({ receipts: saved.receipts });
        fail(opsErrorText(err, t));
      }
    } finally { sending.current = false; setBusy(false); }
  }
  function add(result: OptionDialogResult | SetMenuDialogResult) {
    if (!choice || frozen) return;
    const base = { menuItemId: choice.id, unitPrice };
    const added = 'units' in result && result.units
      ? result.units.map(u => ({ ...base, ...u, quantity: 1 }))
      : [{ ...base, ...result }];
    if (rows.length + added.length > 40) {
      fail(t('Bir kayıtta en çok 40 satır olabilir.', 'Up to 40 rows per entry.'));
    } else { setRows([...rows, ...added]); filter(''); fail(''); }
    choose(undefined);
  }
  const entered = parseAmount(price);
  const common = { groups, mode: 'add' as const, notePresets: [], notePlaceholder: t('Not', 'Note'), onClose: () => choose(undefined), onSubmit: add };
  return <Dialog open fullWidth maxWidth="sm" onClose={busy ? undefined : onClose} aria-labelledby="waste-title">
    <DialogTitle id="waste-title">{refund ? t('Fişsiz iade', 'Refund without receipt') : t('Zayi kaydı', 'Record waste')}</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={1.5} sx={{ '& button': { minHeight: 44 } }}>
        {refund ? <Alert severity="info">
          {t('Önce adisyonu arayın. Bulursanız iadeyi adisyondan yapın.', 'Look for the original ticket first. Refund from that ticket if found.')}
          {onSearch && <Button disabled={busy || !!saved?.pending} onClick={() => onSearch(leaving())}>{t('Adisyon ara', 'Find ticket')}</Button>}
        </Alert> : <Typography>{t('Stoktan düşer. Satışa ve mutfağa gitmez.', 'Deducted from stock. No sale or kitchen order.')}</Typography>}
        {!online && <Alert severity="warning">{unavailable}</Alert>}
        {!saved && <Alert severity="error">{storageError}{refund && ' ' + unverified}</Alert>}
        {notice && <Alert severity="success">{notice}</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        {!data && online && (error
          ? <Button onClick={() => { fail(''); refresh(n => n + 1); }}>{t('Yeniden dene', 'Retry')}</Button>
          : <Typography>{t('Yükleniyor…', 'Loading…')}</Typography>)}
        {saved?.pending && !approval && !busy && <Alert severity="warning">
          {saved.closingOpId ? t('Vazgeçme sonucu belirsiz. Para vermeyin. Kaydı sorgulayın.', 'Cancellation unconfirmed. Do not pay out. Check the record.')
            : refund ? t('İade sonucu belirsiz. Para vermeyin. Yeniden gönderirseniz kayıt yoksa iade tamamlanır.', 'Refund unconfirmed. Do not pay out. Retrying completes any missing refund.') : t('Önce zayi kaydını sorgulayın. Yeniden gönderirseniz kayıt yoksa ürün stoktan düşer.', 'Check the waste record first. Retrying deducts stock if no record exists.')}
          {pendingRefund && <Typography fontWeight={600}>
            {recorded(pendingRefund.amount, pendingCurrency)} · {data?.menu.paymentMethods.find(m => m.id === pendingRefund.methodId)?.name ?? t('Önceki yöntem', 'Previous method')}
            {' · '}{pendingRefund.restock ? t('Stoğa dönecek', 'Return to stock') : t('Stoğa dönmeyecek', 'Do not restock')}
          </Typography>}
          {!saved.closingOpId && !pendingCurrency && <Typography>{t('Eski kaydın para birimi bilinmiyor. Yeniden göndermeden önce raporu kontrol edin.', 'Previous currency unknown. Check the report before retrying.')}</Typography>}
          {pendingRefund && <Button variant="contained" disabled={!online} onClick={() => void checkEntry()}>
            {t('İade kaydını sorgula', 'Check refund record')}
          </Button>}
          {!refund && <Button variant="contained" disabled={!online} onClick={() => void checkEntry()}>
            {t('Zayi kaydını sorgula', 'Check waste record')}
          </Button>}
          {closable && closable === saved.pending.clientOpId &&
            <Button disabled={!online} onClick={() => void checkEntry(true)}>
              {t('Kaydedilmediyse vazgeç', 'Cancel if not recorded')}
            </Button>}
          {!saved.closingOpId && <Button disabled={!online || !pendingCurrency} onClick={() => void send(saved.pending!)}>{refund
            ? t('Aynı iadeyi yeniden gönder', 'Retry same refund') : t('Aynı zayiyi yeniden gönder', 'Retry same waste entry')}</Button>}
        </Alert>}
        {selected.map((r, index) => <Stack key={index} direction="row" alignItems="center" spacing={1}>
          <Typography sx={{ flex: 1 }}>{r.quantity.toLocaleString('tr-TR')}{items.find(i => i.id === r.menuItemId)?.saleUnit === 'KG' ? ' kg' : ''} × {items.find(i => i.id === r.menuItemId)?.name ?? r.menuItemId}
            <Box component="span" sx={{ display: 'block', typography: 'body2', overflowWrap: 'anywhere' }}>{selection(r)}</Box>
            {r.unitPrice != null && ' · ' + recorded(r.unitPrice, pendingCurrency)}{r.note && ' · ' + r.note}</Typography>
          <Button disabled={frozen} onClick={() => setRows(rows.filter((_, i) => i !== index))}>{t('Çıkar', 'Remove')}</Button>
        </Stack>)}
        {refund && onTicket && !!data && online && saved && !saved.pending &&
          <RefundTicketMatches api={api} items={rows} timeZone={timeZone} disabled={frozen} onTicket={pick => onTicket(pick, leaving())} />}
        {!!data && !saved?.pending && !saved?.undo && <>
          <RegisterTextField label={t('Ürün ara', 'Search products')} value={search} disabled={!online || frozen}
            onValue={v => { filter(v); setLimit(30); }} />
          <Stack sx={{ maxHeight: '32dvh', overflowY: 'auto' }}>
            {matches.slice(0, limit).map(i => <Button key={i.id} sx={{ justifyContent: 'start' }}
              disabled={!online || frozen || rows.length >= 40} onClick={() => {
                choose(i); setPrice(''); setUnit(undefined); notify(''); fail('');
              }}>{i.name}{i.code && ' · ' + i.code}</Button>)}
            {!matches.length && <Typography>{t('Ürün bulunamadı.', 'No products found.')}</Typography>}
            {matches.length > limit && <Button onClick={() => setLimit(limit + 30)}>{t('Daha fazla', 'Show more')}</Button>}
          </Stack>
        </>}
        {refund && !!data && !saved?.pending && <>
          <Typography fontWeight={600}>{t('İade yöntemi', 'Refund method')}</Typography>
          <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}>
            {methods.map(m => <Button key={m.id} variant={m === method ? 'contained' : 'outlined'} aria-pressed={m === method}
              disabled={!online || frozen} onClick={() => setMethod(m.id)}>{m.name}</Button>)}
            {!methods.length && <Alert severity="warning">{t('Uygun iade yöntemi yok.', 'No eligible refund method.')}</Alert>}
          </Stack>
          <RegisterTextField label={t('İade tutarı', 'Refund amount') + ' (' + unit + ')'} mode="decimal" value={amountText}
            disabled={!online || frozen} onValue={setAmount} />
          <Button aria-pressed={restock} variant={restock ? 'contained' : 'outlined'} disabled={!online || frozen}
            onClick={() => setRestock(!restock)}>{restock ? t('Stoğa dönecek', 'Return to stock') : t('Stoğa dönmeyecek', 'Do not restock')}</Button>
        </>}
        {saved?.receipts.map(r => <Stack key={r.ticketId} direction="row" alignItems="center" spacing={1}>
          <Typography sx={{ flex: 1 }}>#{r.number} · {recorded(r.amount, r.currency)} · {t('Son geri alma', 'Undo by')} {new Date(r.undoUntil).toLocaleTimeString()}</Typography>
          {saved.undo?.ticketId === r.ticketId
            ? <Button disabled={busy || !online} onClick={() => void undo(r.ticketId)}>{t('Geri almayı yeniden dene', 'Retry reversal')}</Button>
            : confirmUndo === r.ticketId ? <>
              <Button onClick={() => setUndo(undefined)}>{t('Vazgeç', 'Cancel')}</Button>
              <Button disabled={!online || frozen} onClick={() => void undo(r.ticketId)}>{t('Geri almayı onayla', 'Confirm reversal')}</Button>
            </> : <Button disabled={!online || frozen || Date.parse(r.undoUntil) <= Date.now()} onClick={() => setUndo(r.ticketId)}>{t('Geri al', 'Undo')}</Button>}
        </Stack>)}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button disabled={busy} onClick={onClose}>{t('Kapat', 'Close')}</Button>
      <Button variant="contained" disabled={!online || frozen || !rows.length || !data || (refund && !refundReady)} onClick={() => ask(true)}>
        {t('Sebep seç', 'Select reason')} ({selected.length})
      </Button>
    </DialogActions>
    <ItemCurrency.Provider value={currency}>
    {choice && (choice.openPrice && unitPrice === undefined
      ? <Dialog open onClose={common.onClose}>
        <DialogTitle>{choice.name}</DialogTitle>
        <DialogContent><RegisterTextField mode="decimal" label={t('Birim fiyat', 'Unit price') + ' (' + unit + ')'} value={price} onValue={setPrice} /></DialogContent>
        <DialogActions><Button onClick={common.onClose}>{t('Vazgeç', 'Cancel')}</Button>
          <Button disabled={!entered || entered > 100_000_000} onClick={() => setUnit(entered!)}>{t('Devam', 'Continue')}</Button></DialogActions>
      </Dialog>
      : choice.kind === 'SET' ? <SetMenuDialog {...common} item={choice} />
      : <OptionDialog {...common} item={unitPrice === undefined ? choice : { ...choice, price: unitPrice }} deliveryWeight={choice.saleUnit === 'KG'} />)}
    </ItemCurrency.Provider>
    {refund && reason && data && method && amount && <ReasonPrompt
      title={t('Fişsiz iadeyi onayla', 'Confirm refund without receipt')}
      subtitle={method.name + ' · ' + (restock ? t('Stoğa dönecek', 'Return to stock') : t('Stoğa dönmeyecek', 'Do not restock'))}
      reasons={reasonsFor(data.ops, 'REFUND')} blocked={!online ? unavailable : null}
      effect={{ currency, label: t('İade tutarı', 'Refund amount'), amount }} danger
      confirmLabel={t('İadeyi kaydet', 'Record refund')} onClose={() => ask(false)}
      onSubmit={r => send({ clientOpId: newOpId(), items: rows, reason: r.reason, reasonNote: r.note, methodId, amount, restock })} />}
    {!refund && reason && data && <ReasonDialog title={t('Zayi sebebi', 'Waste reason')} modes={[{ kind: 'WASTE', label: t('Zayi', 'Waste') }]}
      reasons={data.ops.reasons} settings={settings} effect={() => null} blocked={!online ? unavailable : null}
      danger={() => true} confirmLabel={() => t('Zayi kaydet', 'Record waste')}
      onClose={() => ask(false)} onSubmit={r => send({ clientOpId: newOpId(), items: rows, reason: r.reason ?? undefined, reasonNote: r.note })} />}
    {approval && saved && <ApprovalDialog currency={pendingCurrency} request={approval.request} loadApprovers={() => api.approvers(refund ? 'REFUND' : 'WASTE')}
      onSubmit={pin => send(approval.body, pin)} onClose={() => {
        if (sending.current) return;
        if (!saved.pending) setRows(approval.body.items);
        setApproval(undefined);
      }} />}
  </Dialog>;
}
