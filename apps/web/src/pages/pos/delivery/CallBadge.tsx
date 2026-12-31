import { createContext, Fragment, useContext } from 'react';
import { fmtMoney } from '../../../lib/format';
import { type Say, useLanguage } from '../terminalLanguage';
import type { Inbox } from './types';

export type PhoneNotice = { id: string; phone: string; createdAt?: string; missed: boolean; announce?: boolean };
export const PhoneNotices = createContext<PhoneNotice[]>([]);
export const TableCalls = createContext<Inbox['calls']>([]);
export const kindText = (kind: string, tr: Say) => ({
  WAITER: tr('Garson', 'Waiter'), BILL: tr('Hesap', 'Bill'), WATER: tr('Su', 'Water'), BELL: tr('Wi-Fi zili', 'Wi-Fi bell'), PHONE: tr('Gelen arama', 'Incoming call'),
} as Record<string, string>)[kind];

/** Çağrının adı; hesap isteyen misafir nasıl ödeyeceğini ve kaç kişi bölüşeceğini söylediyse o da yazar. */
export function callText(c: Inbox['calls'][number], tr: Say) {
  const way = (payBy: string) => (payBy === 'CARD' ? tr('kart', 'card') : tr('nakit', 'cash'));
  const guests = (n: number) => tr('{n} kişi', '{n} guests', { n });
  if (c.shares?.length) return `${kindText(c.kind, tr)} (${c.shares.map(s => [way(s.payBy), s.amount && fmtMoney(s.amount, c.currency), s.people && guests(s.people)].filter(Boolean).join(' ')).join(', ')})`;
  const extra = [c.payBy === 'CARD' && tr('kart', 'card'), c.payBy === 'CASH' && tr('nakit', 'cash'), !!c.people && guests(c.people)].filter(Boolean);
  return kindText(c.kind, tr) + (extra.length ? ` (${extra.join(', ')})` : '');
}

export function CallBadge({ tableId }: { tableId: string }) {
  const { t: tr } = useLanguage();
  const calls = useContext(TableCalls).filter(call => call.tableId === tableId);
  if (!calls.length) return null;
  return <b>{tr('Çağrı', 'Call')}:{calls.map((c, i) => <Fragment key={c.id}>{i ? ' · ' : ' '}<span>{callText(c, tr)}</span></Fragment>)}</b>;
}
