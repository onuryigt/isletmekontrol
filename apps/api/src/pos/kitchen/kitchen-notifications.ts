import type { Tx } from '../../db/prisma.service';
import { onCommit } from '../../db/request-context';
import { callReceivers } from '../call-receivers';
import { effectiveSettings } from '../settings';

type Kind = 'ORDER' | 'WAITER';
interface Notice {
  accountId: string;
  branchId: string;
  terminalId: string;
  messageId: string;
  kind: Kind;
  sound: boolean;
}

/** Uygulama açık olmasa da bildirim kanalı çalışır. Mesajda adisyon içeriği taşınmaz. */
export interface KitchenPushDriver {
  send(message: Notice): Promise<void>;
}

export class FakeKitchenPush implements KitchenPushDriver {
  private readonly messages = new Map<string, Notice>();

  async send(message: Notice) {
    const { accountId, branchId, terminalId, messageId } = message;
    const key = [accountId, branchId, terminalId, messageId].join('/');
    if (this.messages.has(key)) return;
    this.messages.set(key, message);
    if (this.messages.size > 500) this.messages.delete(this.messages.keys().next().value!);
  }

  list(accountId: string, branchId: string, terminalId: string) {
    return [...this.messages.values()].filter(m => m.accountId === accountId && m.branchId === branchId && m.terminalId === terminalId);
  }
}

export const fakeKitchenPush = new FakeKitchenPush();

export async function notifyTerminals(tx: Tx, scope: { accountId: string; branchId: string }, kind: Kind, id: string, driver: KitchenPushDriver = fakeKitchenPush) {
  const { accountId, branchId } = scope;
  const send = (terminalId: string, sound: boolean) => onCommit(() => driver.send({ accountId, branchId, kind, sound, terminalId, messageId: kind + '/' + id }));
  if (kind === 'WAITER') {
    for (const t of await callReceivers(tx, branchId)) send(t.id, t.sound);
    return;
  }
  const terms = await tx.posTerminal.findMany({
    where: { accountId, branchId, revokedAt: null },
    select: { id: true, settings: true, profile: { select: { settings: true, role: true, archivedAt: true } }, branch: { select: { businessId: true } } },
  });
  if (!terms.length) return;
  const business = await tx.posSettings.findUnique({ where: { businessId: terms[0].branch.businessId }, select: { settings: true } });
  for (const t of terms) {
    const profile = t.profile?.archivedAt ? null : t.profile;
    if (['CUSTOMER_DISPLAY', 'KIOSK', 'PRINT_BRIDGE'].includes(profile?.role ?? '')) continue;
    const { values } = effectiveSettings({ business: business?.settings, profile: profile?.settings, terminal: t.settings });
    if (values.orderBell) send(t.id, true);
  }
}
