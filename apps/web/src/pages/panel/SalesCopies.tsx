import { createContext, type ReactNode, useContext, useLayoutEffect, useState } from 'react';

type Range = { from: string; to: string; branchId?: string; timeZone?: string };
type Totals = { net: number; receipts: number; avgBasket: number };

// Sadece ekranda gerçekten çizilmiş kartlar eşleştirilir. Para birimi veya
// kapsam bilinmiyorsa, hata varsa ya da değerler farklıysa iki kaynak da kalır.
export function salesKey(range: Range, currency: string | null | undefined, rows: (string | number)[][]) {
  if (!currency || !range.timeZone || !range.from || !range.to || !rows.length ||
      rows.some(row => row.some(v => typeof v === 'number' ? !Number.isFinite(v) : !v))) return null;
  return JSON.stringify([range.branchId || '', range.from, range.to, range.timeZone, currency, rows]);
}

export function totalsKey(range: Range, currency: string | null | undefined, total: Totals) {
  return salesKey(range, currency, [[total.net, total.receipts, total.avgBasket]]);
}

type Slot = 'daily' | 'period' | 'payments' | 'products';
type Copies = Partial<Record<Slot, string | null>>;
const Visible = createContext<Copies>({});
const Publish = createContext<((update: (current: Copies) => Copies) => void) | null>(null);

export function SalesCopies({ children }: { children: ReactNode }) {
  const [copies, setCopies] = useState<Copies>({});
  return <Publish.Provider value={setCopies}><Visible.Provider value={copies}>{children}</Visible.Provider></Publish.Provider>;
}

export function useShownSales(slot: Slot, key: string | null) {
  const publish = useContext(Publish);
  useLayoutEffect(() => {
    if (!publish || !key) return;
    publish(old => ({ ...old, [slot]: key }));
    return () => publish(old => old[slot] === key ? { ...old, [slot]: null } : old);
  }, [slot, key, publish]);
}

export const useSalesCopies = () => useContext(Visible);
