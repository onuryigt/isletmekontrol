/**
 * https://developers.gopos.com.tr/ — şube anahtarlı, yalnızca okuma yapan Veri API.
 * Katalog ve zarf belgeli. Satır şeması yayımlanmadığı için aşağıdaki TL sözleşmesi
 * anonim bir ihracatla doğrulanmalı. Eşleşmeyen gün hiçbir kısmi sonuç üretmez.
 */
import { createHash } from 'node:crypto';
import { addDays, formatHm, zonedInstant } from '../../common/clock';
import { normalizeMobile } from '../../sales/customer-ref';
import { NormalizedSale, orderTypeOf, paymentMethodOf } from '../../sales/normalized';
import { secretHint } from '../secret';
import { AdapterError, Json, PullAdapter, PullContext } from './types';
import { tmsg } from '../../i18n/msg';

interface Config { startDate: string; endDate: string; storeGoId: string }
interface Secret { apiKey: string }
type Context = PullContext<Config, Secret>;
const url = 'https://data.gopos.com.tr/v2/integration/data/fetch';
const orders = 'pos.get-orders-by-date';
const paymentTypes = 'paymenttype.getall';
const taxes = 'tax.get-all';
const required = [orders, paymentTypes, taxes];

function invalid(message = tmsg('GoPOS satış alanları doğrulanamadı. Anonim bir örnekle alan eşlemesini kontrol edin.')): never {
  throw new AdapterError(message, 'BAD_RESPONSE');
}

function object(v: unknown): Json {
  if (!v || typeof v !== 'object' || Array.isArray(v)) invalid();
  return v as Json;
}

function rows(v: unknown): Json[] {
  if (!Array.isArray(v)) invalid();
  return v.map(object);
}

function text(v: unknown) {
  return typeof v === 'string' ? v.trim() : '';
}

function id(v: unknown) {
  const value = Number.isSafeInteger(v) ? String(v) : text(v);
  if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(value)) invalid();
  return value;
}

function day(v: unknown) {
  const value = text(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || addDays(value, 0) !== value)
    throw new AdapterError(tmsg('GoPOS tarihi YYYY-AA-GG biçiminde olmalı.'), 'CONFIG');
  return value;
}

// TL → kuruş. Boş tutar, hassasiyet kaybı ve işaret belirsizliği işlemeyi durdurur.
function money(v: unknown) {
  const s = typeof v === 'number' ? String(v) : text(v);
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(s)) invalid();
  const [tl, fraction = ''] = s.split('.');
  const amount = Number(tl) * 100 + Number(fraction.padEnd(2, '0'));
  if (amount > 2_147_483_647) invalid();
  return amount;
}

function amount(row: Json) {
  const value = money(row.total ?? row.totalAmount);
  if (row.totalAmount != null && money(row.totalAmount) !== value) invalid();
  return value;
}

// Aynı ürün veya ödeme yöntemi birden fazla satırda bulunabilir. Yalnız kayıt
// kimlikleri tekildir. Sipariş ve mağaza kimliği varsa üst kayıtla uyuşmalı.
function children(input: unknown, key: string, order: string, store: string) {
  const result = rows(input);
  const seen = new Set<string>();
  for (const child of result) {
    if ((child.storeGoId != null && id(child.storeGoId) !== store) ||
        (child.orderId != null && id(child.orderId) !== order)) invalid();
    const ref = child[key] ?? child.id;
    if (ref == null) continue;
    const value = id(ref);
    if (seen.has(value)) invalid(tmsg('GoPOS aynı satır veya ödeme kimliğini yineledi. Gün aktarılmadı.'));
    seen.add(value);
  }
  return result;
}

function checkComplete(data: Json) {
  if (data.hasMore === true || data.truncated === true || data.partial === true ||
      (data.nextCursor != null && data.nextCursor !== '')) {
    invalid(tmsg('GoPOS eksik veya sayfalanmış sonuç döndürdü. Gün aktarılmadı.'));
  }
}

