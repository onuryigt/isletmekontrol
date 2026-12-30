import { createContext, Fragment, useContext } from 'react';
import { type Say, useLanguage } from '../terminalLanguage';
import type { Inbox } from './types';

export type PhoneNotice = { id: string; phone: string; createdAt?: string; missed: boolean; announce?: boolean };
export const PhoneNotices = createContext<PhoneNotice[]>([]);
export const TableCalls = createContext<Inbox['calls']>([]);
export const kindText = (kind: string, tr: Say) => ({
  WAITER: tr('Garson', 'Waiter'), BILL: tr('Hesap', 'Bill'), WATER: tr('Su', 'Water'), BELL: tr('Wi-Fi zili', 'Wi-Fi bell'), PHONE: tr('Gelen arama', 'Incoming call'),
} as Record<string, string>)[kind];

export function CallBadge({ tableId }: { tableId: string }) {
  const { t: tr } = useLanguage();
  const calls = useContext(TableCalls).filter(call => call.tableId === tableId);
  if (!calls.length) return null;
  return <b>{tr('Çağrı', 'Call')}:{calls.map((c, i) => <Fragment key={c.id}>{i ? ' · ' : ' '}<span>{kindText(c.kind, tr)}</span></Fragment>)}</b>;
}
