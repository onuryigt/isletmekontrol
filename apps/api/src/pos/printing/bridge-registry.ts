/**
 * POS-6: bağlı cihaz köprülerinin süreç içi kaydı (docs/pos-6.md §4).
 *
 * Köprü (kasa ajanı ya da yerel kabuk) `hello` ile yeteneklerini bildirir,
 * `GET /pos/bridge/stream` ile canlı akışa bağlanır. Kayıt şube başına
 * hangi köprünün çevrimiçi olduğunu, hangi yazıcıları basabildiğini ve
 * cihaz komutlarının yanıt bekleyenlerini tutar.
 *
 * Çevrimiçi: canlı akışı açık ya da son `BRIDGE_SEEN_MS` içinde bir istek
 * yapmış (yalnız çekme kipinde çalışan köprü). İşler yalnız canlı akışı
 * açık köprüye itilir; çekme kipindeki köprü işini `GET /pos/bridge/jobs`
 * ile alır.
 *
 * Tek API süreci varsayımı (PosEventsService gibi): birden çok süreçte
 * köprü bir sürece bağlanır; iş ve komutun o sürece yönlendirilmesi için
 * PostgreSQL LISTEN/NOTIFY gerekir (docs/pos-6.md §6 Yapılmayanlar).
 */
import { Injectable } from '@nestjs/common';

export interface BridgePrintCap {
  id?: string | null;
  name?: string | null;
  connection?: string | null;
}

export interface BridgeCapabilities {
  print: BridgePrintCap[];
  drawer: boolean;
  bell: boolean;
  barcode: boolean;
  scale: boolean;
  customerDisplay: boolean;
  beep: boolean;
  ecr: unknown[];
  /** Terazi panelden kurulabiliyor. Eski köprü bu üç alanı bildirmez. */
  scaleSetup?: boolean;
  /** Köprü bilgisayarında takılı seri bağlantı noktaları. */
  scalePorts?: string[];
  device?: { system: string; processor: string; memoryMb: number | null };
}

export const EMPTY_CAPABILITIES: BridgeCapabilities = {
  print: [],
  drawer: false,
  bell: false,
  barcode: false,
  scale: false,
  customerDisplay: false,
  beep: false,
  ecr: [],
};

export const SERIAL_PORT = /^(COM\d{1,3}|\/dev\/[\w.-]{1,90})$/;
const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 80) : '');

/** Gelen yetenek nesnesini güvenli biçime çevirir (bilinmeyen alanlar atılır). */
export function parseCapabilities(raw: unknown): BridgeCapabilities {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const device = o.device && typeof o.device === 'object' ? (o.device as Record<string, unknown>) : null;
  const print = Array.isArray(o.print)
    ? o.print
        .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
        .slice(0, 50)
        .map((p) => ({
          id: typeof p.id === 'string' ? p.id.slice(0, 100) : null,
          name: typeof p.name === 'string' ? p.name.slice(0, 100) : null,
          connection: typeof p.connection === 'string' ? p.connection.slice(0, 20) : null,
        }))
    : [];
  return {
    print,
    drawer: o.drawer === true,
    bell: o.bell === true,
    barcode: o.barcode === true,
    scale: o.scale === true,
    customerDisplay: o.customerDisplay === true,
    beep: o.beep === true,
    ecr: Array.isArray(o.ecr) ? o.ecr.slice(0, 10) : [],
    ...(o.scaleSetup === true
      ? { scaleSetup: true, scalePorts: Array.isArray(o.scalePorts) ? o.scalePorts.filter((p): p is string => typeof p === 'string' && SERIAL_PORT.test(p)).slice(0, 32) : [] }
      : {}),
    ...(device ? { device: { system: text(device.system), processor: text(device.processor), memoryMb: Number.isInteger(device.memoryMb) && Number(device.memoryMb) > 0 ? Number(device.memoryMb) : null } } : {}),
  };
}

/** Komut türü → gereken yetenek. BEEP için köprünün bağlı olması yeter. */
export const COMMAND_CAPABILITY: Record<string, keyof BridgeCapabilities | null> = {
  DRAWER_OPEN: 'drawer',
  BELL: 'bell',
  SCALE_READ: 'scale',
  SCALE_SETUP: 'scaleSetup',
  SCALE_PORTS: 'scaleSetup',
  DISPLAY: 'customerDisplay',
  BEEP: null,
};

export const BRIDGE_SEEN_MS = 45_000;
export const SERVICE_SIGNAL_MS = 6000;

type Sender = (event: string, data: unknown) => void;

export interface BridgeConn {
  pairedAtMs?: number;
  accountId: string;
  branchId: string;
  terminalId: string;
  terminalName: string;
  bridgeId: string;
  version: string | null;
  platform: string | null;
  capabilities: BridgeCapabilities;
  lastSeenAt: number;
  streams: Set<Sender>;
}

export interface CommandAnswer {
  ok: boolean;
  errorCode?: string | null;
  error?: string | null;
  data?: unknown;
}

export interface ScaleReading {
  weightKg: number;
  stable: boolean;
  at: string;
  bridgeTerminalId: string;
}

export function printerMatches(cap: BridgePrintCap, printer: { id: string; name: string }): boolean {
  if (cap.id && cap.id === printer.id) return true;
  return !!cap.name && cap.name.trim().toLocaleLowerCase('tr-TR') === printer.name.trim().toLocaleLowerCase('tr-TR');
}

