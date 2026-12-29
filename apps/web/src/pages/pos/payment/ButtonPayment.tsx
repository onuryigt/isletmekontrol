import { useDiscountDetails, type DiscountDetails } from '../DiscountDetails';
import type { OpsDiscount } from '../../../lib/posTicketOps';
import { serviceChangeMatches } from './discountService';
import { ReasonDialog, type ReasonResult } from '../ReasonDialog';
import { approvalHint, approvalRequest, errorCode, reasonError, percentText } from '../../../lib/posTicketOps';
import { useApproval } from './useApproval';
import { UserError } from '../../../lib/userError';
import { ApiError } from '../../../api/client';
import { Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PayButton } from '../../../lib/posFloor';
import type { Ticket, TicketCommand } from '../../../lib/pos';
import { fmtMoney } from '../../../lib/format';
import { PaymentDialog, type PayConfirm } from '../PaymentDialog';
import { useLanguage } from '../terminalLanguage';
import { categoryTicketMatches } from '../categoryDiscount';
import { ticketDiscountMatches } from './ticketDiscountCheck';
import { cashRoom } from './cashRoom';
import { TerminalWait } from './TerminalWait';
import { buttonMethod, isExternalCard, type Method, payErrorText } from './paymentModel';
import { payButtonRun } from './payButtonRun';
import { paymentDevice } from './paymentDevice';
import type { PaymentDeps } from './usePayments';

export type Destination = 'TABLES' | 'PIN' | 'QUICK';
export type ButtonReceipt = { ticket: Ticket; paymentId?: string | null; queued?: boolean };
export type ButtonChoice = { button: PayButton; method: Method; ticket: Ticket; currency?: string; cashier?: string };
type Question = { text: string; discount?: OpsDiscount; resolve(ok: DiscountDetails | false): void };
type Confirmation = { requireNote: boolean; initialTendered?: number; initialNote?: string; ticket: Ticket; resolve(confirm: PayConfirm | null): void };

// Sıfır tutarlı bir servis tanımı hâlâ kaldırma onayı gerektirir.
function noServiceCharge(ticket: Ticket) {
  return ticket.serviceCharge === null && ticket.serviceChargeTotal === 0;
}

function serviceApplied(ticket: Ticket | null | undefined, approved: { type: string; value: number }) {
  const charge = ticket?.serviceCharge;
  return !!charge && !ticket.serviceChargeRemoved && !charge.guestCountMissing &&
    charge.type === approved.type && charge.value === approved.value &&
    Number.isSafeInteger(charge.amount) && charge.amount >= 0 && charge.amount === ticket.serviceChargeTotal;
}

