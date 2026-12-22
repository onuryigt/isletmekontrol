/** Kaynağın `sync_state` alanı: duraklatma, son çalışma özeti ve bağdaştırıcının kendi durumu. */
export interface LastRun {
  at: string;
  ok: boolean;
  created: number;
  updated: number;
  dayCloses: number;
  requests: number;
  done: boolean;
  error?: string;
}

export interface SyncState {
  paused: boolean;
  lastRun?: LastRun;
  adapter?: unknown;
}

export function syncStateOf(raw: unknown): SyncState {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    paused: o.paused === true,
    lastRun: o.lastRun && typeof o.lastRun === 'object' ? (o.lastRun as LastRun) : undefined,
    adapter: o.adapter,
  };
}

/** Kaynak kullanıcı eliyle ya da geçmiş aktarımı bitince durduruldu mu? */
export const sourcePaused = (s: { kind: string; pausedAt: Date | null; syncState: unknown }) =>
  !!s.pausedAt || (s.kind === 'PULL' && syncStateOf(s.syncState).paused);
