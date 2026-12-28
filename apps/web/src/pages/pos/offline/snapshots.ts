import { type CachedAccess, mayReadCached, type Owner } from './cachedAccess';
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
  floor: FloorView & { cachedFor?: string };
  package: SalePackage;
}
export type SnapshotKey = keyof SnapshotMap;

interface Stored<T> {
  denied?: true;
  value: T;
  savedAt: string;
}

const TICKETS = 'tickets';
/** Kapanan adisyonlar: yeniden başlayan kasa, başka kasanın eski listesinden gelen ödemeyi kabul etmesin. */
const CLOSED = 'closedTickets';
const CLOSED_TTL = 24 * 60 * 60 * 1000;
const CLOSED_LIMIT = 200;
export const OPS_TTL = 24 * 60 * 60 * 1000;

function opsKey(terminalId: string, membershipId: string): `ops:${string}` {
  return `ops:${JSON.stringify([terminalId, membershipId])}`;
}

/** Mutfağa gönderim sürümü artırmaz. Aynı sürümde geç gelen eski yanıt "gönderildi" bilgisini geri alır mı. */
export const losesSent = (prev: Ticket, next: Ticket): boolean =>
  !!prev.lines?.some((l) => l.sent === true && next.lines?.some((n) => n.id === l.id && n.sent === false));

type OpenMap = Record<string, Ticket>;
type ClosedMap = Record<string, { ticket: Ticket; at: number }>;

function ticketState(open: OpenMap, closed: ClosedMap, id: string) {
  const ticket = open[id] ?? closed[id]?.ticket;
  return ticket ? ticket.status + ':' + ticket.version : undefined;
}

