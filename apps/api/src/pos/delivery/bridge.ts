import { randomUUID, createHash } from 'node:crypto';
import { BadGatewayException, BadRequestException, ConflictException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PullDto } from './delivery.dto';
import type { Connection, DeliveryPlatform, RemoteOrder } from './drivers';
import { transitions } from './workflow';

export const marketplaces = ['GETIR', 'YEMEKSEPETI', 'TRENDYOL', 'MIGROS'];
export const bridgeMode = () => process.env.DELIVERY_PLATFORM_DRIVER === 'bridge';
export const bridgeReasons = ['Ürün tükendi', 'Adres hizmet dışında', 'Kurye bulunamadı', 'Müşteri vazgeçti', 'Diğer'];
const malformed = () => new BadGatewayException('Platform yanıtı doğrulanamadı. İşlem durumunu kontrol edin.');
type Data = Record<string, unknown>;
const object = (v: unknown): v is Data => v !== null && typeof v === 'object' && !Array.isArray(v);

// Do not silently trim an ID and cancel a different order. Both lists use
// the same canonical form and the same character limit as PullDto.
const validExternalId = (value: unknown): value is string => typeof value === 'string' &&
  value.length > 0 && value === value.trim() && [...value].length <= 100 && !/\p{Cc}/u.test(value);

// Sort object fields so differently ordered JSON is a retry. Array order, notes,
// options and tender still matter. Store a digest rather than the source payload.
function fingerprint(entry: Data) {
  try {
    const value = JSON.stringify(entry, (_key, v) => object(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
    return createHash('sha256').update(value).digest('hex');
  } catch { throw malformed(); }
}

export function assertSameOrder(stored: unknown, incoming: unknown) {
  if (!object(stored) || !object(incoming) || stored.source !== 'bridge-v1' ||
      stored.remoteBranch !== incoming.remoteBranch || stored.total !== incoming.total ||
      (stored.fingerprint !== undefined && stored.fingerprint !== incoming.fingerprint)) {
    throw new ConflictException({ statusCode: 409, code: 'BRIDGE_ORDER_CONFLICT',
      message: 'Aynı sipariş numarası farklı mağaza veya içerikle geldi. Platformdaki siparişi karşılaştırın.' });
  }
}

async function parseReply(response: Response) {
  if (response.status !== 200 || !response.body || !/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    throw malformed();
  }
  const reader = response.body.getReader();
  const bytes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > 512 * 1024) {
      await reader.cancel();
      throw malformed();
    }
    bytes.push(value);
  }
  // Never repair a damaged order ID with a replacement character. Escaped
  // NUL and unpaired surrogates also cannot be persisted as PostgreSQL text.
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(bytes));
  return JSON.parse(text, (_key, value: unknown) => {
    if (typeof value === 'string' && /[\u0000\uD800-\uDFFF]/u.test(value)) throw malformed();
    return value;
  }) as unknown;
}

// ValidateNested alone accepts nested arrays, including empty ones, in
// place of an option. Reject ambiguous shapes before DTO transformation.
const optionList = (items: unknown) => items == null || (Array.isArray(items) && items.every(object));
const componentList = (items: unknown) => items == null || (Array.isArray(items) &&
  items.every(item => object(item) && optionList(item.options)));

// Only the operator configures the origin. No terminal parameter can supply a URL.
export class MarketplaceBridge implements DeliveryPlatform {
  private readonly base: string;
  constructor(private cfg: Connection, private token: string, private transport = fetch) {
    const origin = process.env.DELIVERY_BRIDGE_ORIGIN ?? '';
    if (!URL.canParse(origin) || !origin.startsWith('https://') || new URL(origin).origin !== origin ||
        !marketplaces.includes(cfg.platform) || !/^[a-zA-Z0-9_-]{1,80}$/.test(cfg.remoteBranch) ||
        !/^[\x21-\x7e]{1,300}$/.test(token)) {
      throw new BadRequestException('Platform köprüsü, şube kodu veya anahtar geçersiz.');
    }
    this.base = origin + '/v1/' + cfg.platform + '/' + cfg.remoteBranch;
  }

