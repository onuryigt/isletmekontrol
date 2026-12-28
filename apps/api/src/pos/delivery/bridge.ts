import { randomUUID, createHash } from 'node:crypto';
import { BadGatewayException, BadRequestException, ConflictException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { tmsg } from '../../i18n/msg';
import { PullDto } from './delivery.dto';
import type { Connection, DeliveryPlatform, HistoryRow, RemoteOrder } from './drivers';
import { transitions } from './workflow';

export const marketplaces = ['GETIR', 'YEMEKSEPETI', 'TRENDYOL', 'MIGROS'];
export const bridgeMode = () => process.env.DELIVERY_PLATFORM_DRIVER === 'bridge';
export const bridgeReasons = ['Ürün tükendi', 'Adres hizmet dışında', 'Kurye bulunamadı', 'Müşteri vazgeçti', 'Diğer'];
const malformed = () => new BadGatewayException('Platform yanıtı doğrulanamadı. İşlem durumunu kontrol edin.');
type Data = Record<string, unknown>;
/** Dışarıdan gelen kod kişiye gösterilir: tek satır ve kısa. */
const shown = (code: string) => code.replace(/\p{C}+/gu, ' ').trim().slice(0, 80);
const object = (v: unknown): v is Data => v !== null && typeof v === 'object' && !Array.isArray(v);

// Do not silently trim an ID and cancel a different order. Both lists use
// the same canonical form and the same character limit as PullDto.
const validExternalId = (value: unknown): value is string => typeof value === 'string' &&
  value.length > 0 && value === value.trim() && [...value].length <= 100 && !/\p{Cc}/u.test(value);

// Compare real UTC instants. Date.parse alone normalizes invalid dates (e.g. 30 February).
function historyTime(value: unknown): number {
  if (typeof value !== 'string') throw malformed();
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!parts) throw malformed();
  const iso = parts[1] + '.' + (parts[2] ?? '').padEnd(3, '0') + 'Z';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== iso) throw malformed();
  return ms;
}

export type BridgeRefund = { reference: string; amount: number; state: 'PENDING' | 'SUCCEEDED' | 'FAILED' };
const refundKeys = new Set(['ok', 'platform', 'remoteBranch', 'externalId', 'complete', 'count', 'refunds']);
const refundRowKeys = new Set(['reference', 'amount', 'state']);
const validRefundId = (value: unknown): value is string => validExternalId(value) &&
  !/[\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD]/u.test(value);

