import type { SalePaymentMethod, Ticket, TicketCommand } from '../../../../lib/pos';
import type { NewOutboxEntry } from '../outbox';
import type { CloudResult, HubEntry, SettlementProof } from './protocol';
import type { PosDb } from '../idb';
import type { HubLink } from './link';

type Pending = { hold: NewOutboxEntry; paymentId: string; version: number };
const pendingKey = (terminal: string) => 'hubCloudPending:' + terminal;

type Message = { hold: NewOutboxEntry; result: CloudResult };
const key = (terminal: string) => 'hubCloudResult:' + terminal;

// Eski paketlerde kalan alanı yoktur. Varsa aynı adisyonun tutarlarıyla
// uyuşmadan iki kasanın da inceleme kaydını kapatmasına izin verme.
export function consistentBalance(ticket: Ticket) {
  const pending = ticket.pendingTotal ?? 0;
  if (![ticket.total, ticket.paidTotal, pending].every(n => Number.isSafeInteger(n) && n >= 0)) return false;
  const calculated = Math.max(0, ticket.total - ticket.paidTotal - pending);
  return ticket.remaining == null || ticket.remaining === calculated;
}

function tipFields(tip?: number) {
  return tip && Number.isSafeInteger(tip) && tip > 0 ? { tip } : {};
}

export class ResultQueue {
  private sending = new Set<string>();
  constructor(private db: PosDb, private hub: HubLink, private current: () => string) {}

  async watch(hold: NewOutboxEntry, paymentId: string, version: number) {
    await this.db.updateMeta<Pending[]>(pendingKey(hold.terminalId), (rows = []) =>
      rows.some(r => r.hold.opId === hold.opId) ? rows : [...rows, { hold, paymentId, version }]);
  }

  async pending() {
    const terminal = this.current();
    return terminal ? await this.db.get<Pending[]>('meta', pendingKey(terminal)) ?? [] : [];
  }

  async observe(ticket: Ticket) {
    for (const { hold, paymentId, version } of await this.pending()) {
      const cmd = hold.cmd;
      if (hold.terminalId !== this.current() || ticket.id !== hold.ticketId || ticket.version < version || cmd?.type !== 'PAY') continue;
      const p = ticket.payments.find(row => row.id === paymentId);
      if (!p || p.amount !== cmd.amount || p.paymentMethodId !== cmd.paymentMethodId ||
          (p.status !== 'SUCCESS' && p.status !== 'FAILED' && p.status !== 'VOIDED' && p.status !== 'RETURNED')) continue;
      const remaining = ticket.remaining ?? ticket.total - ticket.paidTotal;
      if (p.status === 'SUCCESS' && (!consistentBalance(ticket) || ticket.pendingTotal || remaining < 0 || remaining + p.amount !== cmd.expectedRemaining)) continue;
      // Tam tahsilatta ana kasa çevrimiçi doğrulamaya kadar kilitli kalır.
      if (p.status !== 'SUCCESS' || remaining > 0) {
        const proof = p.status === 'SUCCESS' && this.hub.mirror.hub?.settlementProof ? settlementProof(ticket, paymentId) : undefined;
        await this.save(hold, { status: p.status, paymentId, version: ticket.version, remaining, ...(proof && { proof }) }, p.tip);
      }
      await this.db.updateMeta<Pending[]>(pendingKey(hold.terminalId), (rows = []) =>
        rows.filter(r => r.hold.opId !== hold.opId));
    }
  }

  async save(hold: NewOutboxEntry, result: CloudResult, confirmedTip?: number) {
    // Ayırma değişmez. Yalnız doğrulanan sonuçta, ödenen paydan ayrı ilet.
    if (hold.cmd?.type === 'PAY') {
      const { tip: _draftTip, ...cmd } = hold.cmd;
      hold = { ...hold, cmd: { ...cmd, ...tipFields(result.status === 'SUCCESS' ? confirmedTip : undefined) } };
    }
    await this.db.updateMeta<Message[]>(key(hold.terminalId), (rows = []) =>
      rows.some(r => r.hold.opId === hold.opId) ? rows : [...rows, { hold, result }]);
    void this.flush().catch(() => {});
  }