  private async request(path: string, body?: Data): Promise<Data> {
    const { platform, remoteBranch } = this.cfg;
    const headers: Record<string, string> = { Authorization: 'Bearer ' + this.token, Accept: 'application/json' };
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Idempotency-Key'] = createHash('sha256')
        .update(JSON.stringify([platform, remoteBranch, body.externalId, body.action])).digest('hex');
    }
    try {
      const response = await this.transport(this.base + path, {
        method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', headers,
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(4000),
      });
      const data = await parseReply(response);
      if (!object(data) || data.platform !== platform || data.remoteBranch !== remoteBranch || data.ok !== true ||
          (body && (data.externalId !== body.externalId || data.action !== body.action))) throw malformed();
      return data;
    } catch {
      // Neither raw upstream errors nor credentials are safe for a terminal.
      throw new BadGatewayException(body ? 'Platform onayı doğrulanamadı. Tekrar denemeden önce sipariş durumunu kontrol edin.' : 'Platform yanıtı doğrulanamadı. Şube ve bağlantıyı kontrol edin.');
    }
  }

  async test() { await this.request('/health'); return true; }

  async pullOrders(sample?: PullDto): Promise<RemoteOrder[]> {
    if (sample) throw new ConflictException('Yalnız açık platformdan sipariş alınabilir.');
    const batch = await this.pullBatch();
    if (batch.cancellations.length) throw new ConflictException('Platform iptalleri siparişlerle birlikte işlenmeli.');
    return batch.orders;
  }

  async pullBatch(): Promise<{ orders: RemoteOrder[]; cancellations: string[] }> {
    if (!this.cfg.enabled) throw new ConflictException('Yalnız açık platformdan sipariş alınabilir.');
    const { orders, cancellations = [] } = await this.request('/orders');
    if (!Array.isArray(cancellations) || cancellations.length > 20) throw malformed();
    const cancelled = new Set<string>();
    for (const id of cancellations) {
      if (!validExternalId(id) || cancelled.has(id)) throw malformed();
      cancelled.add(id);
    }
    // Let the transaction commit newly received cancellations before attempting
    // unrelated orders. Cache successful parsing so client operation IDs stay stable.
    const parse = () => this.parseOrders(orders, cancelled);
    let parsed = cancelled.size ? undefined : parse();
    return {
      cancellations: [...cancelled],
      get orders() { return parsed ??= parse(); },
    };
  }

  private parseOrders(orders: unknown, cancelled: ReadonlySet<string>): RemoteOrder[] {
    if (!Array.isArray(orders) || orders.length > 20) throw malformed();
    const ids = new Set<string>();
    const active: RemoteOrder[] = [];
    for (const entry of orders) {
      if (!object(entry)) throw malformed();
      const { total, items, externalId, ...fields } = entry;
      if (!validExternalId(externalId) || ids.has(externalId)) throw malformed();
      ids.add(externalId);
      // A stale, no-longer-mapped product must not block its own cancellation.
      if (cancelled.has(externalId)) continue;
      if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 ||
          !Array.isArray(items) || !items.length || items.length > 40 ||
          (fields.courier !== 'OWN' && fields.courier !== 'PLATFORM') ||
          (fields.addressId != null && !fields.customerId) ||
          (fields.orderType === 'DELIVERY' && fields.courier === 'OWN' && !fields.addressId) ||
          Object.keys(fields).some(k => !['orderType', 'paymentChannel', 'courier', 'customerId', 'addressId', 'note', 'promisedLocal'].includes(k))) throw malformed();
      const lines = items.map(item => {
        if (!object(item) || typeof item.code !== 'string' ||
            !optionList(item.options) || !componentList(item.components) ||
            Object.keys(item).some(k => !['code', 'quantity', 'note', 'options', 'components'].includes(k))) throw malformed();
        const { code, ...rest } = item;
        const match = this.cfg.mappings.find(m => m.code === code);
        if (!match) throw new ConflictException('Platform ürün kodunu katalogla eşleyin.');
        return { ...rest, menuItemId: match.itemId };
      });
      let order: PullDto;
      try {
        order = plainToInstance(PullDto, { ...fields, externalId, platform: this.cfg.platform, clientOpId: randomUUID(), items: lines });
        if (validateSync(order, { whitelist: true, forbidNonWhitelisted: true }).length) throw malformed();
      } catch { throw malformed(); }
      active.push({ order, externalId, courier: fields.courier, paymentChannel: order.paymentChannel, total,
        raw: { source: 'bridge-v1', remoteBranch: this.cfg.remoteBranch, total, fingerprint: fingerprint(entry) } });
    }
    return active;
  }

  async accept(externalId: string, minutes: number) { await this.request('/actions', { externalId, action: 'approve', minutes }); }
  async reject(externalId: string, reason: string) { await this.request('/actions', { externalId, action: 'reject', reason }); }
  async updateStatus(externalId: string, action: string, reason?: string) {
    if (!Object.hasOwn(transitions, action) || action === 'approve' || action === 'reject') throw new BadRequestException('Geçersiz platform işlemi.');
    await this.request('/actions', { externalId, action, ...(reason ? { reason } : {}) });
  }
  reasons() { return bridgeReasons; }
}
