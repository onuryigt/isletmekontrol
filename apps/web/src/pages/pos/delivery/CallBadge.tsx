import { createContext, Fragment, useContext } from 'react';
import type { Inbox } from './types';

export type PhoneNotice = { id: string; phone: string; createdAt?: string; missed: boolean; announce?: boolean };
export const PhoneNotices = createContext<PhoneNotice[]>([]);
export const TableCalls = createContext<Inbox['calls']>([]);
export const kinds: Record<string, string> = {
  WAITER: 'Garson', BILL: 'Hesap', WATER: 'Su', BELL: 'Wi-Fi zili', PHONE: 'Gelen arama',
};

export function CallBadge({ tableId }: { tableId: string }) {
  const calls = useContext(TableCalls).filter(call => call.tableId === tableId);
  if (!calls.length) return null;
  return <b>Çağrı:{calls.map((c, i) => <Fragment key={c.id}>{i ? ' · ' : ' '}<span>{kinds[c.kind]}</span></Fragment>)}</b>;
}
