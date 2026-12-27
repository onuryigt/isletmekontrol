import { BadRequestException, Injectable } from '@nestjs/common';
import { onCommit } from '../../db/request-context';
import type { Tx } from '../../db/prisma.service';
import { openConnectionSecret } from '../../pos-hub/secret';
import { terminalSettings } from '../profiles.service';
import { CARRIERS, PAYMENTS, PlatformDto, PROVIDERS, PullDto } from './delivery.dto';
import type { CourierRequest, CourierReceipt, CourierService } from './courier';
export type { CourierService } from './courier';
import { type BridgeRefund, MarketplaceBridge, bridgeMode, marketplaces } from './bridge';
import { LABELS } from './workflow';
import { type ChannelResult, traced } from './channel-trace';

export type Scope = { accountId: string; branchId: string };
export type Connection = Omit<PlatformDto, 'key'> & {
  secret: string; driver?: 'bridge';
  /** Platformun seçenek kodu ile bizim seçenek; bağlantı ekranı bu alanı bilmez. */
  optionMappings?: { code: string; optionId: string }[];
};

/** Recheck after loading the channel under the branch lock, even for queued polls. */
export function serverWatchEnabled(c: Connection | undefined | null, platform: string): c is Connection & { driver: 'bridge'; enabled: true; serverWatch: true } {
  return bridgeMode() && marketplaces.includes(platform) && c?.platform === platform &&
    c.driver === 'bridge' && c.enabled === true && c.serverWatch === true;
}

export type RemoteOrder = { total?: number; externalId: string; courier: string; paymentChannel: string; raw: object; order: PullDto };
export type HistoryRow = { externalId: string; total: number; cancelled: boolean };
export interface DeliveryPlatform {
  refunds?(externalId: string): Promise<BridgeRefund[]>;
  history?(from: string, until: string): Promise<HistoryRow[]>;
  test(): Promise<boolean>;
  pullOrders(sample?: PullDto): Promise<RemoteOrder[]>;
  pullBatch?(): Promise<{ orders: RemoteOrder[]; cancellations: string[] }>;
  accept(id: string, minutes: number): Promise<void>;
  reject(id: string, reason: string): Promise<void>;
  updateStatus(id: string, action: string, reason?: string): Promise<void>;
  reasons(): string[];
}
export interface CallerId { incomingCall(sample: string): Promise<string> }
export interface WaiterBellDriver { ring(tableId: string): Promise<string> }
export interface DeliveryPayment {
  collect(tx: Tx, input: Scope & { ticketId: string; paymentChannel: string; amount: number; alreadyPaid: boolean }): Promise<boolean>;
}
export interface Kitchen {
  send(job: Scope & { id: string; ticketId: string; lineIds?: string[]; print: boolean }): Promise<void>;
}
export interface FiscalReceipt {
  issue(orderId: string, lines: { taxRateBp: number; total: number }[]): Promise<boolean>;
}
export const connectionId = (s: Scope, platform: string) => [s.accountId, s.branchId, platform].join(':');
export const localReasons = ['Müşteri vazgeçti', 'Ürün tükendi', 'Adres bulunamadı', 'Diğer'];

export function normalizeOrder(sample: PullDto, config: Connection): RemoteOrder {
  const { platform, externalId, courier = 'PLATFORM', paymentChannel, productCode } = sample;
  if (platform !== config.platform || !PAYMENTS.includes(paymentChannel)) throw new BadRequestException('Platform veya ödeme kanalı geçersiz.');
  const mapped = productCode && config.mappings.find(m => m.code === productCode);
  if (productCode && !mapped) throw new BadRequestException('Platform ürününü katalogla eşleyin.');
  const items = sample.items.map((line, i) => mapped && !i ? { ...line, menuItemId: mapped.itemId } : line);
  // Sahte Getir yükünde 1 işletmenin, 2 platformun kuryesidir.
  const deliveryType = courier === 'OWN' ? 1 : 2;
  const kind = platform === 'GETIR' && !CARRIERS.includes(courier) ? (deliveryType === 1 ? 'OWN' : 'PLATFORM') : courier;
  return {
    externalId: externalId.trim(), courier: kind, paymentChannel, order: { ...sample, items },
    raw: { ...sample, remoteBranch: config.remoteBranch, ...(platform === 'GETIR' ? { deliveryType } : {}) }
  };
}

// Demo bağlantısı, üretimde mağaza ya da kurye onayı olarak kullanılamaz.
export function deliveryDemoEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.NODE_ENV !== 'production' && (env.DELIVERY_PLATFORM_DRIVER ?? 'fake') === 'fake';
}