async function read(ctx: Context, body: unknown[]): Promise<Json> {
  let res: Response;
  try {
    res = await ctx.fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25_000),
      headers: { 'X-Api-Key': ctx.secret.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AdapterError(tmsg('GoPOS Veri API bağlantısı kurulamadı.'), 'NETWORK');
  }
  if ([401, 403].includes(res.status)) throw new AdapterError(tmsg('GoPOS şube anahtarını kontrol edin.'), 'AUTH');
  if (res.status === 402) throw new AdapterError(tmsg('GoPOS API Entegrasyon modülü etkin değil.'), 'PACKAGE');
  if (res.status === 429) throw new AdapterError(tmsg('GoPOS istek sınırına ulaşıldı.'), 'RATE_LIMIT', 60);
  if (!res.ok) throw new AdapterError(tmsg('GoPOS Veri API isteği başarısız.'), res.status >= 500 ? 'NETWORK' : 'BAD_RESPONSE');
  if (res.status === 206) invalid(tmsg('GoPOS kısmi yanıt döndürdü. Gün aktarılmadı.'));
  const data = object(await res.json().catch(() => invalid()));
  checkComplete(data);
  if (data.success !== true || (data.errors != null && Object.keys(object(data.errors)).length))
    invalid(tmsg('GoPOS eksik sonuç döndürdü. Satış, ödeme ve vergi izinlerini kontrol edin.'));
  return data;
}

function catalog(data: unknown) {
  const map = new Map<string, Json>();
  for (const row of rows(data)) {
    const key = id(row.id);
    if (map.has(key)) invalid();
    map.set(key, row);
  }
  return map;
}

function sale(row: Json, branchId: string, store: string, methods: Map<string, Json>, rates: Map<string, Json>): NormalizedSale {
  if (row.storeGoId != null && id(row.storeGoId) !== store) invalid();
  if (row.currency != null && row.currency !== 'TRY') invalid();
  const order = id(row.orderId ?? row.id);
  const status = text(row.status).toUpperCase();
  const kind = text(row.type).toUpperCase();
  if (!['CLOSED', 'COMPLETED', 'PAID', 'CANCELLED', 'CANCELED', 'REFUNDED', 'RETURNED'].includes(status) ||
      !['', 'SALE', 'RETURN', 'REFUND'].includes(kind) || row.isDeleted || row.isCancelled || row.isRefunded) invalid();
  const when = text(row.closedAt ?? row.soldAt);
  const soldAt = new Date(when);
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(when) || !Number.isFinite(+soldAt) ||
      addDays(when.slice(0, 10), 0) !== when.slice(0, 10)) invalid();
  const cancelled = status.startsWith('CANCEL');
  const total = amount(row);
  const discountTotal = money(row.discountTotal ?? 0);
  const serviceCharge = money(row.serviceCharge ?? 0);
  if (row.items != null && row.orderItems != null) invalid(tmsg('GoPOS iki ürün listesi döndürdü. Alan eşlemesini kontrol edin.'));
  const items = children(row.items ?? row.orderItems, 'orderItemId', order, store).map(item => {
    const name = text(item.productName ?? item.name);
    const raw = typeof item.quantity === 'number' ? String(item.quantity) : text(item.quantity);
    if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(raw)) invalid();
    const quantity = Number(raw);
    if (!name || !Number.isFinite(quantity) || quantity <= 0 || item.isCancelled || item.isDeleted) invalid();
    const tax = item.taxId == null ? undefined : rates.get(id(item.taxId));
    if (item.taxId != null && !tax) invalid();
    const rate = item.taxRatePercent ?? tax?.ratePercent;
    const taxRateBp = rate == null ? null : money(rate);
    if (taxRateBp != null && taxRateBp > 10_000) invalid();
    const unitPrice = money(item.unitPrice);
    const line = amount(item);
    const discount = money(item.discountTotal ?? 0);
    // Binde miktarı tam sayıya çevirip yarım kuruşu yukarı yuvarla.
    const [whole, fraction = ''] = raw.split('.');
    const milli = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
    const gross = (BigInt(unitPrice) * milli + 500n) / 1000n;
    if (!cancelled && (gross > 2_147_483_647n || gross !== BigInt(line + discount)))
      invalid(tmsg('GoPOS ürün miktarı, birim fiyatı ve satır indirimi toplamla uyuşmuyor. Gün aktarılmadı.'));
    return {
      name, quantity, unitPrice, total: line,
      ...(discount ? { discountTotal: discount, grossTotal: line + discount } : {}),
      category: text(item.categoryName) || null, productCode: text(item.productCode) || null,
      taxRateBp, taxLabel: text(tax?.name) || null,
    };
  });
  const payments = children(row.payments, 'paymentId', order, store).map(p => {
    if (p.isDeleted || p.isCancelled || (p.status != null && !['SUCCESS', 'PAID', 'COMPLETED'].includes(text(p.status).toUpperCase()))) invalid();
    const label = text(p.paymentTypeName) || text(methods.get(id(p.paymentTypeId))?.name);
    if (!label) invalid();
    return { method: paymentMethodOf(label), label, amount: money(p.amount) };
  });
  if (!cancelled && (!items.length ||
    items.reduce((sum, item) => sum + item.total, 0) + serviceCharge - discountTotal !== total ||
    payments.reduce((sum, p) => sum + p.amount, 0) !== total))
    invalid(tmsg('GoPOS satırları, indirimler ve tahsilatlar uyuşmuyor. Gün aktarılmadı.'));
  return {
    branchId, externalId: 'gopos:' + store + ':' + order,
    receiptNo: Number.isSafeInteger(row.receiptNo) ? String(row.receiptNo) : text(row.receiptNo) || null,
    soldAt, closedAt: soldAt, status: cancelled ? 'CANCELLED' : 'COMPLETED',
    type: ['RETURN', 'REFUND'].includes(kind) || ['REFUNDED', 'RETURNED'].includes(status) ? 'RETURN' : 'SALE',
    total, discountTotal, serviceCharge, taxTotal: row.taxTotal == null ? null : money(row.taxTotal),
    items, payments, orderType: orderTypeOf(text(row.orderType)), channel: text(row.channel) || null,
    staffName: text(row.staffName) || null, tableName: text(row.tableName) || null,
    // This source field is never a loyalty code. Invalid or landline numbers
    // must not fall through to the writer's plaintext member-code fallback.
    customer: normalizeMobile(Number.isSafeInteger(row.customerPhone) ? String(row.customerPhone) : text(row.customerPhone)),
  };
}

