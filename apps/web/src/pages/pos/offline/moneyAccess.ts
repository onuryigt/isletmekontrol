import type { Ticket, TicketCommand } from '../../../lib/pos';
import { cappedDiscount } from '../../../lib/posPricing/pricing';
import { approvalHint, lineShare, type TerminalOps, ticketDiscountBase } from '../../../lib/posTicketOps';
import { stackedDiscount } from '../ticketPricing';
import type { TicketView } from '../ticketModel';
import { type DiscountRule, isMoneyCommand, isMoneyType, type MoneyCommand } from './moneyOps';
import { dailyLimitReason, type UsageScope } from './opsUsage';
import { type OutboxEntry, tmpOwner } from './outbox';

/** İşlem bu kasada açık mı. İkinci kasa yalnız bu işlemleri tanıyan ve yanıt veren ana kasa üzerinden yapar: herkes aynı tutarı görür. */
export function moneyRoute({ ops, hub, enabled }: {
  ops: TerminalOps | null; hub: { role: string; shellCode?: unknown; route?: unknown; light?: unknown; moneyOps?: true }; enabled: boolean;
}): 'local' | 'hub' | null {
  if (!enabled || ops?.offlineOps?.allowed !== true || !ops.can || !Array.isArray(ops.rules) || !Array.isArray(ops.discounts)) return null;
  if (hub.shellCode) return null;
  if (hub.role === 'none' || hub.role === 'hub') return 'local';
  return hub.role === 'client' && hub.route === 'hub' && hub.light === 'green' && hub.moneyOps === true ? 'hub' : null;
}

/** Bölünmüş ikram parçası sunucuda yeni kimlik alacak: o zamana kadar üzerinde işlem yapılamaz. */
export function waitingPiece(lineId: string | undefined, entries: readonly Pick<OutboxEntry, 'opId' | 'cmd'>[]) {
  const owner = tmpOwner(lineId ?? '');
  return !!owner && entries.some(e => e.opId === owner && isMoneyCommand(e.cmd));
}
export const WAITING_PIECE_TEXT = 'Bu ikram henüz gönderilmedi. Değişiklik bağlantı gelince yapılır.';

export interface MoneyContext {
  ops: TerminalOps;
  view: TicketView;
  /** Bu adisyonun kuyruktaki kayıtları. */
  entries: readonly Pick<OutboxEntry, 'opId' | 'cmd' | 'state'>[];
  scope: UsageScope;
  currency?: string;
  now?: number;
  /** Komut uygulanınca görünecek adisyon. */
  preview(cmd: MoneyCommand, rule?: DiscountRule): TicketView | null;
}

type Prepared = { cmd: MoneyCommand; rule?: DiscountRule } | { reason: string };
const no = (reason: string): Prepared => ({ reason });

function discountOf(cmd: Extract<TicketCommand, { type: 'DISCOUNT' }>, ops: TerminalOps, forLine: boolean): DiscountRule | string {
  if ('discountStaffId' in cmd && cmd.discountStaffId || cmd.discountReference) return 'Bu indirim internet ister.';
  if (!cmd.discountId) {
    if (!cmd.discountType || !cmd.discountValue) return 'İndirim türünü ve değerini girin.';
    if (ops.policy?.onlyDefinedDiscounts) return 'Yalnız tanımlı indirimler uygulanabilir.';
    return { type: cmd.discountType, value: cmd.discountValue, maxAmount: null, name: null };
  }
  const d = ops.discounts.find(x => x.id === cmd.discountId);
  if (!d || d.active === false || d.archived) return 'Bu indirim artık kullanılmıyor.';
  if (d.restricted) return 'Bu indirim türü rolünüze kapalı: yönetici onayı gerekir.';
  if (d.staffRequired || d.referenceRequired || d.categoryRates?.length) return 'Bu indirim internet ister.';
  if ((d.scope === 'LINE' && !forLine) || (d.scope === 'TICKET' && forLine)) return 'Bu indirim burada kullanılamaz.';
  return { type: d.type, value: d.value, maxAmount: d.maxAmount ?? null, name: d.name };
}

type Quote = { amount: number; base: number; quantity?: number } | { reason: string };

/** İşlemin tutarı ya da neden yapılamayacağı. Kasa ve ana kasa aynı hesabı kullanır.
 * `rule`: tanımlı indirimin kuralı (elle girilende komuttan okunur). */