@Injectable()
export class PosBridgeRegistry {
  private readonly bridges = new Map<string, BridgeConn>();
  private readonly waiters = new Map<string, (a: CommandAnswer) => void>();
  /** Köprü başına son tartı okuması (SCALE olayı). */
  readonly lastScale = new Map<string, ScaleReading>();
  seenMs = BRIDGE_SEEN_MS;

  upsert(c: Omit<BridgeConn, 'streams' | 'lastSeenAt'>, now = Date.now()): BridgeConn {
    const prev = this.bridges.get(c.terminalId);
    // A replacement device has no durable record of what the old one printed.
    if (prev && prev.pairedAtMs !== c.pairedAtMs) this.remove(c.terminalId);
    const conn: BridgeConn = {
      ...c,
      lastSeenAt: now,
      streams: this.bridges.get(c.terminalId)?.streams ?? new Set(),
    };
    this.bridges.set(c.terminalId, conn);
    return conn;
  }

  get(terminalId: string): BridgeConn | undefined {
    return this.bridges.get(terminalId);
  }

  touch(terminalId: string, now = Date.now()) {
    const c = this.bridges.get(terminalId);
    if (c) c.lastSeenAt = now;
  }

  /** Canlı akış bağlandı; dönen işlev bağlantıyı kayıttan çıkarır. */
  attach(terminalId: string, send: Sender): () => void {
    const c = this.bridges.get(terminalId);
    if (!c) return () => undefined;
    // A reconnect can overlap a half-open socket. Only one socket may
    // receive physical side effects such as printing or opening the drawer.
    c.streams.clear();
    c.streams.add(send);
    c.lastSeenAt = Date.now();
    return () => {
      c.streams.delete(send);
      c.lastSeenAt = Date.now();
    };
  }

  /** Testte: bütün kayıtları unut. */
  clear() {
    this.bridges.clear();
    this.lastScale.clear();
  }

  /** Testte ya da eşleme kaldırılınca: köprüyü düşür. */
  remove(terminalId: string) {
    this.bridges.get(terminalId)?.streams.clear();
    this.lastScale.delete(terminalId);
    this.bridges.delete(terminalId);
  }

  isStreaming(c: BridgeConn) {
    return c.streams.size > 0;
  }

  isOnline(c: BridgeConn, now = Date.now()) {
    return c.streams.size > 0 || now - c.lastSeenAt < this.seenMs;
  }

  /** Yazıcı işlerini yönlendiren süreden bağımsız terminal göstergesi. */
  signalRemaining(scope: { accountId: string; branchId: string }, id: string, now = Date.now()) {
    const bridge = this.get(id);
    if (!bridge || bridge.accountId !== scope.accountId || bridge.branchId !== scope.branchId) return 0;
    if (this.isStreaming(bridge)) return SERVICE_SIGNAL_MS;
    return Math.max(0, SERVICE_SIGNAL_MS - (now - bridge.lastSeenAt));
  }

  forBranch(branchId: string, now = Date.now()): BridgeConn[] {
    return [...this.bridges.values()].filter((c) => c.branchId === branchId && this.isOnline(c, now));
  }

  canPrint(c: BridgeConn, printer: { id: string; name: string; bridgeTerminalId: string | null }): boolean {
    if (printer.bridgeTerminalId && printer.bridgeTerminalId !== c.terminalId) return false;
    return c.capabilities.print.some((p) => printerMatches(p, printer));
  }

  /**
   * Yazıcıyı basabilecek çevrimiçi köprü. Canlı akışı açık olan önce gelir
   * (iş hemen itilir); yalnız çekme kipindeki köprü işi kendisi çeker.
   */
  findForPrinter(
    printer: {
      id: string;
      name: string;
      branchId: string;
      bridgeTerminalId: string | null;
    },
    now = Date.now(),
  ): { conn: BridgeConn; push: boolean } | null {
    const able = this.forBranch(printer.branchId, now).filter((c) => this.canPrint(c, printer));
    const streaming = able.find((c) => this.isStreaming(c));
    if (streaming) return { conn: streaming, push: true };
    return able[0] ? { conn: able[0], push: false } : null;
  }

  /** Köprünün canlı akışına olay yollar; akış yoksa false. */
  push(terminalId: string, event: string, data: unknown, pairedAtMs?: number): boolean {
    const c = this.bridges.get(terminalId);
    if (!c || !c.streams.size || (pairedAtMs !== undefined && pairedAtMs !== c.pairedAtMs)) return false;
    let sent = false;
    for (const send of c.streams) {
      try {
        send(event, data);
        sent = true;
      } catch {
        /* kopmuş akış kendi kapanışında temizlenir */
      }
    }
    return sent;
  }

  /** Komut yanıtını bekler; süre dolarsa null. */
  waitCommand(id: string, ms: number): Promise<CommandAnswer | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        resolve(null);
      }, ms);
      this.waiters.set(id, (a) => {
        clearTimeout(timer);
        this.waiters.delete(id);
        resolve(a);
      });
    });
  }

  resolveCommand(id: string, a: CommandAnswer): boolean {
    const w = this.waiters.get(id);
    if (!w) return false;
    w(a);
    return true;
  }
}