export class Snapshots {
  private cache = new Map<string, Stored<unknown>>();
  private tickets: OpenMap = {};
  private closed: ClosedMap = {};
  // Yazma başarısızsa yalnız değişen hesapları, dayandıkları sürümle birlikte tut.
  private pending = new Map<string, string | undefined>();
  private ticketChain: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: PosDb, private readonly now: () => number = Date.now) {}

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

  async save<K extends SnapshotKey>(key: K, value: SnapshotMap[K], denied = false): Promise<void> {
    const s: Stored<SnapshotMap[K]> = { value, savedAt: new Date().toISOString(), ...(denied ? { denied: true } : {}) };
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
  async saveOps(terminalId: string, membershipId: string, value: TerminalOps | null, denied = false): Promise<void> {
    if (terminalId && membershipId) await this.save(opsKey(terminalId, membershipId), value, denied && !value);
  }

  /** Bu filtre yalnız yerel kopyalar için. Sunucunun süzdüğü güncel listeye uygulanmaz.
   * İzin kaydı eskise de açık kısıtı kaldırma. Eski sunucuda alan bulunmaz. */
  async cachedAccess(terminalId: string, membershipId: string): Promise<CachedAccess> {
    if (!terminalId || !membershipId) return 'denied';
    const record = await this.loadStored(opsKey(terminalId, membershipId));
    if (record?.denied) return 'denied';
    if (!record?.value?.can) return 'expired';
    const all = record.value.can.viewAllTickets;
    if (all === undefined) return this.validOps(record.savedAt) ? 'all' : 'expired';
    if (!all) return 'own';
    return record && this.validOps(record.savedAt) ? 'all' : 'expired';
  }

  async visibleCached<T extends Owner>(terminalId: string, membershipId: string, list: T[]): Promise<T[]> {
    if (!list.length) return [];
    const access = await this.cachedAccess(terminalId, membershipId);
    return list.filter(row => mayReadCached(access, membershipId, row));
  }

  private validOps(savedAt: string) {
    const age = this.now() - Date.parse(savedAt);
    return Number.isFinite(age) && age >= 0 && age < OPS_TTL;
  }

  /** Süresi geçmiş kayıttan işlem yetkisi verme. Yalnız kapalı yöntemleri koru. */
  async paymentRestrictions(terminalId: string, membershipId: string): Promise<string[] | null> {
    if (!terminalId || !membershipId) return null;
    const stored = await this.loadStored(opsKey(terminalId, membershipId));
    if (stored?.denied) return null;
    return stored?.value?.restrictedPaymentMethodIds ?? [];
  }

  async loadOps(terminalId: string, membershipId: string) {
    if (!terminalId || !membershipId) return null;
    const s = await this.loadStored(opsKey(terminalId, membershipId));
    if (!s?.value?.can) return null;
    const at = Date.parse(s.savedAt);
    if (!this.validOps(s.savedAt)) return null;
    return { ops: s.value, expiresAt: at + OPS_TTL };
  }

  private async ticketMap(): Promise<OpenMap> {
    if (!this.pending.size) {
      try {
        this.tickets = (await this.db.get<OpenMap>('snapshots', TICKETS)) ?? {};
      } catch { /* son bilinen hali kullan */ }
    }
    return this.tickets;
  }

  private async closedMap(): Promise<ClosedMap> {
    if (!this.pending.size) {
      try {
        this.closed = (await this.db.get<ClosedMap>('snapshots', CLOSED)) ?? {};
      } catch { /* son bilinen hali kullan */ }
    }
    return this.closed;
  }

  private writeTickets(mutate: (m: OpenMap, closed: ClosedMap) => void): Promise<void> {
    const run = this.ticketChain.then(async () => {
      let base: [OpenMap, ClosedMap] = [this.tickets, this.closed];
      const update = (open: OpenMap = {}, before: ClosedMap = {}): [OpenMap, ClosedMap] => {
        const m = { ...open };
        const closed = { ...before };
        base = [open, before];
        for (const [id, state] of this.pending) {
          // Başka sekme bu arada hesabı değiştirdiyse onun kaydını ezme.
          const waiting = this.tickets[id] ?? this.closed[id]?.ticket;
          // Kapanışı geri alma. Açık bir ara sürümden daha yeni ödeme varsa onu koru.
          const newer = open[id] && waiting && waiting.version > open[id].version;
          if (!newer && ticketState(open, before, id) !== state) continue;
          if (!newer && open[id] && this.tickets[id] && losesSent(open[id], this.tickets[id])) continue;
          if (this.tickets[id]) m[id] = this.tickets[id]; else delete m[id];
          if (this.closed[id]) closed[id] = this.closed[id]; else delete closed[id];
        }
        mutate(m, closed);
        const ids = Object.keys(closed);
        if (ids.length === Object.keys(before).length && ids.every(id => closed[id] === before[id])) return [m, before];
        const recent = Object.entries(closed).filter(([, c]) => this.now() - c.at < CLOSED_TTL)
          .sort((x, y) => x[1].at - y[1].at).slice(-CLOSED_LIMIT);
        return [m, Object.fromEntries(recent)];
      };
      // Sekmeye ait eski kopya başka sekmenin ödemesini ezmemeli.
      let next: [OpenMap, ClosedMap] | undefined;
      try {
        next = await this.db.updateSnapshotPair<OpenMap, ClosedMap>(TICKETS, CLOSED,
          (open, closed) => (next = update(open, closed)));
        this.pending.clear();
      } catch {
        if (!next) {
          // İşlem daha okunmadan kesildiyse bekleyen değişiklikler zaten bellekte.
          const m = { ...this.tickets }, closed = { ...this.closed };
          mutate(m, closed);
          next = [m, closed];
        } else {
          this.pending.clear();
        }
        const [open, before] = base;
        for (const id of new Set([...Object.keys(open), ...Object.keys(before), ...Object.keys(next[0]), ...Object.keys(next[1])])) {
          if (open[id] === next[0][id] && before[id] === next[1][id]) continue;
          if (!this.pending.has(id)) this.pending.set(id, ticketState(open, before, id));
        }
      }
      [this.tickets, this.closed] = next;
    });
    this.ticketChain = run.catch(() => undefined);
    return run;
  }

  /** Adisyonun son hali (açık değilse silinir). Yalnız daha yeni sürüm yazılır. */
  saveTicket(t: Ticket): Promise<void> {
    return this.writeTickets((m, closed) => {
      const gone = closed[t.id];
      if (t.status !== 'OPEN') {
        // Yeniden açılan hesabı gecikmiş bir kapanışla cihazdan silme.
        if (m[t.id] && t.version < m[t.id].version) return;
        delete m[t.id];
        if (!gone || t.version >= gone.ticket.version) closed[t.id] = { ticket: t, at: this.now() };
        return;
      }
      if (gone) {
        if (t.version <= gone.ticket.version) return;
        delete closed[t.id];
      }
      const prev = m[t.id];
      if (!prev || t.version > prev.version || (t.version === prev.version && !losesSent(prev, t))) m[t.id] = t;
    });
  }

  /** İstekten sonra başka bir sekmenin açtığı veya güncellediği hesapları da koru. */
  async openVersions(): Promise<ReadonlyMap<string, number>> {
    return new Map((await this.openTickets()).map(t => [t.id, t.version]));
  }

  /** Sunucunun açık adisyon listesi: listede olmayan (kapanmış) eski kayıtlar düşer. */
  async saveOpenTickets(list: Ticket[], limitedTo?: string, before?: ReadonlyMap<string, number>, complete = true): Promise<Ticket[]> {
    let accepted: Ticket[] = [];
    await this.writeTickets((m, closed) => {
      const ids = new Set(list.map((t) => t.id));
      for (const id of Object.keys(m)) {
        // Süzülmüş yanıtta başka görevlinin adisyonunun yokluğu kapanış kanıtı değildir.
        if (limitedTo !== undefined && !mayReadCached('own', limitedTo, m[id])) continue;
        if (complete && !ids.has(id) && (!before || before.get(id) === m[id].version)) delete m[id];
      }
      for (const t of list) {
        if (t.status !== 'OPEN') continue;
        // İstek sürerken başka sekme bu hesabı devretti veya açık listesinden düşürdü.
        // Yeni bir sorgu tekrar doğrulamadan eski tutarı kesintide kullanılabilir kılma.
        if (before?.has(t.id) && !m[t.id]) continue;
        const gone = closed[t.id];
        if (gone) {
          if (t.version <= gone.ticket.version) continue;
          delete closed[t.id];
        }
        const prev = m[t.id];
        // Liste özeti kalemsiz gelebilir: elde daha zengin hal varsa korunur.
        if (!prev || ((t.version > prev.version || (t.version === prev.version && !losesSent(prev, t))) && (t.lines?.length || !prev.lines?.length))) m[t.id] = t;
      }
      // Ekrana da aynı işlemde geçerli kalan satırları ver.
      accepted = list.flatMap(t => {
        const saved = m[t.id];
        if (t.status !== 'OPEN' || !saved) return [];
        if (saved.version <= t.version) return [t];
        // Başka sekme hesabı güncelledi veya devretti. Eski yanıt yeni sahibin izni değildir.
        if (limitedTo !== undefined && !mayReadCached('own', limitedTo, saved)) return [];
        return [saved];
      });
    });
    return accepted;
  }

  /** Bekleyen yazma bittiğinde disk kontrolünü yap. Başarısızsa yerel kopyayı koru. */
  finishTransfer(id: string, finish: (snapshotKey: string) => Promise<boolean>): Promise<boolean> {
    const run = this.ticketChain.then(async () => {
      if (!await finish(TICKETS)) return false;
      delete this.tickets[id];
      this.pending.delete(id);
      return true;
    });
    this.ticketChain = run.catch(() => undefined);
    return run;
  }

  removeTicket(id: string, version?: number): Promise<void> {
    return this.writeTickets((m) => {
      if (version === undefined || m[id]?.version === version) delete m[id];
    });
  }

  async ticket(id: string): Promise<Ticket | null> {
    await this.ticketChain;
    return (await this.ticketMap())[id] ?? null;
  }

  /** Arama ve sonraki sayfalar tam liste değildir. Kayıt silmeden geciken satırları uzlaştır. */
  async openPage(rows: Ticket[], limitedTo?: string, before?: ReadonlySet<string>): Promise<Ticket[]> {
    await this.ticketChain;
    const [open, closed] = await Promise.all([this.ticketMap(), this.closedMap()]);
    return rows.flatMap(row => {
      if (row.status !== 'OPEN') return [];
      const saved = open[row.id];
      // İstek sırasında başka sekmede devredilip cihazdan silinmiş olabilir.
      if (!saved && before?.has(row.id)) return [];
      const latest = saved && saved.version > row.version ? saved : row;
      const gone = closed[row.id];
      if (gone && gone.ticket.version >= latest.version) return [];
      if (latest !== row && limitedTo !== undefined && !mayReadCached('own', limitedTo, latest)) return [];
      return [latest];
    });
  }

  async openTickets(): Promise<Ticket[]> {
    await this.ticketChain;
    return Object.values(await this.ticketMap()).filter((t) => t.status === 'OPEN');
  }

  /** Son bir günde bu cihazda kapandığı görülen adisyonlar. */
  async closedTickets(): Promise<Ticket[]> {
    await this.ticketChain;
    return Object.values(await this.closedMap()).filter((c) => this.now() - c.at < CLOSED_TTL).map((c) => c.ticket);
  }

  async clear(): Promise<void> {
    await this.ticketChain;
    this.pending.clear();
    this.cache.clear();
    this.tickets = {};
    this.closed = {};
    try {
      await this.db.clear('snapshots');
    } catch {
      /* yok */
    }
  }
}