  async flush() {
    const terminal = this.current();
    if (!terminal || (this.hub.route !== 'hub' && !this.hub.onlineNoticeReady)) return;
    const rows = await this.db.get<Message[]>('meta', key(terminal));
    for (const { hold, result } of rows ?? []) {
      if (terminal !== this.current() || (this.hub.route !== 'hub' && !this.hub.onlineNoticeReady)) return;
      if (this.sending.has(hold.opId)) continue;
      this.sending.add(hold.opId);
      try {
        const cmd = { ...hold.cmd, cloudResult: result } as unknown as TicketCommand;
        // Bağlantı hatasında yalnız bu adisyon bekler. Kalıcı kayıt bir sonraki turda yeniden denenir.
        const ack = await this.hub.payCheck({ ...hold, cmd }, undefined, 'result').catch(() => null);
        if (ack?.kind === 'accepted' && ack.response.opId === hold.opId && ack.response.cloudHeld === true) {
          await this.db.updateMeta<Message[]>(key(terminal), (pending = []) => pending.filter(m => m.hold.opId !== hold.opId));
        }
      } finally { this.sending.delete(hold.opId); }
    }
  }
}

// Yalnız mali alanları ilet. Kart, müşteri ve not bilgileri kasalar arasında taşınmaz.
export function settlementProof(ticket: Ticket, paymentId?: string): SettlementProof | undefined {
  const prior: SettlementProof['prior'] = [];
  let paid = ticket.paidTotal;
  for (const p of ticket.payments) {
    if (p.id === paymentId) { paid -= p.amount; continue; }
    if (!p.paymentMethodId || !p.status || p.status.startsWith('PENDING') || prior.length >= 128) return;
    prior.push([p.id, p.paymentMethodId, p.amount, p.status]);
  }
  prior.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return { total: ticket.total, paid, prior };
}

export function partialSettlement(base: Ticket, entry: HubEntry, result: CloudResult, method?: Pick<SalePaymentMethod, 'name' | 'id'> & Partial<Pick<SalePaymentMethod, 'kind'>>): Ticket | null {
  const cmd = entry.cmd;
  if (result.status !== 'SUCCESS' || cmd?.type !== 'PAY' || !cmd.amount || base.id !== entry.ticketId || !consistentBalance(base)) return null;
  const prior = base.payments.find(p => p.id === result.paymentId);
  const applied = base.appliedOps?.some(id => id.toLowerCase() === entry.opId.toLowerCase());
  const left = base.remaining ?? base.total - base.paidTotal;
  // Kayıt yazıldıktan sonra yanıt kaybolduysa yalnız aynı işlemin aynı payını doğrula.
  if (prior) {
    const legacyMatch = base.appliedOps === undefined && !base.pendingTotal &&
      left === result.remaining && base.total - base.paidTotal === left;
    return (applied || legacyMatch) && prior.amount === cmd.amount && prior.paymentMethodId === cmd.paymentMethodId &&
      prior.status === 'SUCCESS' && base.version >= result.version &&
      result.remaining > 0 && cmd.expectedRemaining === result.remaining + cmd.amount &&
      (base.version !== result.version || left === result.remaining) ? base : null;
  }
  if (result.proof) {
    const known = settlementProof(base);
    if (!known || known.total !== result.proof.total || known.paid !== result.proof.paid ||
        JSON.stringify(known.prior) !== JSON.stringify(result.proof.prior)) return null;
  } else if (result.version !== base.version + 1) return null;
  if (base.status !== 'OPEN' || base.pendingTotal || result.version <= base.version ||
      cmd.expectedRemaining !== left || result.remaining <= 0 || left - cmd.amount !== result.remaining ||
      applied) return null;
  const { tip } = tipFields(cmd.tip);
  return {
    ...base, version: result.version, paidTotal: base.paidTotal + cmd.amount, remaining: result.remaining,
    ...(tip ? { tipTotal: (base.tipTotal ?? 0) + tip } : {}),
    appliedOps: [...(base.appliedOps ?? []), entry.opId],
    payments: [...base.payments, {
      id: result.paymentId, paymentMethodId: cmd.paymentMethodId, name: method?.id === cmd.paymentMethodId ? method.name : 'Diğer kasada ödeme',
      kind: method?.id === cmd.paymentMethodId ? method.kind ?? 'OTHER' : 'OTHER',
      amount: cmd.amount, ...(tip ? { tip } : {}), tendered: null, change: 0, takenByName: entry.staffName, createdAt: entry.createdAt, status: 'SUCCESS',
    }],
  };
}
