import { createContext, useContext } from 'react';
import type { Inbox } from './types';

export const TableCalls = createContext<Inbox['calls']>([]);
export const kinds: Record<string, string> = {
  WAITER: 'Garson', BILL: 'Hesap', WATER: 'Su', BELL: 'Wi-Fi zili', PHONE: 'Gelen arama',
};

export function CallBadge({ tableId }: { tableId: string }) {
  const calls = useContext(TableCalls).filter(call => call.tableId === tableId);
  if (!calls.length) return null;
  return <span className="p7-call">{calls.map(c => kinds[c.kind]).join(' · ')}</span>;
}
