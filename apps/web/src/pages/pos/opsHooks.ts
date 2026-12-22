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
import { useOfflineOptional } from './offline/OfflineContext';
import { classifyPosError, type PosApi } from './posApi';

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
  const [fetchedAt, setFetchedAt] = useState<number>();
  const [supported, setSupported] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const fatalRef = useRef(onFatal);
  fatalRef.current = onFatal;

  const rt = useOfflineOptional()?.rt;
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    const terminal = rt?.terminalId;
    const current = () => request === generation.current && terminal === rt?.terminalId;
    try {
      const next = await api.ops();
      if (!current()) return null;
      if (next && typeof next === 'object' && next.can) {
        setFetchedAt(Date.now());
        setOps(next);
        setSupported(true);
        setError(null);
        void rt?.snapshots.save('ops', next); // POS-10a: kesikken menüler (kapalı düğmeler) yine çizilir
        return next;
      }
      return null;
    } catch (err) {
      if (!current()) return null;
      if (err instanceof ApiError && err.status === 404) {
        setSupported(false);
        setOps(null);
        return null;
      }
      if (fatalRef.current(err)) return null;
      if (rt && classifyPosError(err) === 'network') {
        const snap = await rt.snapshots.load('ops');
        const savedAt = await rt.snapshots.savedAt('ops');
        if (!current()) return null;
        if (snap) {
          setFetchedAt(savedAt ? Date.parse(savedAt) : NaN);
          setError(null);
          setOps(snap);
          return snap;
        }
      }
      setError(err);
      return null;
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, rt]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const unsubscribe = live.subscribe((e) => {
      if (e.type === 'settings' || e.type === 'reconnected') void refresh();
    });
    // Açık vardiyada çevrimiçiyken kuralların yaşlanmasını önle.
    const interval = window.setInterval(() => {
      if (rt && !rt.offline) void refresh();
    }, Math.min(15, (rt?.policy.maxMinutes ?? 30) / 2) * 60_000);
    return () => { generation.current++; unsubscribe(); window.clearInterval(interval); };
  }, [enabled, refresh, live]);

  useEffect(() => {
    if (enabled && !loading) rt?.notePricing(error || !ops?.policy ? null : { ...ops, fetchedAt });
  }, [enabled, loading, rt, error, ops, fetchedAt]);

  return { ops, supported, loading, error, refresh };
}