export function ButtonPayment({ choice, deps, valid, submit, done, cardWarning, openDrawer }: {
  cardWarning: string;
  openDrawer?: () => void;
  choice: ButtonChoice;
  deps: PaymentDeps;
  valid(ticket: Ticket): boolean;
  submit(ticket: Ticket, confirm: PayConfirm, current: () => boolean, note?: string): Promise<ButtonReceipt | null>;
  done(receipt: ButtonReceipt | null, go?: Destination): void;
}) {
  const { t } = useLanguage();
  const [question, setQuestion] = useState<Question>();
  const { fields, details, missing } = useDiscountDetails(question?.discount, deps.api.discountStaff);
  const [removal, setRemoval] = useState<{
    ticket: Ticket; amount: number; submit(reason: ReasonResult): Promise<void>; close(): void;
  }>();
  const promptShown = useRef(false);
  const [prompt, setPrompt] = useState<Confirmation>();
  const [terminal, setTerminal] = useState<{
    ticket: Ticket; id: string; finish(result: Ticket | null): void;
  }>();
  const latest = useRef({ deps, valid, submit, done });
  latest.current = { deps, valid, submit, done };
  const { button, method, ticket, cashier, currency } = choice;
  const approval = useApproval(deps.api, deps.online, currency);
  const external = isExternalCard(method);
  // İkinci kasa henüz ana kasadan yanıt almamışsa doğrudan kart onayına geçilmez.
  const holdRoute = (d: PaymentDeps) => d.queue?.onlineHold ? 'online' : d.queue?.shared ? 'shared' : d.queue?.cardCheckPending ? 'waiting' : 'direct';
  const initialHold = useRef(holdRoute(deps));
  const active = useRef(false);
  const checkRender = useRef<(() => void) | undefined>(undefined);
  // Bağlantı geri gelse bile önceki onayla cihaz işlemlerine devam etme.
  const interrupted = useRef(false);
  const cancel = useRef<(() => void) | undefined>(undefined);
  const current = () => {
    const d = latest.current.deps;
    return active.current && !interrupted.current && d.cashierId === cashier && d.currency === currency && d.server?.id === ticket.id &&
      d.online && !d.queue?.active && !d.queue?.hubCash && d.payAllowed && !d.readOnly &&
      (method.kind === 'CASH' || !d.hubOutdated) && (!external || initialHold.current === holdRoute(d)) &&
      d.methods.some(m => m.id === method.id && m.kind === method.kind && m.terminalType === method.terminalType &&
        buttonMethod(m, button.steps.some(s => s.type === 'DRAWER')) && isExternalCard(m) === external) &&
      d.settings?.payButtons?.some(b => JSON.stringify(b) === JSON.stringify(button)) === true;
  };
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; cancel.current?.(); };
  }, []);
  useLayoutEffect(() => {
    if (!current()) interrupted.current = true;
    checkRender.current?.();
    if (prompt) promptShown.current = true;
    if (interrupted.current || (prompt && !valid(prompt.ticket))) cancel.current?.();
    if (removal && !deps.busy && !valid(removal.ticket)) removal.close();
  });
  useEffect(() => {
    let disposed = false;
    let receipt: ButtonReceipt | null = null;
    let go: Destination | undefined;
    let changed = false;
    let sentToTerminal = false;
    const unverified = new Error(cardWarning);
    const ask = (text: string, discount?: OpsDiscount) => new Promise<DiscountDetails | false>(resolve => {
      cancel.current = () => resolve(false);
      setQuestion({ text, discount, resolve });
    });
    // Komut yanıtı, güncel adisyon ekrana işlenmeden önce gelebilir.
    const waitForTicket = (next: Ticket) => new Promise<boolean>(resolve => {
      const finish = (ok: boolean) => {
        clearTimeout(timer);
        checkRender.current = undefined;
        cancel.current = undefined;
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), 5000);
      cancel.current = () => finish(false);
      checkRender.current = () => {
        const { deps: now, valid } = latest.current;
        if (disposed || !current() || now.server?.id !== next.id) return finish(false);
        if (!now.busy && now.server.version >= next.version) finish(valid(next));
      };
      checkRender.current();
    });
    const run = payButtonRun(button, ticket, {
      current: () => !disposed && current(),
      async before(step, opened) {
        const ops = latest.current.deps.ops;
        const discount = step.type === 'DISCOUNT' ? ops?.discounts.find(x => x.id === step.discountId) : null;
        if (step.type === 'DISCOUNT' && (!ops?.can.discount || !discount || discount.archived || discount.active === false ||
            (discount.categoryRates?.length && discount.maxAmount != null && !ops.discountRateCap) ||
            discount.scope === 'LINE' || discount.noteRequired || discount.restricted)) {
          throw new UserError(t('İndirim için adisyon işlemlerini kullanın.', 'Use ticket actions for this discount.'));
        }
        // Eski sunucu tanım kimliğini vermezse aynı adlı iki indirimi
        // ayırt edemeyiz. Kısayolun sessizce ödemeye geçmesini önle.
        const ambiguous = (ticket: Ticket) => !!discount &&
          latest.current.deps.ops?.discounts.some(other => other.id !== discount.id && other.name === discount.name) &&
          [ticket.discount, ...(ticket.discounts ?? []), ...ticket.lines.map(line => line.discount)]
            .some(applied => applied?.discountId === undefined && applied?.name === discount.name);
        if (ambiguous(opened)) {
          throw new UserError(t('İndirim için adisyon işlemlerini kullanın.', 'Use ticket actions for this discount.'));
        }
        if (discount && (opened.discount || opened.discounts?.length)) {
          if (ticketDiscountMatches(opened, discount) && latest.current.valid(opened)) {
            if (discount.staffRequired || discount.referenceRequired) throw new UserError(t('İndirim uygulandı. Ödeme türünü seçin.', 'Discount applied. Choose a payment method.'));
            return opened;
          }
          throw new UserError(t('İndirim için adisyon işlemlerini kullanın.', 'Use ticket actions for this discount.'));
        }
        if (discount && categoryTicketMatches(latest.current.deps.discountMenu, opened, discount) &&
            latest.current.valid(opened)) {
          if (discount.staffRequired || discount.referenceRequired) throw new UserError(t('İndirim uygulandı. Ödeme türünü seçin.', 'Discount applied. Choose a payment method.'));
          return opened;
        }
        if (step.type === 'SERVICE_CHARGE' && step.action === 'REMOVE' && noServiceCharge(opened) &&
            !opened.needsGuestCount && latest.current.valid(opened)) return opened;
        if (step.type === 'SERVICE_CHARGE' && (!ops || ops.policy.serviceChargeType === 'NONE' || opened.needsGuestCount)) {
          throw new UserError(t('Servis ücreti ayarlarını kontrol edin.', 'Check service charge settings.'));
        }
        const service = step.type === 'SERVICE_CHARGE' && step.action === 'APPLY' && ops
          ? { type: ops.policy.serviceChargeType, value: ops.policy.serviceChargeValue } : null;
        if (service && (!Number.isSafeInteger(service.value) || service.value <= 0)) {
          throw new UserError(t('Servis ücreti ayarlarını kontrol edin.', 'Check service charge settings.'));
        }
        const fee = !service ? '' : service.type === 'PERCENT' ? percentText(service.value)
          : service.type === 'PER_GUEST' ? t('Kişi başı ücret', 'Fee per guest') + ' ' + fmtMoney(service.value, currency)
          : fmtMoney(service.value, currency);
        const text = step.type === 'CONFIRM' ? step.text : step.type === 'DISCOUNT'
          ? t('İndirim uygula', 'Apply discount') + ' · ' + discount?.name
          : service ? t('Servis ücretini uygula', 'Apply service charge') + ' · ' + fee : t('Servis ücretini kaldır', 'Remove service charge');
        const confirmedDiscount = discount && JSON.stringify(discount);
        const removing = step.type === 'SERVICE_CHARGE' && step.action === 'REMOVE';
        const accepted = removing ? {} : await ask(service ? text + ' · ' + t('Kalan', 'Remaining') : text, discount ?? undefined);
        if (disposed) return null;
        setQuestion(undefined);
        if (!accepted || !current() || !latest.current.valid(opened)) return null;
        if (service) {
          const policy = latest.current.deps.ops?.policy;
          if (policy?.serviceChargeType !== service.type || policy.serviceChargeValue !== service.value) {
            throw new UserError(t('Servis ücreti ayarlarını kontrol edin.', 'Check service charge settings.'));
          }
        }
        if (step.type === 'CONFIRM') return opened;
        if (step.type === 'DISCOUNT') {
          // Onay penceresi açıkken yetki veya tanım yenilenmiş olabilir.
          const now = latest.current.deps.ops;
          const currentDiscount = now?.discounts.find(d => d.id === step.discountId);
          if (!now?.can.discount || !currentDiscount ||
              (currentDiscount.categoryRates?.length && currentDiscount.maxAmount != null && !now.discountRateCap) ||
              JSON.stringify(currentDiscount) !== confirmedDiscount) {
            throw new UserError(t('İndirim için adisyon işlemlerini kullanın.', 'Use ticket actions for this discount.'));
          }
        }
        const sameService = () => {
          const now = latest.current.deps;
          return !!now.ops && now.ops.policy.serviceChargeType !== 'NONE' &&
            now.server?.serviceChargeTotal === opened.serviceChargeTotal &&
            now.server?.serviceCharge?.amount === opened.serviceCharge?.amount;
        };
        const execute = async (cmd: Extract<TicketCommand, { type: 'DISCOUNT' | 'SERVICE_CHARGE' }>) => {
          try {
            return await latest.current.deps.run(cmd);
          } catch (err) {
            const req = approvalRequest(err);
            if (req?.action !== 'DISCOUNT' || (cmd.type !== 'DISCOUNT' && cmd.serviceCharge !== 'REMOVE')) throw err;
            if (latest.current.deps.busy && !await waitForTicket(opened)) return null;
            const valid = () => {
              const ops = latest.current.deps.ops;
              if (disposed || !current() || !latest.current.valid(opened)) return false;
              if (cmd.type === 'SERVICE_CHARGE') return sameService();
              return !!ops?.can.discount && JSON.stringify(ops.discounts.find(d => d.id === cmd.discountId)) === confirmedDiscount;
            };
            // Onaylı komut sürerken kendi meşgul durumumuz pencereyi düşürmesin.
            let sending = false;
            return await approval.run(async input => {
              if (!input || !valid()) throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
              sending = true;
              try {
                return await latest.current.deps.run({ ...cmd, approval: {
                  ...input, ...(req.requestedAt ? { requestedAt: req.requestedAt } : {}),
                } });
              } finally {
                sending = false;
              }
            }, text, req, {
              ticket: opened, cmd, valid: () => sending || valid(),
              sent: () => latest.current.deps.notify({ severity: 'info', text: t('Talep gönderildi. Sonucu Onaylar bölümünde izleyebilirsiniz.', 'Request sent. Track it in Approvals.') }),
            });
          }
        };
        let result: Ticket | null;
        if (removing) {
          const amount = opened.serviceChargeTotal ?? opened.serviceCharge?.amount;
          if (amount == null || !Number.isSafeInteger(amount) || amount < 0 || !opened.serviceCharge ||
              opened.serviceCharge.amount !== amount) throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
          result = await new Promise<Ticket | null>((resolve, reject) => {
            let sending = false;
            const close = () => { if (!sending) resolve(null); };
            cancel.current = close;
            setRemoval({ ticket: opened, amount, close, submit: async ({ reason, note }) => {
              if (sending || !reason) return;
              if (disposed || !current() || !latest.current.valid(opened) || !sameService()) return close();
              sending = true;
              try {
                resolve(await execute({ type: 'SERVICE_CHARGE', serviceCharge: 'REMOVE', reason, ...(note ? { reasonNote: note } : {}) }));
              } catch (err) {
                // İşletmenin sebep listesi veya açıklama zorunluluğu yenilenmiş olabilir.
                if (reasonError(err) || errorCode(err) === 'NOTE_REQUIRED') throw err;
                reject(err);
              } finally {
                sending = false;
              }
            } });
          });
          if (disposed) return null;
          setRemoval(undefined);
          cancel.current = undefined;
          if (!result) return null;
        } else {
          result = await execute(step.type === 'DISCOUNT'
            ? { type: 'DISCOUNT', discountId: step.discountId, ...accepted }
            : { type: 'SERVICE_CHARGE', serviceCharge: step.action });
          if (!result) return null;
        }
        if (step.type === 'SERVICE_CHARGE' && !serviceChangeMatches(opened, result, removing)) {
          throw new UserError(t('Adisyon değişti. Önceki adımları kontrol edin.', 'Ticket changed. Review completed steps.'));
        }
        if (discount && (ambiguous(result) || !(discount.categoryRates?.length
          ? categoryTicketMatches(latest.current.deps.discountMenu, result, discount, opened)
          : ticketDiscountMatches(result, discount, opened)))) {
          throw new UserError(t('Adisyon değişti. Önceki adımları kontrol edin.', 'Ticket changed. Review completed steps.'));
        }
        // Önceden uygulanmış indirim yukarıda komut göndermeden döner.
        // Yeni bir indirim veya servis komutu ise adisyon sürümünü ilerletir.
        if (!result || result.id !== opened.id || !Number.isSafeInteger(result.version) || result.version <= opened.version ||
            (removing && !noServiceCharge(result)) ||
            (service && !serviceApplied(result, service))) {
          throw new UserError(t('Adisyon değişti. Önceki adımları kontrol edin.', 'Ticket changed. Review completed steps.'));
        }
        changed = true;
        if (!await waitForTicket(result)) throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
        if (step.type === 'SERVICE_CHARGE') {
          const shown = latest.current.deps.server;
          if (!shown || shown.total !== result.total || !serviceChangeMatches(opened, shown, removing)) {
            throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
          }
        }
        if (discount?.categoryRates?.length) {
          const { server: shown, discountMenu } = latest.current.deps;
          if (!shown || ambiguous(shown) || shown.total !== result.total || !categoryTicketMatches(discountMenu, shown, discount, opened)) {
            throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
          }
        } else if (discount) {
          const shown = latest.current.deps.server;
          if (!shown || ambiguous(shown) || shown.total !== result.total || !ticketDiscountMatches(shown, discount, opened) || (shown.discounts?.[0] ?? shown.discount)?.amount !== (result.discounts?.[0] ?? result.discount)?.amount) {
            throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
          }
        }
        const displayed = latest.current.deps.server;
        if (service && (!serviceApplied(displayed, service) || displayed?.serviceChargeTotal !== result.serviceChargeTotal)) {
          throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
        }
        return result;
      },
      async pay(step, opened) {
        const d = latest.current.deps;
        const reserve = external && holdRoute(d) !== 'direct';
        const amount = opened.total - opened.paidTotal;
        if (external && (!d.runPay || (reserve && (!d.prepareExternal || !d.cancelExternal)))) {
          throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
        }
        if (reserve) await d.prepareExternal!(method.id, amount, opened, { mode: 'FULL', tip: 0 });
        promptShown.current = false;
        let declined = false;
        let result: ButtonReceipt | null;
        let tendered: number | undefined;
        try {
          if (disposed || !current() || !latest.current.valid(opened)) throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
          // Yalnız ilk karar geçerli. Kesinti (undefined) açık vazgeçiş (null) sayılmaz.
          const collect = async (requireNote: boolean) => {
            const confirm = await new Promise<PayConfirm | null | undefined>(resolve => {
              cancel.current = () => resolve(undefined);
              setPrompt({ ticket: opened, requireNote, initialTendered: tendered, initialNote: requireNote ? undefined : step.note, resolve });
            });
            declined = confirm === null;
            if (disposed || declined) return null;
            sentToTerminal = method.kind !== 'CASH';
            if (!confirm || !current() || !latest.current.valid(opened)) throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
            cancel.current = undefined;
            setPrompt(undefined);
            if (method.kind === 'CASH') tendered = confirm.tendered;
            return latest.current.submit(opened, confirm, () => !disposed && current(), step.note);
          };
          try {
            result = await collect(false);
          } catch (err) {
            // Kesin ret sonrası yalnız PAY için yeniden onay iste. Haricen çekilen tutarı tekrarlama.
            if (external || disposed || !(err instanceof ApiError) || err.status !== 400 ||
                err.code !== 'POS_PAY_NOTE_REQUIRED' || !current() || !latest.current.valid(opened)) throw err;
            sentToTerminal = false;
            result = await collect(true);
          }
        } finally {
          // Pencereyi gören kasiyer çekim yapmış olabilir. Yalnız açık vazgeçiş ayırmayı kaldırır.
          if (reserve) d.cancelExternal!(promptShown.current && !declined);
        }
        if (result) {
          const id = result.paymentId;
          const rows = result.ticket.payments.filter(p => p.id === id);
          const row = rows[0];
          if (!id || result.queued || rows.length !== 1 || row.paymentMethodId !== method.id ||
              row.kind !== method.kind || row.amount !== amount || (row.tip ?? 0) !== 0 ||
              opened.payments.some(p => p.id === id)) throw unverified;
          if (method.kind === 'CASH') {
            if (tendered == null || row.tendered !== tendered || row.change !== tendered - amount) {
              throw unverified;
            }
          } else if (disposed || !current()) throw new Error(cardWarning);
          else if (row.status === 'PENDING' || row.status === 'FAILED') {
            if (external) throw new Error(cardWarning);
            const completed = await new Promise<Ticket | null>((resolve, reject) => {
              cancel.current = () => reject(new Error(cardWarning));
              setTerminal({ ticket: result.ticket, id, finish: resolve });
            });
            cancel.current = undefined;
            if (disposed) return null;
            setTerminal(undefined);
            if (!completed) return null;
            const matches = completed.payments.filter(p => p.id === id);
            const paid = matches[0];
            if (!current() || completed.id !== opened.id || completed.version < result.ticket.version ||
                matches.length !== 1 || paid.kind !== method.kind || paid.paymentMethodId !== method.id || paid.status !== 'SUCCESS' ||
                paid.amount !== amount || (paid.tip ?? 0) !== 0) throw new Error(cardWarning);
            receipt = { ticket: completed, paymentId: id };
            return receipt;
          }
        }
        receipt = result;
        return receipt;
      },
      async after(step, ticketId, paymentId) {
        if (step.type === 'GO') { go = step.to; return true; }
        return paymentDevice(latest.current.deps.api, step.type, { ticketId, paymentId, paymentMethodId: method.id }, t, false, () => !disposed && current());
      },
    });
    async function start() {
      let message = '';
      try {
        const drawer = latest.current.deps.api.drawer;
        if (drawer && !(await drawer.get<{ open: boolean }>('/drawers/status')).open) {
          if (disposed || !current()) return;
          latest.current.deps.onDrawerStatus?.(false);
          if (openDrawer) return openDrawer();
          throw new UserError(t('Kasa kapalı.', 'Register closed.'));
        }
        if (disposed) return;
        if (!current() || !latest.current.valid(ticket)) throw new UserError(t('Adisyon değişti.', 'Ticket changed.'));
        const result = await run();
        if (result === 'invalid' || result === 'changed') message = t('Adisyon değişti.', 'Ticket changed.');
        if (result === 'unverified' && receipt) {
          receipt = null;
          message = cardWarning;
        }
        if (receipt && (result !== 'done' || !current())) message = t('Ödemeyi tekrar almayın. Fişi ve çekmeceyi kontrol edin.', 'Do not collect again. Check the receipt and drawer.');
      } catch (err) {
        message = receipt ? t('Ödemeyi tekrar almayın. Fişi ve çekmeceyi kontrol edin.', 'Do not collect again. Check the receipt and drawer.') : sentToTerminal || err === unverified ? cardWarning : err instanceof UserError ? err.message : payErrorText(err, t);
      } finally {
        if (!disposed && active.current) {
          if (changed && !receipt) message += ' ' + t('Adisyon değişti. Önceki adımları kontrol edin.', 'Ticket changed. Review completed steps.');
          latest.current.done(receipt, message ? undefined : go);
          if (message) latest.current.deps.notify({ severity: 'warning', text: message, sticky: true });
        }
      }
    }
    // İlk bağlanmada denetim kipinin temizlediği kopya istek göndermesin.
    void Promise.resolve().then(() => { if (!disposed) void start(); });
    return () => { disposed = true; cancel.current?.(); };
  }, [choice]);
  if (approval.layer) return approval.layer;
  if (removal) {
    const title = t('Servis ücretini kaldır', 'Remove service charge');
    return <ReasonDialog title={title} subtitle={button.name}
      modes={[{ kind: 'DISCOUNT', label: t('Servis ücreti', 'Service charge') }]}
      reasons={deps.ops?.reasons ?? {}} settings={deps.settings ?? undefined} ticketNote={removal.ticket.ticketNote}
      effect={() => ({ label: t('Kaldırılacak servis ücreti', 'Service charge to remove'), amount: removal.amount })}
      confirmLabel={() => title + ' · ' + fmtMoney(removal.amount, currency)}
      approvalHint={() => approvalHint(deps.ops, 'DISCOUNT', removal.amount, undefined, currency)}
      onSubmit={removal.submit} onClose={removal.close} />;
  }
  if (terminal) {
    const server = deps.server;
    const seen = server?.id === terminal.ticket.id && server.version >= terminal.ticket.version ? server : terminal.ticket;
    return <TerminalWait currency={currency} api={deps.api} ticket={seen} paymentId={terminal.id}
      onTicket={updated => {
        const latestTicket = latest.current.deps.server;
        if (current() && updated.id === ticket.id && latestTicket && updated.version >= latestTicket.version &&
            updated.payments.some(p => p.id === terminal.id)) latest.current.deps.adopt(updated);
      }}
      onDone={terminal.finish}
      onClose={() => cancel.current?.()}
      onOther={() => terminal.finish(null)} />;
  }
  if (prompt) {
    const amount = prompt.ticket.total - prompt.ticket.paidTotal;
    return <PaymentDialog currency={currency} key={prompt.requireNote ? 'note' : 'initial'} cashRoom={cashRoom(prompt.ticket, deps.ops?.cashLimit, deps.online)}
      step={{ ticket: prompt.ticket, fullPaymentOnly: true, initialNote: prompt.initialNote, initialTendered: prompt.initialTendered, requireNote: prompt.requireNote, reserved: external, method, mode: 'FULL', amount, remaining: amount, tip: 0, confirm: true }}
      onClose={() => prompt.resolve(null)} onConfirm={async value => {
        if (value.amount !== amount || value.mode !== 'FULL') throw new UserError(t('Tam tutarı girin.', 'Enter the full amount.'));
        prompt.resolve(value);
      }} />;
  }
  if (!question) return <Dialog open slotProps={{ paper: { 'aria-label': button.name } }}>
    <DialogContent role="status"><CircularProgress size={24} /> {button.name}</DialogContent>
  </Dialog>;
  return <Dialog open fullWidth maxWidth="xs" onClose={() => question.resolve(false)} aria-labelledby="button-confirm">
    <DialogTitle id="button-confirm">{button.name}</DialogTitle>
    <DialogContent>{question.text} · {fmtMoney((deps.server?.total ?? 0) - (deps.server?.paidTotal ?? 0), currency)}<div style={{ display: "grid", gap: 16, marginTop: 16 }}>{fields}</div></DialogContent>
    <DialogActions data-payment-answer="">
      <Button sx={{ minHeight: 48 }} onClick={() => question.resolve(false)}>{t('Vazgeç', 'Cancel')}</Button>
      <Button sx={{ minHeight: 48 }} variant="contained" disabled={missing} onClick={() => question.resolve(details)}>{t('Devam et', 'Continue')}</Button>
    </DialogActions>
  </Dialog>;
}