export class FakeProvider implements DeliveryPlatform, CourierService {
  constructor(private config: Connection, private key: string, private log: (id: string, action: string) => void) { }
  async test() { return !!this.key.trim() && !!this.config.remoteBranch.trim() && this.key.trim() !== 'hata'; }
  async pullOrders(sample?: PullDto) { return sample ? [normalizeOrder(sample, this.config)] : []; }
  async accept(id: string, minutes: number) { this.log(id, 'approve:' + minutes); }
  async reject(id: string, reason: string) { this.log(id, 'reject:' + reason); }
  async updateStatus(id: string, action: string, reason?: string) { this.log(id, [action, reason].filter(Boolean).join(':')); }
  async call(orderId: string, ticketId: string) { this.log(orderId, 'call:' + ticketId); }
  // Yerel sınama kodları yalnız ilk denemeyi etkiler. Referans ve sorgu
  // sonucu aynı çağrı kimliğiyle süreç yeniden başladığında da değişmez.
  async request(input: CourierRequest): Promise<CourierReceipt> {
    if (input.attempt === 1 && this.config.remoteBranch === 'DEMO-RET') {
      this.log(input.deliveryId, 'courier-rejected');
      return { requestId: input.requestId, status: 'REJECTED' };
    }
    await this.call(input.deliveryId, input.ticketId);
    if (input.attempt === 1 && this.config.remoteBranch === 'DEMO-GECIKME') {
      return { requestId: input.requestId, status: 'PENDING' };
    }
    return { requestId: input.requestId, status: 'ACCEPTED', reference: 'TEST-' + input.requestId.slice(0, 12) };
  }
  async lookup({ requestId }: CourierRequest): Promise<CourierReceipt> {
    if (this.config.remoteBranch !== 'DEMO-GECIKME') return { requestId, status: 'PENDING' };
    return { requestId, status: 'ACCEPTED', reference: 'TEST-' + requestId.slice(0, 12) };
  }
  async cancel(input: CourierRequest, reference: string): Promise<CourierReceipt> {
    this.log(input.deliveryId, 'cancel');
    return { requestId: input.requestId, reference, status: 'CANCELLED' };
  }
  reasons() { return ['Ürün tükendi', 'Adres hizmet dışında', LABELS[this.config.platform] + ' · Kurye bulunamadı']; }
}

export class MemoryPush {
  readonly sent = new Map<string, { terminalId: string; kind: string; id: string }>();
  private devices = new Map<string, string>();
  attempts = 0;
  async register(s: Scope, terminalId: string, token: string) {
    for (let i = 0; i < 3; i++) {
      this.attempts++;
      if (await this.save(token).catch(() => false)) {
        this.devices.set(connectionId(s, terminalId), token);
        return { registered: true, attempts: i + 1 };
      }
    }
    return { registered: false, attempts: 3 };
  }
  async save(token: string) { return token !== 'fake-error'; }
  send(s: Scope, terminalId: string, kind: string, id: string) {
    const device = connectionId(s, terminalId);
    if (this.devices.has(device)) this.sent.set(device + ':' + id, { terminalId, kind, id });
  }
}

@Injectable()
export class DeliveryDrivers {
  readonly push = new MemoryPush();
  readonly actions: string[] = [];
  readonly kitchenJobs = new Map<string, Parameters<Kitchen['send']>[0]>();
  readonly receipts = new Map<string, { taxRateBp: number; total: number }[]>();
  payment: DeliveryPayment = { collect: async (_tx, input) => PAYMENTS.includes(input.paymentChannel) && input.amount >= 0 };
  kitchen: Kitchen = { send: async job => { onCommit(() => this.kitchenJobs.set(job.id, job)); } };
  fiscal: FiscalReceipt = {
    issue: async (id, lines) => {
      if (!deliveryDemoEnabled() || !lines.length || lines.some(l => !Number.isInteger(l.taxRateBp))) return false;
      onCommit(() => this.receipts.set(id, lines));
      return true;
    },
  };
  /** Platforma giden her isteğin sonucu; `ChannelRequestLog` bağlar. */
  record?: (s: Scope, platform: string, result: ChannelResult) => void;
  bell: WaiterBellDriver = { ring: async id => id };
  caller: CallerId = {
    incomingCall: async number => {
      if (process.env.NODE_ENV === 'production' || (process.env.CALLER_ID_DRIVER ?? 'fake') !== 'fake') throw new BadRequestException('Santral sürücüsü kurulmamış.');
      return number;
    }
  };

  // Gerçek sürücüler yalnız kendi sözleşmesini uygular. Anahtar şube bağlamında açılır.
  platform(s: Scope, c: Connection): DeliveryPlatform { return this.trace(s, c, this.open(s, c)); }
  private trace<T extends object>({ accountId, branchId }: Scope, { platform }: Connection, target: T): T {
    const { record } = this;
    return record ? traced(target, r => record({ accountId, branchId }, platform, r)) : target;
  }
  private open(s: Scope, c: Connection): DeliveryPlatform {
    if (bridgeMode() && c.driver === 'bridge') {
      const key = openConnectionSecret<string>(connectionId(s, c.platform) + ':bridge', c.secret);
      return new MarketplaceBridge(c, key);
    }
    if (c.driver || bridgeMode()) throw new BadRequestException('Bağlantı sürücüsü değişti. Platform anahtarını yeniden kaydedin.');
    return this.fake(s, c);
  }
  courier(s: Scope, c: Connection): CourierService { return this.trace<CourierService>(s, c, this.fake(s, c)); }
  provider(s: Scope, c: Connection): DeliveryPlatform | CourierService {
    return CARRIERS.includes(c.platform) ? this.courier(s, c) : this.platform(s, c);
  }
  private fake(s: Scope, c: Connection) {
    if (!PROVIDERS.includes(c.platform) || !deliveryDemoEnabled()) throw new BadRequestException('Sağlayıcı sürücüsü kurulmamış.');
    const scope = connectionId(s, c.platform);
    return new FakeProvider(c, openConnectionSecret<string>(scope, c.secret), (id, action) => onCommit(() => this.actions.push([scope, id, action].join(':'))));
  }

  async notify(tx: Tx, s: Scope, kind: string, id: string, waiter = false) {
    const terminals = await tx.posTerminal.findMany({ where: { branchId: s.branchId, revokedAt: null, pairedAt: { not: null } }, select: { id: true } });
    for (const t of terminals) {
      if (waiter && !(await terminalSettings(tx, t.id)).settings.waiterCalls) continue;
      onCommit(() => this.push.send(s, t.id, kind, id));
    }
  }
}
