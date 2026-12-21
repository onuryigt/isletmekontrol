/**
 * POS-3 geriye dönük (D3-8): masa planından "Tükendi" penceresi. Satış
 * paketi yalnız pencere açıkken yüklenir; işaretler kim/ne zaman bilgisiyle.
 */
import { useCallback, useEffect } from 'react';

import type { LiveHub } from './floorHooks';
import { useSalePackage } from './hooks';
import type { PosApi } from './posApi';
import { StockOutDialog } from './StockOutDialog';
import type { StockOutReason } from '../../lib/stockOutReasons';

export function FloorStockOut({ api, terminalId, onFatal, onClose, live }: { api: PosApi; live: LiveHub; terminalId: string; onFatal(err: unknown): boolean; onClose(): void }) {
  const fatal = useCallback((err: unknown) => void onFatal(err), [onFatal]);
  const { pkg, refresh } = useSalePackage(api.menu, terminalId, fatal);
  useEffect(() => live.subscribe(e => {
    if (e.type === 'menu' || e.type === 'reconnected') void refresh();
  }), [live, refresh]);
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
