/**
 * POS-10a: son bilinen haller (docs/pos-cevrimdisi.md §5). Bağlantı varken
 * gelen her veri burada tazelenir; ağ yokken ekran bunlarla açılır:
 * terminal bilgisi ve personel listesi (`home`), terminal ayarı, işlem ayarı,
 * masa planı ve açık adisyonların son hali. Satış paketi eski uyum için
 * localStorage'da da (`ik.pos.package`) kalır.
 */
import type { SalePackage, TerminalHome, Ticket } from '../../../lib/pos';
import type { FloorView, TerminalSettings } from '../../../lib/posFloor';
import type { TerminalOps } from '../../../lib/posTicketOps';
import type { PosDb } from './idb';
import type { PriceRules } from '../automaticPricing';
import type { HubInfo } from './hub/link';

export interface SnapshotMap {
  home: TerminalHome;
  settings: TerminalSettings;
  [key: `ops:${string}`]: TerminalOps | null;
  [key: `pricing:${string}`]: PriceRules | null;
  [key: `hubRole:${string}`]: Pick<HubInfo, 'role' | 'terminalId' | 'name' | 'epoch'> | null;
  floor: FloorView;
  package: SalePackage;
}
export type SnapshotKey = keyof SnapshotMap;

interface Stored<T> {
  value: T;
  savedAt: string;
}

const TICKETS = 'tickets';
export const OPS_TTL = 24 * 60 * 60 * 1000;

function opsKey(terminalId: string, membershipId: string): `ops:${string}` {
  return `ops:${JSON.stringify([terminalId, membershipId])}`;
}

/** Mutfağa gönderim sürümü artırmaz. Aynı sürümde geç gelen eski yanıt "gönderildi" bilgisini geri alır mı. */
export const losesSent = (prev: Ticket, next: Ticket): boolean =>
  !!prev.lines?.some((l) => l.sent === true && next.lines?.some((n) => n.id === l.id && n.sent === false));