export function quoteMoney(cmd: MoneyCommand, view: Ticket, entries: MoneyContext['entries'], rule?: DiscountRule): Quote {
  const no = (reason: string): Quote => ({ reason });
  if (view.status !== 'OPEN') return no('Adisyon kapalı.');
  if (entries.some(e => e.state === 'conflict')) return no('Önce bu adisyonun eşitleme sorununu çözün.');
  if (view.paidTotal > 0 || (view.pendingTotal ?? 0) > 0 || view.payingAt || entries.some(e => e.cmd?.type === 'PAY')) {
    return no('Bu adisyonda ödeme var ya da alınıyor. İşlem internet gelince yapılır.');
  }
  if (view.localPriceIssue) return no('Hesap tutarı bu kasada kesin değil. İşlem internet gelince yapılır.');
  const line = cmd.lineId ? view.lines.find(l => l.id === cmd.lineId) : undefined;
  if (cmd.type !== 'DISCOUNT' || cmd.lineId) {
    if (!line) return no('Kalem bulunamadı. Adisyonu yeniden açın.');
    if (waitingPiece(line.id, entries)) return no(WAITING_PIECE_TEXT);
    if ((line as { packageGrantId?: string | null }).packageGrantId) return no('Paketten düşülen üründe bu işlem internet ister.');
  }
  if (cmd.type === 'DISCOUNT') {
    if (view.promoTotal || view.lines.some(l => l.promo) || view.selectedPromotionIds?.length || view.hubManualPromotion) return no('Kampanyalı hesapta elle indirim internet ister.');
    if (line?.treat) return no('İkram kaleme indirim yapılamaz.');
    if (cmd.addDiscount || stackedDiscount(view) || (line ? line.discount : view.discount)) return no('Var olan indirim internet gelince değiştirilir.');
    const picked = cmd.discountId ? rule : cmd.discountType && cmd.discountValue ? { type: cmd.discountType, value: cmd.discountValue, maxAmount: null } : undefined;
    if (!picked) return no('İndirim türünü ve değerini girin.');
    const base = line ? line.displayTotal ?? line.total : ticketDiscountBase(view);
    if (picked.type === 'AMOUNT' && picked.value > base) return no('İndirim tutarı toplamı aşamaz.');
    const amount = cappedDiscount(base, picked.type, picked.value, picked.maxAmount ?? null).amount;
    return amount > 0 ? { amount, base } : no('İndirim tutarı sıfır.');
  }
  const quantity = cmd.quantity ?? line!.quantity;
  if (!(quantity > 0) || quantity > line!.quantity) return no('Adet geçersiz.');
  if (cmd.type === 'TREAT' && line!.treat) return no('Bu kalem zaten ikram.');
  if (cmd.type === 'VOID_LINE' && !line!.sent) return no('Bu ürün henüz gönderilmedi. "Çıkar" ile kaldırın.');
  const partial = quantity < line!.quantity;
  if (partial && !line!.sent) return no('Ürünün bir kısmı için önce mutfağa gönderin ya da tamamını seçin.');
  if (partial && line!.discount) return no('İndirimli ürünün bir kısmı bölünemez. Tamamını seçin.');
  return { amount: lineShare(line!, quantity), base: line!.displayTotal ?? line!.total, quantity };
}

/** Komutu kuyruğa yazılacak hale getirir ya da neden yazılamayacağını söyler.
 * Yetki, sınır ve kural ekranda önceden sınanır; son kararı dönüşte sunucu verir. */
export function prepareMoney(cmd: TicketCommand, c: MoneyContext): Prepared {
  const { ops, view, entries } = c;
  const now = c.now ?? Date.now();
  if (!isMoneyType(cmd.type) || ('lineIds' in cmd && cmd.lineIds)) return no('Bu işlem internet ister.');
  const money = cmd as MoneyCommand;
  let rule: DiscountRule | undefined;
  if (money.type === 'DISCOUNT') {
    const picked = discountOf(money, ops, !!money.lineId);
    if (typeof picked === 'string') return no(picked);
    if (money.discountId) rule = picked;
  }
  const quote = quoteMoney(money, view, entries, rule);
  if ('reason' in quote) return quote;
  const { amount, base, quantity } = quote;
  let hint: string | null;
  if (money.type === 'DISCOUNT') hint = approvalHint(ops, 'DISCOUNT', amount, Math.ceil((amount * 100) / base - 1e-9), c.currency);
  else {
    const action = money.type === 'TREAT' ? 'TREAT' : money.type === 'WASTE_LINE' ? 'WASTE' : 'LINE_VOID';
    const daily = dailyLimitReason(ops, action, amount, 1, c.scope, now);
    hint = approvalHint(ops, action, amount, undefined, c.currency)
      ?? (daily === 'UNKNOWN' ? 'Günlük kullanım doğrulanamadı.' : daily ? 'Günlük sınır aşılıyor: yönetici onayı gerekir.' : null);
  }
  if (hint) return no(`${hint} Kesintide yönetici onayı alınamaz.`);
  const ready = { ...money, ...(quantity !== undefined ? { quantity } : {}), offlineAmount: amount } as MoneyCommand;
  const after = c.preview(ready, rule);
  if (!after || after.localPriceIssue) return no('İşlemden sonraki tutar bu kasada kesin hesaplanamıyor. İşlem internet gelince yapılır.');
  return { cmd: ready, ...(rule ? { rule } : {}) };
}
