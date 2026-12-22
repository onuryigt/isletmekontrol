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
import { OPS_TTL } from './offline/snapshots';
import { classifyPosError, type PosApi } from './posApi';

export interface OpsState {
  ops: TerminalOps | null;
  /** false: sunucu POS-4 işlemlerini bilmiyor (eski sürüm). */
  supported: boolean;
  loading: boolean;
  error: unknown;
  canRetry: boolean;
  refresh(): Promise<TerminalOps | null>;
}

interface LoadedOps {
  membershipId: string;
  terminalId: string;
  ops: TerminalOps | null;
  expiresAt?: number;
  legacy?: boolean;
  error?: unknown;
}

export function useTerminalOps(api: PosApi, live: LiveHub, onFatal: (err: unknown) => boolean, membershipId: string, enabled = true): OpsState {
  const [result, setResult] = useState<LoadedOps | null>(null);
  const generation = useRef(0);
  const fatalRef = useRef(onFatal);
  fatalRef.current = onFatal;
  const off = useOfflineOptional();
  const rt = off?.rt;
  const terminalId = rt?.terminalId ?? '';
  const setCanTest = off?.setCanTest;
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    const current = () => request === generation.current && (!rt || rt.terminalId === terminalId);
    const owner = { membershipId, terminalId };
    try {
      const next = await api.ops();
      if (!current()) return null;
      const ops = next?.can ? next : null;
      setResult({ ...owner, ops, expiresAt: Date.now() + OPS_TTL });
      void rt?.snapshots.saveOps(terminalId, membershipId, ops);
      return ops;
    } catch (error) {
      if (!current()) return null;
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        void rt?.snapshots.saveOps(terminalId, membershipId, null);
        if (error.status === 404 && !error.code) {
          setResult({ ...owner, ops: null, legacy: true });
          return null;
        }
      }
      if (fatalRef.current(error)) {
        setResult(null);
        return null;
      }
      if (rt && classifyPosError(error) === 'network') {
        const snap = await rt.snapshots.loadOps(terminalId, membershipId);
        if (!current()) return null;
        if (snap) {
          setResult({ ...owner, ...snap });
          return snap.ops;
        }
      }
      setResult({ ...owner, ops: null, error });
      return null;
    }
  }, [api, rt, terminalId, membershipId]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const unsubscribe = live.subscribe((e) => {
      if (e.type === 'settings' || e.type === 'reconnected') void refresh();
    });
    return () => {
      ++generation.current;
      unsubscribe();
    };
  }, [enabled, refresh, live]);

  const active = result?.membershipId === membershipId && result.terminalId === terminalId ? result : null;
  const valid = active && (!active.expiresAt || active.expiresAt > Date.now()) ? active : null;
  useEffect(() => {
    if (!enabled) return;
    // Sadece işlem ucu olmayan eski sürümlerde deneme kipi herkese açıktı.
    setCanTest?.(!!valid?.ops?.can.approve || !!valid?.legacy);
    if (!active?.expiresAt || !active.ops) return;
    const timer = setTimeout(() => {
      setResult(prev => prev === active ? null : prev);
      void refresh();
    }, Math.min(OPS_TTL, Math.max(0, active.expiresAt - Date.now())));
    return () => clearTimeout(timer);
  }, [enabled, active, valid, refresh, setCanTest]);

  const error = active?.error ?? null;
  const canRetry = enabled && error instanceof ApiError && error.status >= 500 && error.status < 600;
  return { ops: valid?.ops ?? null, supported: !valid?.legacy, loading: !active, error, canRetry, refresh };
}