export const goposAdapter: PullAdapter<Config, Secret> = {
  key: 'GOPOS', label: 'GoPOS',
  note: 'Şubeye özel Veri API anahtarı gerekir. Önce anonim örnekle TL, tarih ve ödeme alanlarını doğrulayın.',
  parseConfig(input) {
    const c = (input ?? {}) as Json;
    const startDate = day(c.startDate);
    const endDate = day(c.endDate);
    const storeGoId = text(c.storeGoId);
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(storeGoId)) throw new AdapterError(tmsg('GoPOS şube kimliği gerekli.'), 'CONFIG');
    if (endDate && endDate < startDate) throw new AdapterError(tmsg('Bitiş tarihi başlangıçtan önce olamaz.'), 'CONFIG');
    return { startDate, endDate, storeGoId };
  },
  parseSecret(input) {
    const apiKey = text((input as Json | null)?.apiKey);
    if (!/^[!-~]{16,4096}$/.test(apiKey)) throw new AdapterError(tmsg('Geçerli bir GoPOS şube anahtarı gerekli.'), 'CONFIG');
    return { apiKey };
  },
  secretHint: secret => secretHint(secret.apiKey),
  publicConfig: ({ startDate, endDate, storeGoId }) => ({ startDate, endDate, storeGoId }),
  async test(ctx) {
    const names = rows((await read(ctx, [])).catalog).map(entry => text(entry.name));
    const missing = required.filter(key => !names.includes(key));
    if (missing.length) throw new AdapterError(tmsg('GoPOS kataloğunda eksik izinler var — {izinler}', { izinler: missing.join(', ') }), 'PACKAGE');
    const sample = await goposAdapter.pull({ ...ctx, state: null });
    const completed = sample.sales.filter(s => s.status !== 'CANCELLED');
    const returns = completed.filter(s => s.type === 'RETURN');
    const refunded = returns.reduce((sum, s) => sum + s.total, 0);
    const gross = completed.filter(s => s.type === 'SALE').reduce((sum, s) => sum + s.total, 0);
    const net = gross - refunded;
    return {
      message: ctx.config.startDate + ' günü için ' + sample.sales.length + ' adisyon, net ' +
        (net / 100).toFixed(2) + ' TL. ' +
        (completed.length - returns.length) + ' satış (' + (gross / 100).toFixed(2) + ' TL), ' +
        returns.length + ' iade (' + (refunded / 100).toFixed(2) + ' TL), ' +
        (sample.sales.length - completed.length) + ' iptal. İş günü sınırı ' + formatHm(ctx.dayShift ?? 0) +
        ' (' + ctx.timeZone + '). ' + (completed.length ? 'GoPOS gün sonuyla karşılaştırın.' : 'Satır eşlemesi doğrulanamadı.') +
        ' Veri kaydedilmedi.',
      requests: 2,
    };
  },
  async pull(ctx) {
    const { startDate, endDate } = ctx.config;
    const dayShift = ctx.dayShift ?? 0;
    const timeZone = ctx.timeZone;
    // Older cursors were written with local midnight boundaries. Do not silently
    // resume at a different hour: that would duplicate or skip overnight receipts.
    if (ctx.state && ((ctx.state.dayShift ?? 0) !== dayShift || (ctx.state.timeZone ?? timeZone) !== timeZone))
      throw new AdapterError(tmsg('Şubenin iş günü sınırı veya saat dilimi değişti. Aktarım ayarlarını kontrol edin.'), 'CONFIG');
    if (zonedInstant(addDays(endDate, 1), dayShift, timeZone) > ctx.now)
      throw new AdapterError(tmsg('Yalnızca kapanmış iş günlerini seçin.'), 'CONFIG');
    if (ctx.state?.storeGoId && ctx.state.storeGoId !== ctx.config.storeGoId)
      throw new AdapterError(tmsg('Kayıtlı GoPOS şubesi değiştirilemez.'), 'CONFIG');
    const resuming = ctx.state && ['startDate', 'endDate', 'nextDay', 'complete'].some(key => key in ctx.state!);
    const cursor = resuming ? day(ctx.state?.nextDay) : startDate;
    if (resuming && (ctx.state?.startDate !== startDate || ctx.state.endDate !== endDate ||
        ctx.state.storeGoId !== ctx.config.storeGoId || cursor < startDate || cursor > addDays(endDate, 1) ||
        ctx.state.complete !== (cursor > endDate)))
      throw new AdapterError(tmsg('GoPOS aktarım günü ile kayıtlı tarih aralığı uyuşmuyor.'), 'CONFIG');
    if (cursor > endDate)
      return { sales: [], dayCloses: [], state: { ...ctx.state, complete: true }, requests: 0, done: true };
    const next = addDays(cursor, 1);
    const start = zonedInstant(cursor, dayShift, timeZone);
    const end = zonedInstant(next, dayShift, timeZone);
    const data = await read(ctx, [
      { name: orders, parameters: { startDate: start.toISOString(), endDate: end.toISOString() } },
      paymentTypes, taxes,
    ]);
    const storeGoId = id(data.storeGoId);
    if (ctx.config.storeGoId !== storeGoId)
      throw new AdapterError(tmsg('GoPOS anahtarı başka şubeye ait. Aktarım durduruldu.'), 'CONFIG');
    const results = object(data.results);
    checkComplete(results);
    const methods = catalog(results[paymentTypes]);
    const rates = catalog(results[taxes]);
    const sales: NormalizedSale[] = [];
    const seen = new Set<string>();
    const boundary: string[] = [];
    for (const row of rows(results[orders])) {
      const mapped = sale(row, ctx.branchId, storeGoId, methods, rates);
      if (mapped.soldAt < start || mapped.soldAt > end || seen.has(mapped.externalId)) invalid();
      seen.add(mapped.externalId);
      const atEnd = +mapped.soldAt === +end;
      if (row.businessDate != null && text(row.businessDate) !== (atEnd ? next : cursor)) invalid();
      if (atEnd) boundary.push(mapped.externalId);
      else sales.push(mapped);
    }
    // Bitiş anı dahil geldiyse ertelenen fişleri ertesi gün doğrula. Ham veriyi saklama.
    const digest = (ids: string[]) => createHash('sha256').update(JSON.stringify(ids.sort())).digest('hex');
    if (ctx.state?.boundaryHash != null &&
        digest(sales.filter(s => +s.soldAt === +start).map(s => s.externalId)) !== ctx.state.boundaryHash)
      invalid(tmsg('GoPOS iş günü sınırındaki adisyonlar ertesi günle uyuşmuyor. Gün aktarılmadı.'));
    // Geçmiş aktarımı her günü tek seferde kaydeder. Aynı kaynağın önceki bir
    // günündeki fişi güncellemek eski günün raporundan sessizce düşürürdü.
    for (let i = 0; i < sales.length; i += 1000) {
      if ((await ctx.known(sales.slice(i, i + 1000).map(s => s.externalId))).size)
        invalid(tmsg('GoPOS daha önce aktarılan bir adisyon kimliği döndürdü. Önceki kayıt korunuyor.'));
    }
    const complete = cursor === endDate;
    const state = { startDate, endDate, nextDay: next, storeGoId, complete, dayShift, timeZone,
      ...(!complete && boundary.length ? { boundaryHash: digest(boundary) } : {}) };
    return { sales, dayCloses: [], state, requests: 1, done: complete };
  },
};
