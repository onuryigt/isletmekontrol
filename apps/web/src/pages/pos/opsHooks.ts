/**
 * POS-4: terminalin işlem ayarı (sebepler, indirim türleri, politika, onay
 * kuralları, yetki bayrakları). Açılışta ve `settings` / yeniden bağlanma
 * olayında okunur. Eski sunucuda (uç yok, 404) `supported` false olur ve
 * ekran POS-4 düğmelerini göstermez.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import type { TerminalOps } from '../../lib/posTicketOps';
import type { LiveHub } from './floorHooks';
import type { PosApi } from './posApi';

export interface OpsState {
  ops: TerminalOps | null;
  /** false: sunucu POS-4 işlemlerini bilmiyor (eski sürüm). */
  supported: boolean;
  loading: boolean;
  error: unknown;
  refresh(): Promise<TerminalOps | null>;
}

export function useTerminalOps(api: PosApi, live: LiveHub, onFatal: (err: unknown) => boolean, enabled = true): OpsState {
  const [ops, setOps] = useState<TerminalOps | null>(null);
  const [supported, setSupported] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const fatalRef = useRef(onFatal);
  fatalRef.current = onFatal;

  const refresh = useCallback(async () => {
    try {
      const next = await api.ops();
      if (next && typeof next === 'object' && next.can) {
        setOps(next);
        setSupported(true);
        setError(null);
        return next;
      }
      return null;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setSupported(false);
        setOps(null);
        return null;
      }
      if (!fatalRef.current(err)) setError(err);
      return null;
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    return live.subscribe((e) => {
      if (e.type === 'settings' || e.type === 'reconnected') void refresh();
    });
  }, [enabled, refresh, live]);

  return { ops, supported, loading, error, refresh };
}
