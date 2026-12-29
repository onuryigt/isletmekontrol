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
import { canReadSnapshot, type PosApi } from './posApi';

function useOpsPricing(enabled: boolean, membershipId: string, terminalId: string, result: LoadedOps | null, refresh: OpsState['refresh'], currency?: string) {
  const rt = useOfflineOptional()?.rt;
  // Fiyat kurallarının süresi, ilk sunucu yanıtından itibaren işler.
  useEffect(() => {
    if (!enabled || result?.membershipId !== membershipId || result.terminalId !== terminalId) return;
    // Aynı terminalde son sunucu fiyatı kasiyer değişince eskimez.
    // Çevrimdışı kişisel yetkiler ayrı kalır, fiyat süresi uzatılmaz.
    if (result.cached && rt?.pricing?.fetchedAt != null &&
        (!result.expiresAt || rt.pricing.fetchedAt >= result.expiresAt - OPS_TTL)) return;
    rt?.notePricing(result.ops?.policy && result.expiresAt
      ? { ...result.ops, currency, fetchedAt: result.expiresAt - OPS_TTL }
      : null, !result.cached && !result.error);
  }, [enabled, result, rt, membershipId, terminalId, currency]);

  useEffect(() => {
    if (!enabled || !rt) return;
    const interval = window.setInterval(() => {
      if (!rt.offline) void refresh();
    }, Math.min(15, rt.policy.maxMinutes / 2) * 60_000);
    return () => window.clearInterval(interval);
  }, [enabled, refresh, rt]);
}

export interface OpsState {
  paymentRestrictions?: string[] | null;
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
  cached?: boolean;
  error?: unknown;
}

export function useTerminalOps(api: PosApi, live: LiveHub, onFatal: (err: unknown) => boolean, membershipId: string, enabled = true, currency?: string): OpsState {
  const [result, setResult] = useState<LoadedOps | null>(null);
  const [payments, setPayments] = useState<{
    membershipId: string; terminalId: string; closed: string[] | null;
  } | null>(null);
  const generation = useRef(0);
  const fatalRef = useRef(onFatal);
  const currencyRef = useRef(currency);
  currencyRef.current = currency;
  fatalRef.current = onFatal;
  const off = useOfflineOptional();
  const rt = off?.rt;
  const terminalId = rt?.terminalId ?? '';
  const setCanTest = off?.setCanTest;
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    const current = () => request === generation.current && (!rt || rt.terminalId === terminalId);
    const owner = { membershipId, terminalId };
    // Sunucuyu beklemeden, sadece bu kişinin bu terminaldeki kısıtlarını oku.
    // Geç dönen disk okuması yeni sunucu kararını değiştiremez.
    let settled = false;
    const local = rt?.snapshots.paymentRestrictions(terminalId, membershipId) ?? Promise.resolve([]);
    void local.then(closed => {
      if (current() && !settled) setPayments({ ...owner, closed });
    });
    try {
      const next = await api.ops();
      if (!current()) return null;
      settled = true;
      const ops = next?.can ? next : null;
      setPayments({ ...owner, closed: ops?.restrictedPaymentMethodIds ?? [] });
      setResult({ ...owner, ops, expiresAt: Date.now() + OPS_TTL });
      void rt?.snapshots.saveOps(terminalId, membershipId, ops);
      return ops;
    } catch (error) {
      if (!current()) return null;
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        settled = true;
        // Yalnız kodsuz 404 eski sunucu demektir. Sonraki kesintide de aynı kararı kullan.
        const legacy = error.status === 404 && !error.code;
        setPayments({ ...owner, closed: legacy ? [] : null });
        if (error.status !== 401) void rt?.snapshots.saveOps(terminalId, membershipId, null, !legacy);
        if (legacy) {
          setResult({ ...owner, ops: null, legacy: true });
          return null;
        }
      }
      if (fatalRef.current(error)) {
        settled = true;
        setPayments({ ...owner, closed: null });
        setResult(null);
        return null;
      }
      if (rt && canReadSnapshot(error)) {
        const [snap] = await Promise.all([rt.snapshots.loadOps(terminalId, membershipId), rt.restorePricing(currencyRef.current)]);
        if (!current()) return null;
        if (snap) {
          setResult({ ...owner, ...snap, cached: true });
          return snap.ops;
        }
      }
      setResult({ ...owner, ops: null, error, cached: canReadSnapshot(error) });
      return null;
    }
  }, [api, rt, terminalId, membershipId]);

  useOpsPricing(enabled, membershipId, terminalId, result, refresh, currency);
  useEffect(() => {
    if (!enabled) return;
    void refresh();
    // Arka planda kaçan yetki değişikliklerini dönüşte al. Aynı dönüş için
    // visibilitychange ve focus birlikte gelse de yalnız bir istek gönder.
    let away = document.hidden;
    const leave = () => { away = true; };
    const resume = () => {
      if (!away || document.hidden) return;
      away = false;
      if (!rt?.offline) void refresh();
    };
    const visibility = () => document.hidden ? leave() : resume();
    window.addEventListener('blur', leave);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', visibility);
    const unsubscribe = live.subscribe((e) => {
      if (e.type === 'settings' || e.type === 'reconnected') void refresh();
    });
    return () => {
      ++generation.current;
      window.removeEventListener('blur', leave);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', visibility);
      unsubscribe();
    };
  }, [enabled, refresh, live, rt]);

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
  const paymentRestrictions = payments?.membershipId === membershipId && payments.terminalId === terminalId
    ? payments.closed : undefined;
  return { paymentRestrictions, ops: valid?.ops ?? null, supported: !valid?.legacy, loading: !active, error, canRetry, refresh };
}