export class Snapshots {
  private cache = new Map<string, Stored<unknown>>();
  private tickets: Record<string, Ticket> | null = null;
  private ticketChain: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: PosDb) {}

  // Yerel ağdaki rol, kasa uygulamasının bağlantı yapılandırması değildir.
  // Sunucunun yanıtını veya adres, parola ve anahtarlarını burada saklama.
  saveHubRole(owner: string, info: HubInfo | null) {
    return this.save(`hubRole:${owner}`, info && {
      role: info.role, terminalId: info.terminalId, name: info.name, epoch: info.epoch,
    });
  }

  /** Eski rol bir yetki değildir. İkinci kasada bakiyeyi doğrulama zorunluluğu sürer. */
  async knownHubClient(owner: string) {
    const info = (await this.loadStored(`hubRole:${owner}`))?.value;
    return info?.role === 'client';
  }

  async loadHubRole(owner: string, device: string): Promise<HubInfo | null> {
    const row = await this.loadStored(`hubRole:${owner}`);
    const info = row?.value;
    if (!row || !info) return null;
    const age = Date.now() - Date.parse(row.savedAt);
    if (!Number.isFinite(age) || age < 0 || age >= OPS_TTL ||
        (info.role !== 'hub' && info.role !== 'client') || typeof info.terminalId !== 'string' ||
        !info.terminalId || (info.role === 'hub') !== (device === info.terminalId) ||
        !Number.isSafeInteger(info.epoch) || info.epoch < 0) return null;
    return {
      role: info.role, terminalId: info.terminalId, name: typeof info.name === 'string' ? info.name : null,
      epoch: info.epoch, addresses: [], port: 0,
    };
  }

  async save<K extends SnapshotKey>(key: K, value: SnapshotMap[K]): Promise<void> {
    const s: Stored<SnapshotMap[K]> = { value, savedAt: new Date().toISOString() };
    this.cache.set(key, s);
    try {
      await this.db.put('snapshots', s, key);
    } catch {
      /* depo dolu ya da kapalı: bellekte kalır */
    }
  }

  /** Bu oturumda okunmuş ya da yazılmış son hal (eşzamanlı; yoksa null). */
  peek<K extends SnapshotKey>(key: K): SnapshotMap[K] | null {
    return (this.cache.get(key) as Stored<SnapshotMap[K]> | undefined)?.value ?? null;
  }

  async load<K extends SnapshotKey>(key: K): Promise<SnapshotMap[K] | null> {
    return (await this.loadStored(key))?.value ?? null;
  }

  async savedAt(key: SnapshotKey): Promise<string | null> {
    return (await this.loadStored(key))?.savedAt ?? null;
  }

  private async loadStored<K extends SnapshotKey>(key: K): Promise<Stored<SnapshotMap[K]> | null> {
    const hit = this.cache.get(key) as Stored<SnapshotMap[K]> | undefined;
    if (hit) return hit;
    try {
      const s = await this.db.get<Stored<SnapshotMap[K]>>('snapshots', key);
      // Disk okunurken sunucudan daha güncel bir yanıt (yetki iptali dahil) gelebilir.
      const latest = this.cache.get(key) as Stored<SnapshotMap[K]> | undefined;
      if (latest) return latest;
      if (s) this.cache.set(key, s);
      return s ?? null;
    } catch {
      return null;
    }
  }

  /** Ortak eski 'ops' kaydının kime ait olduğu bilinemez. Yalnız bu cihaz ve kişinin kaydı okunur. */
  async saveOps(terminalId: string, membershipId: string, value: TerminalOps | null): Promise<void> {
    if (terminalId && membershipId) await this.save(opsKey(terminalId, membershipId), value);
  }

  async loadOps(terminalId: string, membershipId: string) {
    if (!terminalId || !membershipId) return null;
    const s = await this.loadStored(opsKey(terminalId, membershipId));
    if (!s?.value?.can) return null;
    const at = Date.parse(s.savedAt);
    const now = Date.now();
    if (!Number.isFinite(at) || at > now || now - at >= OPS_TTL) return null;
    return { ops: s.value, expiresAt: at + OPS_TTL };
  }

  private async ticketMap(): Promise<Record<string, Ticket>> {
    if (this.tickets) return this.tickets;
    try {
      this.tickets = (await this.db.get<Record<string, Ticket>>('snapshots', TICKETS)) ?? {};
    } catch {
      this.tickets = {};
    }
    return this.tickets;
  }

  private writeTickets(mutate: (m: Record<string, Ticket>) => void): Promise<void> {
    const run = this.ticketChain.then(async () => {
      const m = { ...(await this.ticketMap()) };
      mutate(m);
      this.tickets = m;
      try {
        await this.db.put('snapshots', m, TICKETS);
      } catch {
        /* bellekte kalır */
      }
    });
    this.ticketChain = run.catch(() => undefined);
    return run;
  }

  /** Adisyonun son hali (açık değilse silinir). Yalnız daha yeni sürüm yazılır. */
  saveTicket(t: Ticket): Promise<void> {
    return this.writeTickets((m) => {
      if (t.status !== 'OPEN') {
        delete m[t.id];
        return;
      }
      const prev = m[t.id];
      if (!prev || t.version > prev.version || (t.version === prev.version && !losesSent(prev, t))) m[t.id] = t;
    });
  }

  /** Sunucunun açık adisyon listesi: listede olmayan (kapanmış) eski kayıtlar düşer. */
  saveOpenTickets(list: Ticket[]): Promise<void> {
    return this.writeTickets((m) => {
      const ids = new Set(list.map((t) => t.id));
      for (const id of Object.keys(m)) if (!ids.has(id)) delete m[id];
      for (const t of list) {
        if (t.status !== 'OPEN') continue;
        const prev = m[t.id];
        // Liste özeti kalemsiz gelebilir: elde daha zengin hal varsa korunur.
        if (!prev || ((t.version > prev.version || (t.version === prev.version && !losesSent(prev, t))) && (t.lines?.length || !prev.lines?.length))) m[t.id] = t;
      }
    });
  }

  removeTicket(id: string): Promise<void> {
    return this.writeTickets((m) => {
      delete m[id];
    });
  }

  async ticket(id: string): Promise<Ticket | null> {
    await this.ticketChain;
    return (await this.ticketMap())[id] ?? null;
  }

  async openTickets(): Promise<Ticket[]> {
    await this.ticketChain;
    return Object.values(await this.ticketMap()).filter((t) => t.status === 'OPEN');
  }

  async clear(): Promise<void> {
    this.cache.clear();
    this.tickets = {};
    try {
      await this.db.clear('snapshots');
    } catch {
      /* yok */
    }
  }
}
