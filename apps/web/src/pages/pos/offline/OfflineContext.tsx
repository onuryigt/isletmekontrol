/**
 * POS-10a: çevrimdışı çalışmanın React bağlamı: bağlantı durumu, kuyruk,
 * eşitleme günlüğü ve bağlantı paneli / çakışma ekranının açılması.
 */
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState, useSyncExternalStore } from 'react';

import type { ConnSnapshot } from './connectivity';
import type { HubSnapshot } from './hub/link';
import type { OutboxEntry } from './outbox';
import type { PrintJob } from './printQueue';
import type { OfflineRuntime } from './runtime';
import type { SyncLogEntry } from './syncLog';

export interface OfflineValue {
  rt: OfflineRuntime;
  conn: ConnSnapshot;
  /** Bağlantı durumu "Çevrimdışı" (zayıf bağlantıda işlemler denenir). */
  offline: boolean;
  entries: OutboxEntry[];
  /** Gönderilmeyi bekleyen (çakışma ve PIN bekleyenler dahil) kayıt sayısı. */
  pending: number;
  conflicts: OutboxEntry[];
  auth: { membershipId: string; staffName: string; count: number; qrOnly?: boolean }[];
  log: SyncLogEntry[];
  /** POS-10b: çevrimdışı işlemlerin yazdırma kuyruğu. */
  prints: PrintJob[];
  /** POS-10b: bağlantı gelince mutfağa gönderilmeyi bekleyen adisyonlar (ayar ASK). */
  kitchen: string[];
  /** Yerel merkez: rol, ana kasa göstergesi, yol (kasa uygulaması yoksa rol `none`). */
  hub: HubSnapshot;
  /** Bağlantı paneli. */
  panelOpen: boolean;
  openPanel(): void;
  closePanel(): void;
  /** Çakışma ekranı. */
  conflictsOpen: boolean;
  openConflicts(): void;
  closeConflicts(): void;
  /** Kuyruk gönderimi için PIN istenen personel. */
  authFor: string | null;
  askAuth(membershipId: string | null): void;
  /** Deneme kipini açabilir mi (yönetici). */
  canTest: boolean;
  setCanTest(on: boolean): void;
}

const Ctx = createContext<OfflineValue | null>(null);

export function OfflineProvider({ rt, children, staff }: { rt: OfflineRuntime; children: ReactNode; staff?: readonly { membershipId: string; qrOnly?: boolean }[] }) {
  const conn = useSyncExternalStore(
    useCallback((fn: () => void) => rt.conn.subscribe(fn), [rt]),
    () => rt.conn.snapshot(),
  );
  const entries = useSyncExternalStore(
    useCallback((fn: () => void) => rt.outbox.subscribe(fn), [rt]),
    () => rt.outbox.entries(),
  );
  const log = useSyncExternalStore(
    useCallback((fn: () => void) => rt.log.subscribe(fn), [rt]),
    () => rt.log.entries(),
  );
  const prints = useSyncExternalStore(
    useCallback((fn: () => void) => rt.prints.subscribe(fn), [rt]),
    () => rt.prints.list(),
  );
  const kitchen = useSyncExternalStore(
    useCallback((fn: () => void) => rt.onKitchen(fn), [rt]),
    () => rt.kitchenPending(),
  );
  const hub = useSyncExternalStore(
    useCallback((fn: () => void) => rt.hub.subscribe(fn), [rt]),
    () => rt.hub.snapshot(),
  );
  const [panelOpen, setPanel] = useState(false);
  const [conflictsOpen, setConflicts] = useState(false);
  const [authFor, setAuthFor] = useState<string | null>(null);
  const [canTest, setCanTest] = useState(false);

  const value = useMemo<OfflineValue>(() => {
    const conflicts = entries.filter((e) => e.state === 'conflict');
    const authMap = new Map<string, { membershipId: string; staffName: string; count: number }>();
    for (const e of entries) {
      if (e.state !== 'auth') continue;
      const a = authMap.get(e.membershipId) ?? { membershipId: e.membershipId, staffName: e.staffName, count: 0 };
      a.count++;
      authMap.set(e.membershipId, a);
    }
    return {
      rt,
      conn,
      offline: conn.state === 'offline',
      entries,
      pending: entries.length,
      conflicts,
      auth: [...authMap.values()].map(a => ({ ...a, qrOnly: staff?.some(s => s.membershipId === a.membershipId && s.qrOnly) })),
      log,
      prints,
      kitchen,
      hub,
      panelOpen,
      openPanel: () => setPanel(true),
      closePanel: () => setPanel(false),
      conflictsOpen,
      openConflicts: () => setConflicts(true),
      closeConflicts: () => setConflicts(false),
      authFor,
      askAuth: setAuthFor,
      canTest,
      setCanTest,
    };
  }, [rt, staff, conn, entries, log, prints, kitchen, hub, panelOpen, conflictsOpen, authFor, canTest]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Bağlam (satış ekranının dışında null). */
export function useOfflineOptional(): OfflineValue | null {
  return useContext(Ctx);
}

export function useOffline(): OfflineValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('OfflineProvider gerekli');
  return v;
}