// A new order must be addressable by the history, reconciliation and refund APIs.
// Keep cancellation matching backward-compatible for already imported legacy IDs.
export const orderReferencePattern = /^[^;"\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD]+$/u;
const reconcilableId = (value: unknown): value is string => validExternalId(value) && orderReferencePattern.test(value);

const historyKeys = new Set(['ok', 'platform', 'remoteBranch', 'from', 'until', 'page', 'pages', 'count', 'snapshot', 'rows']);
const historyRowKeys = new Set(['externalId', 'total', 'cancelled', 'createdAt']);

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
    let code = 'UNREACHABLE';
    try {
      const response = await this.transport(this.base + path, {
        method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', headers,
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(4000),
      });
      code = response.status === 200 ? 'INVALID_REPLY' : `HTTP_${response.status}`;
      const data = await parseReply(response);
      if (!object(data) || data.platform !== platform || data.remoteBranch !== remoteBranch || data.ok !== true ||
          (body && (data.externalId !== body.externalId || data.action !== body.action))) throw malformed();
      return data;
    } catch (e) {
      if ((e as Error)?.name === 'TimeoutError') code = 'TIMEOUT';
      // Neither raw upstream errors nor credentials are safe for a terminal.
      throw new BadGatewayException(body ? 'Platform onayı doğrulanamadı. Tekrar denemeden önce sipariş durumunu kontrol edin.' : 'Platform yanıtı doğrulanamadı. Şube ve bağlantıyı kontrol edin.', { cause: code });
    }
  }

  async test() { await this.request('/health'); return true; }

  async refunds(externalId: string): Promise<BridgeRefund[]> {
    if (!this.cfg.enabled) throw new ConflictException('İade sorgusu için kanal açık olmalı.');
    if (!reconcilableId(externalId)) throw new BadRequestException('Sipariş numarası geçersiz.');
    const data = await this.request('/refunds?' + new URLSearchParams({ externalId }));
    const { refunds, count } = data;
    if (Object.keys(data).some(key => !refundKeys.has(key)) ||
        data.externalId !== externalId || data.complete !== true ||
        !Array.isArray(refunds) || count !== refunds.length || refunds.length > 100) throw malformed();

    const seen = new Set<string>();
    return refunds.map((row): BridgeRefund => {
      if (!object(row) || Object.keys(row).some(key => !refundRowKeys.has(key))) throw malformed();
      const { reference, amount, state } = row;
      if (!validRefundId(reference) || seen.has(reference) ||
          typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0 ||
          (state !== 'PENDING' && state !== 'SUCCEEDED' && state !== 'FAILED')) throw malformed();
      seen.add(reference);
      return { reference, amount, state };
    });
  }

  async history(from: string, until: string): Promise<HistoryRow[]> {
    if (!this.cfg.enabled) throw new ConflictException('Geçmiş siparişler için kanal açık olmalı.');
    const start = historyTime(from), end = historyTime(until);
    if (start >= end) throw malformed();

    const result: HistoryRow[] = [];
    const ids = new Set<string>();
    let expected: { snapshot: string; pages: number; count: number } | undefined;
    for (let page = 1; page <= 5; page++) {
      const params = new URLSearchParams({ from, until, page: String(page) });
      const data = await this.request('/history?' + params);
      const { snapshot, pages, count, rows } = data;
      if (Object.keys(data).some(key => !historyKeys.has(key)) ||
          data.from !== from || data.until !== until || data.page !== page ||
          typeof snapshot !== 'string' || !snapshot || snapshot.trim() !== snapshot ||
          [...snapshot].length > 128 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(snapshot) ||
          typeof pages !== 'number' || !Number.isInteger(pages) || pages < page || pages > 5 ||
          typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > 500 ||
          !Array.isArray(rows) || rows.length > 100 || (!rows.length && (count !== 0 || pages !== 1))) throw malformed();

      expected ??= { snapshot, pages, count };
      if (snapshot !== expected.snapshot || pages !== expected.pages || count !== expected.count) throw malformed();
      // Each remaining page must contribute 1–100 rows. Do not request more
      // data when the declared total can no longer be reached.
      const seen = result.length + rows.length;
      if (seen + pages - page > count || seen + (pages - page) * 100 < count) throw malformed();
      for (const row of rows) {
        if (!object(row) || Object.keys(row).some(key => !historyRowKeys.has(key))) throw malformed();
        const { externalId, total, cancelled, createdAt } = row;
        const created = historyTime(createdAt);
        if (created < start || created >= end ||
            !reconcilableId(externalId) || ids.has(externalId) ||
            typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 || total > 2147483647 ||
            typeof cancelled !== 'boolean') throw malformed();
        ids.add(externalId);
        result.push({ externalId, total, cancelled });
      }
      if (page === pages) return result;
    }
    throw malformed();
  }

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
      if (!reconcilableId(externalId) || typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 || total > 2147483647 ||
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
        if (!match) throw new ConflictException(tmsg('Platform ürün kodunu katalogla eşleyin: {kod}', { kod: shown(code) }));
        return { ...this.withOptions(rest), menuItemId: match.itemId,
          ...(Array.isArray(rest.components) ? { components: (rest.components as Data[]).map(c => this.withOptions(c)) } : {}) };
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

  /** Seçenek platformun koduyla ya da (eski ortak) bizim kimliğimizle gelir; ikisi birlikte gelmez. */
  private withOptions(row: Data): Data {
    if (!Array.isArray(row.options)) return row;
    return { ...row, options: (row.options as Data[]).map(option => {
      if (!Object.hasOwn(option, 'code')) return option;
      const { code, ...rest } = option;
      if (typeof code !== 'string' || Object.hasOwn(rest, 'optionId')) throw malformed();
      const match = this.cfg.optionMappings?.find(m => m.code === code);
      if (!match) throw new ConflictException(tmsg('Platform seçenek kodunu katalogla eşleyin: {kod}', { kod: shown(code) }));
      return { ...rest, optionId: match.optionId };
    }) };
  }

  async accept(externalId: string, minutes: number) { await this.request('/actions', { externalId, action: 'approve', minutes }); }
  async reject(externalId: string, reason: string) { await this.request('/actions', { externalId, action: 'reject', reason }); }
  async updateStatus(externalId: string, action: string, reason?: string) {
    if (!Object.hasOwn(transitions, action) || action === 'approve' || action === 'reject') throw new BadRequestException('Geçersiz platform işlemi.');
    await this.request('/actions', { externalId, action, ...(reason ? { reason } : {}) });
  }
  reasons() { return bridgeReasons; }
}
