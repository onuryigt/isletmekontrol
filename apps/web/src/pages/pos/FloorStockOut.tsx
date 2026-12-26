import { useCallback } from 'react';

import type { useSalePackage } from './hooks';
import type { PosApi } from './posApi';
import { StockOutDialog } from './StockOutDialog';
import type { StockOutReason } from '../../lib/stockOutReasons';

export function FloorStockOut({ api, menu, onFatal, onClose }: { api: PosApi; menu: ReturnType<typeof useSalePackage>; onFatal(err: unknown): boolean; onClose(): void }) {
  const { pkg, refresh } = menu;
  const toggle = useCallback(
    async (target: { menuItemId: string } | { optionId: string }, out: boolean, remaining?: number | null, reason?: StockOutReason | null) => {
      try {
        await api.setStockOut(target, out, remaining, reason);
      } catch (err) {
        if (onFatal(err)) return;
        throw err;
      }
      await refresh();
    },
    [api, onFatal, refresh],
  );
  return <StockOutDialog open pkg={pkg} onClose={onClose} onToggle={toggle} loadMarks={api.stockOuts} />;
}
