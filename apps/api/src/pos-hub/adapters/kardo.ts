/**
 * Kardo açık API adaptörü (34. aşama). Kardo'nun herkese açık API
 * belgesine göre yazıldı; Kardo'nun kodundan hiçbir şey alınmadı.
 *
 * - Kimlik: sabit API anahtarı (`ka_live_...`) ya da istemci kimliği +
 *   sırrıyla `POST /oauth/token` (client_credentials, ~2 saatlik jeton).
 * - Çekme: kapanmış adisyonlar `GET /v1/receipts` ile kapanış anına göre
 *   (`filters[closed_at_gteq]`), ayrıntı (kalemler, ödemeler, garson)
 *   `GET /v1/receipts/{id}` ile. Ürün kategorileri günde bir
 *   `/v1/products` ve `/v1/categories`'ten okunur.
 * - Kardo API ücretli bir ek pakettir ve her istek kredi harcar. Bu yüzden
 *   zaten kayıtlı ve sonradan değişmemiş adisyonların ayrıntısı tekrar
 *   istenmez, bir çalışmada en fazla `maxDetailsPerRun` ayrıntı okunur.
 * - Merkez anahtarında `restaurantId` (Kardo'daki şube) seçilir.
 */
import type { SalePaymentMethod } from '@prisma/client';

import type { NormalizedItem, NormalizedPayment, NormalizedRemovedItem, NormalizedSale } from '../../sales/normalized';
import { orderTypeOf, paymentMethodOf } from '../../sales/normalized';
import { secretHint } from '../secret';
import { AdapterError, Json, PullAdapter, PullContext, PullResult } from './types';
import { tmsg } from '../../i18n/msg';

export interface KardoConfig {
  baseUrl: string;
  restaurantId: string | null;
  /** İlk çekmenin başlayacağı an (ISO). Verilmezse bağlantıdan 1 gün öncesi. */
  startFrom: string | null;
  maxDetailsPerRun: number;
}

export type KardoSecret =
  | { mode: 'KEY'; apiKey: string }
  | { mode: 'CLIENT'; clientId: string; clientSecret: string; token?: string; tokenExpiresAt?: string };

const DEFAULT_BASE = 'https://api.kardoapp.com';
/** Yalnızca Kardo'nun kendi alan adlarına istek gider (iç ağa yönlendirme olmasın). */
const ALLOWED_HOST = /(^|\.)(kardoapp|kardopos)\.com$/;
const REQUEST_TIMEOUT_MS = 20_000;
const PAGE = 100;
const MAX_LIST_PAGES = 20;
const OVERLAP_MS = 10 * 60_000;
const MAX_WINDOW_MS = 24 * 3600_000;
const CATALOG_EVERY_MS = 24 * 3600_000;
const MAX_CATALOG_PAGES = 20;
const MAX_CATALOG_PRODUCTS = 5000;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function fail(message: string): never {
  throw new AdapterError(message, 'CONFIG');
}

export function parseKardoConfig(input: unknown): KardoConfig {
  const o = (input && typeof input === 'object' ? input : {}) as Json;
  let baseUrl = str(o.baseUrl) || DEFAULT_BASE;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    fail(tmsg('Kardo API adresi geçersiz.'));
  }
  if (url.protocol !== 'https:' || !ALLOWED_HOST.test(url.hostname) || url.username || url.password || url.port) {
    fail(tmsg('Kardo API adresi https ile başlamalı ve kardoapp.com ya da kardopos.com alan adında olmalı.'));
  }
  baseUrl = url.origin;
  const restaurantId = str(o.restaurantId) || null;
  if (restaurantId && !/^[A-Za-z0-9_-]{1,64}$/.test(restaurantId)) fail(tmsg('Kardo şube kimliği geçersiz.'));
  let startFrom: string | null = null;
  if (o.startFrom !== undefined && o.startFrom !== null && o.startFrom !== '') {
    const d = new Date(String(o.startFrom));
    if (Number.isNaN(d.getTime())) fail(tmsg('Başlangıç tarihi geçersiz.'));
    startFrom = d.toISOString();
  }
  const max = o.maxDetailsPerRun === undefined ? 150 : Number(o.maxDetailsPerRun);
  if (!Number.isInteger(max) || max < 10 || max > 1000) fail(tmsg('Bir çalışmada okunacak adisyon sayısı 10 ile 1000 arasında olmalı.'));
  return { baseUrl, restaurantId, startFrom, maxDetailsPerRun: max };
}

export function parseKardoSecret(input: unknown, previous?: KardoSecret | null): KardoSecret {
  const o = (input && typeof input === 'object' ? input : {}) as Json;
  const apiKey = str(o.apiKey);
  const clientId = str(o.clientId);
  const clientSecret = str(o.clientSecret);
  if (apiKey) {
    if (apiKey.length < 16 || apiKey.length > 300 || /\s/.test(apiKey)) fail(tmsg('Kardo API anahtarı geçersiz görünüyor.'));
    return { mode: 'KEY', apiKey };
  }
  if (clientId || clientSecret) {
    if (!clientId || clientId.length > 200) fail(tmsg('İstemci kimliği gerekli.'));
    // Sır boş bırakılırsa (yalnızca kimlik değişti) eskisi korunur.
    const secret = clientSecret || (previous?.mode === 'CLIENT' ? previous.clientSecret : '');
    if (!secret || secret.length > 300) fail(tmsg('İstemci sırrı gerekli.'));
    return { mode: 'CLIENT', clientId, clientSecret: secret };
  }
  fail(tmsg('Kardo API anahtarı ya da istemci kimliği ve sırrı gerekli.'));
}

/** Kardo'daki çok dilli ad: Türkçesi, yoksa ilk değer. */
export function kardoName(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    for (const k of ['tr', 'tr-TR', 'en']) if (typeof o[k] === 'string' && (o[k] as string).trim()) return (o[k] as string).trim();
    for (const val of Object.values(o)) if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

const SYSTEM_TYPE: Record<string, SalePaymentMethod> = {
  cash: 'CASH',
  credit_card: 'CARD',
  mobile: 'ONLINE',
};

const kurus = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

interface KardoStaff {
  id?: string | number;
  name?: string | null;
}

// ---- 38. aşama: isteğe bağlı ek alanlar ----
// Aşağıdaki alanlar Kardo yanıtında varsa okunur, yoksa boş kalır. Adlar açık
// API'nin adlandırma düzenine göre seçildi; gelmeyen alan satışı bozmaz.

/** İlk dolu metin alanı. Ad nesnesi ({ tr: ... }) ya da { name } de olabilir. */
function firstText(o: Json, keys: string[]): string | null {
  for (const k of keys) {
    const v = o[k];
    if (v === null || v === undefined) continue;
    if (typeof v === 'number') return String(v);
    const t = kardoName(typeof v === 'object' && v && 'name' in (v as Json) ? (v as Json).name : v);
    if (t) return t;
  }
  return null;
}

function firstNumber(o: Json, keys: string[]): number | null {
  for (const k of keys) {
    const v = o[k];
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function firstDate(o: Json, keys: string[]): Date | null {
  for (const k of keys) {
    const t = str(o[k]);
    if (!t) continue;
    const d = new Date(t);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

/** Boş (null) alanları atar. */
function present<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined)) as Partial<T>;
}

const staffOf = (v: unknown): { id: string | null; name: string | null } => {
  const st = (v ?? null) as KardoStaff | null;
  return { id: st?.id !== undefined && st?.id !== null ? String(st.id) : null, name: st?.name ? String(st.name).trim() : null };
};

/** Kardo adisyon ayrıntısını ortak satış biçimine çevirir (saf). */
export function kardoReceiptToSale(r: Json, branchId: string, categoryOf: (productId: string | null) => string | null): NormalizedSale | null {
  const id = str(r.id) || (typeof r.id === 'number' ? String(r.id) : '');
  const closedAt = str(r.closed_at);
  if (!id || !closedAt || r.status !== 'closed') return null;
  const soldAt = new Date(closedAt);
  if (Number.isNaN(soldAt.getTime())) return null;
  const rawItems = Array.isArray(r.items) ? (r.items as Json[]) : [];
  const rawPayments = Array.isArray(r.payments) ? (r.payments as Json[]) : [];
  const staffTotals = new Map<string, { id: string; name: string | null; total: number }>();
  const items: NormalizedItem[] = [];
  const removedItems: NormalizedRemovedItem[] = [];
  for (const it of rawItems) {
    if (it.canceled === true) {
      // Silinen kalem satış sayılmaz; silinen ürün raporu için ayrı saklanır (38. aşama).
      const q = Math.abs(Number(it.amount ?? 0));
      const up = Math.abs(kurus(it.unit_price));
      const by = staffOf(it.canceled_by ?? it.removed_by);
      const added = staffOf(it.staff);
      removedItems.push({
        name: (str(it.name) || 'Ürün').slice(0, 200),
        category: categoryOf(it.product_id === null || it.product_id === undefined ? null : String(it.product_id)),
        productCode: it.product_id === null || it.product_id === undefined ? null : String(it.product_id),
        quantity: Number.isFinite(q) ? q : 0,
        unitPrice: up,
        total: Math.round(up * (Number.isFinite(q) ? q : 0)),
        waste: it.waste === true || it.is_waste === true,
        sentToKitchen: typeof it.sent_to_kitchen === 'boolean' ? it.sent_to_kitchen : null,
        reason: firstText(it, ['cancel_reason', 'removal_reason']),
        note: firstText(it, ['note']),
        removedAt: firstDate(it, ['canceled_at', 'removed_at']),
        removedById: by.id,
        removedByName: by.name,
        staffId: added.id,
        staffName: added.name,
      });
      continue;
    }
    const quantity = Math.abs(Number(it.amount ?? 0));
    const unitPrice = Math.abs(kurus(it.unit_price));
    const total = Math.round(unitPrice * quantity) - Math.abs(kurus(it.discount_amount ?? 0));
    const productId = it.product_id === null || it.product_id === undefined ? null : String(it.product_id);
    const staff = (it.staff ?? null) as KardoStaff | null;
    const staffId = staff?.id !== undefined && staff?.id !== null ? String(staff.id) : null;
    const staffName = staff?.name ? String(staff.name).trim() : null;
    const vat = it.vat_rate === null || it.vat_rate === undefined ? null : Number(it.vat_rate);
    items.push({
      name: (str(it.name) || 'Ürün').slice(0, 200),
      category: categoryOf(productId),
      productCode: productId,
      quantity: Number.isFinite(quantity) ? quantity : 0,
      unitPrice,
      total: Math.max(total, 0),
      taxLabel: null,
      taxRateBp: vat !== null && Number.isFinite(vat) && vat >= 0 && vat <= 100 ? Math.round(vat * 100) : null,
      staffId,
      staffName,
      treat: it.complimentary === true || it.is_complimentary === true || it.is_gift === true,
      inBundle: it.in_bundle === true || (it.bundle_id !== null && it.bundle_id !== undefined),
      discountTotal: Math.abs(kurus(it.discount_amount ?? 0)),
      grossTotal: kurus(it.discount_amount ?? 0) ? Math.round(unitPrice * quantity) : null,
      discountName: firstText(it, ['discount_name']),
      discountReason: firstText(it, ['discount_reason']),
      note: firstText(it, ['note']),
    });
    if (staffId) {
      const cur = staffTotals.get(staffId) ?? { id: staffId, name: staffName, total: 0 };
      cur.total += Math.max(total, 0);
      staffTotals.set(staffId, cur);
    }
  }
  const payments: NormalizedPayment[] = [];
  let paymentStaff: KardoStaff | null = null;
  for (const p of rawPayments) {
    if (p.status !== undefined && p.status !== 'success') continue;
    const pm = (p.payment_method ?? {}) as Json;
    const label = kardoName(pm.name) || str(pm.system_type) || 'Ödeme';
    const method = SYSTEM_TYPE[str(pm.system_type)] ?? paymentMethodOf(label);
    const payStaff = staffOf(p.staff);
    // Ek alanlar yalnızca Kardo verdiyse eklenir (boş alan taşınmaz).
    payments.push({
      method,
      label: label.slice(0, 60),
      amount: Math.abs(kurus(p.amount)),
      ...present({
        bankName: firstText(p, ['bank', 'bank_name']),
        authCode: firstText(p, ['auth_code', 'authorization_code']),
        referenceNo: firstText(p, ['reference_no', 'reference', 'rrn']),
        terminalId: firstText(p, ['terminal_id']),
        batchNo: firstText(p, ['batch_no']),
        origin: firstText(p, ['source', 'origin']),
        paidAt: firstDate(p, ['paid_at']),
        staffName: payStaff.name && (firstText(p, ['auth_code', 'reference_no', 'paid_at']) ? payStaff.name : null),
      }),
    });
    paymentStaff ??= (p.staff ?? null) as KardoStaff | null;
  }
  // Fişin garsonu: en çok satırı giren; satırlarda yoksa ödemeyi alan.
  const top = [...staffTotals.values()].sort((a, b) => b.total - a.total)[0];
  const staffId = top?.id ?? (paymentStaff?.id !== undefined && paymentStaff?.id !== null ? String(paymentStaff.id) : null);
  const staffName = top ? top.name : paymentStaff?.name ? String(paymentStaff.name) : null;
  const totalRaw = kurus(r.total_amount);
  const allCanceled = rawItems.length > 0 && rawItems.every((i) => i.canceled === true);
  return {
    externalId: id.slice(0, 120),
    receiptNo: r.check_no === undefined || r.check_no === null ? null : String(r.check_no).slice(0, 60),
    branchId,
    soldAt,
    type: totalRaw < 0 ? 'RETURN' : 'SALE',
    status: allCanceled && totalRaw === 0 ? 'CANCELLED' : 'COMPLETED',
    total: Math.abs(totalRaw),
    discountTotal: Math.abs(kurus(r.total_discount_amount ?? 0)),
    taxTotal: r.vat_amount === undefined || r.vat_amount === null ? null : Math.abs(kurus(r.vat_amount)),
    items,
    payments,
    staffId,
    staffName,
    tableName: firstText(r, ['table_name', 'table']),
    tableSection: firstText(r, ['section_name', 'section']),
    guestCount: (() => {
      const g = firstNumber(r, ['customer_count', 'guest_count', 'cover_count']);
      return g !== null && Number.isInteger(g) && g >= 0 && g <= 10_000 ? g : null;
    })(),
    channel: firstText(r, ['channel', 'platform', 'order_type']),
    orderType: orderTypeOf(firstText(r, ['order_type'])) ?? orderTypeOf(firstText(r, ['channel'])),
    tipTotal: Math.abs(kurus(r.tip_amount ?? 0)),
    serviceCharge: Math.abs(kurus(r.service_charge_amount ?? r.service_fee ?? 0)),
    discountName: firstText(r, ['discount_name']),
    discountReason: firstText(r, ['discount_reason']),
    cancelNote: firstText(r, ['cancel_note', 'cancel_reason']),
    deviceName: firstText(r, ['device_name', 'device']),
    openedAt: firstDate(r, ['opened_at', 'created_at']),
    closedAt: soldAt,
    removedItems,
  };
}

interface KardoState extends Json {
  closedSince?: string;
  catalogAt?: string;
  productCategory?: Record<string, string>;
}

class KardoClient {
  requests = 0;
  constructor(
    private readonly ctx: PullContext<KardoConfig, KardoSecret>,
    public secret: KardoSecret,
  ) {}

  private async token(force = false): Promise<string> {
    const s = this.secret;
    if (s.mode === 'KEY') return s.apiKey;
    if (!force && s.token && s.tokenExpiresAt && new Date(s.tokenExpiresAt).getTime() - 120_000 > this.ctx.now.getTime()) return s.token;
    const res = await this.raw('POST', '/oauth/token', null, { grant_type: 'client_credentials', client_id: s.clientId, client_secret: s.clientSecret });
    const body = res as Json;
    const token = str(body.access_token);
    if (!token) throw new AdapterError(tmsg('Kardo erişim jetonu alınamadı.'), 'BAD_RESPONSE');
    const expiresIn = Number(body.expires_in) > 0 ? Number(body.expires_in) : 3600;
    this.secret = { ...s, token, tokenExpiresAt: new Date(this.ctx.now.getTime() + expiresIn * 1000).toISOString() };
    return token;
  }

  private async raw(method: 'GET' | 'POST', path: string, auth: string | null, body?: Json, query?: Record<string, string>): Promise<unknown> {
    const url = new URL(path, this.ctx.config.baseUrl);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    this.requests++;
    let res: Response;
    try {
      res = await this.ctx.fetch(url.toString(), {
        method,
        headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
        redirect: 'error',
      });
    } catch (e) {
      throw new AdapterError((e as Error).name === 'AbortError' ? tmsg("Kardo'ya ulaşılamadı (zaman aşımı).") : tmsg("Kardo'ya ulaşılamadı (bağlantı hatası)."), 'NETWORK');
    } finally {
      clearTimeout(timer);
    }
    let json: unknown = null;
    const text = await res.text().catch(() => '');
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (res.ok) {
      if (json === null || typeof json !== 'object') throw new AdapterError(tmsg('Kardo beklenmeyen bir yanıt verdi.'), 'BAD_RESPONSE');
      return json;
    }
    const code = str(((json as Json | null)?.error as Json | undefined)?.code ?? (json as Json | null)?.code);
    if (res.status === 401) throw new AdapterError(tmsg('Kardo anahtarı kabul edilmedi (geçersiz ya da iptal edilmiş).'), 'AUTH');
    if (res.status === 402) throw new AdapterError(tmsg('Kardo API kredisi bitti. Kardo panelinden kredi yüklenince çekme kendiliğinden sürer.'), 'CREDITS');
    if (res.status === 403 && code === 'api_package_inactive') throw new AdapterError(tmsg('Kardo hesabında API paketi etkin değil.'), 'PACKAGE');
    if (res.status === 403) throw new AdapterError(tmsg('Kardo anahtarının bu bilgiyi okuma izni yok (gerekli izinler: receipts:read, products:read, categories:read).'), 'AUTH');
    if (res.status === 429) {
      const retry = Number(res.headers.get('retry-after'));
      throw new AdapterError(tmsg('Kardo istek sınırına ulaşıldı; biraz sonra tekrar denenecek.'), 'RATE_LIMIT', Number.isFinite(retry) && retry > 0 ? Math.min(retry, 3600) : 60);
    }
    if (res.status >= 500) throw new AdapterError(tmsg('Kardo şu an yanıt vermiyor (HTTP {durum}).', { durum: res.status }), 'NETWORK');
    throw new AdapterError(tmsg('Kardo isteği reddetti (HTTP {durum}).', { durum: res.status }), 'BAD_RESPONSE');
  }

  async get(path: string, query: Record<string, string> = {}): Promise<Json> {
    const q = { ...query };
    if (this.ctx.config.restaurantId) q.restaurant_id = this.ctx.config.restaurantId;
    try {
      return (await this.raw('GET', path, await this.token(), undefined, q)) as Json;
    } catch (e) {
      // Süresi dolmuş jeton: bir kez yenileyip tekrar dene.
      if (e instanceof AdapterError && e.code === 'AUTH' && this.secret.mode === 'CLIENT') {
        return (await this.raw('GET', path, await this.token(true), undefined, q)) as Json;
      }
      throw e;
    }
  }

  /** İmleçli liste; `maxPages` dolunca `complete: false`. */
  async list(path: string, query: Record<string, string>, maxPages: number): Promise<{ rows: Json[]; complete: boolean }> {
    const rows: Json[] = [];
    let after: string | null = null;
    for (let page = 0; page < maxPages; page++) {
      const body: Json = await this.get(path, { ...query, limit: String(PAGE), ...(after ? { after } : {}) });
      const data = Array.isArray(body.data) ? (body.data as Json[]) : [];
      rows.push(...data);
      const meta = (body.meta ?? {}) as Json;
      after = meta.has_more && meta.next_cursor ? String(meta.next_cursor) : null;
      if (!after) return { rows, complete: true };
    }
    return { rows, complete: false };
  }
}

async function loadCatalog(client: KardoClient): Promise<Record<string, string>> {
  const cats = await client.list('/v1/categories', {}, MAX_CATALOG_PAGES);
  const catName = new Map(cats.rows.map((c) => [String(c.id), kardoName(c.name)]));
  const products = await client.list('/v1/products', {}, MAX_CATALOG_PAGES);
  const out: Record<string, string> = {};
  for (const p of products.rows.slice(0, MAX_CATALOG_PRODUCTS)) {
    const name = p.category_id === null || p.category_id === undefined ? '' : catName.get(String(p.category_id)) ?? '';
    if (name) out[String(p.id)] = name.slice(0, 100);
  }
  return out;
}

export const kardoAdapter: PullAdapter<KardoConfig, KardoSecret> = {
  key: 'KARDO',
  label: 'Kardo',
  note: 'Kardo API ücretli bir ek pakettir ve her istek Kardo kredisi harcar. Değişmeyen adisyonlar tekrar okunmaz; çekme aralığını büyütmek krediyi azaltır.',
  parseConfig: parseKardoConfig,
  parseSecret: parseKardoSecret,
  secretHint: (s) => secretHint(s.mode === 'KEY' ? s.apiKey : s.clientId),
  publicConfig: (c) => ({ baseUrl: c.baseUrl, restaurantId: c.restaurantId, startFrom: c.startFrom, maxDetailsPerRun: c.maxDetailsPerRun }),

  async test(ctx) {
    const client = new KardoClient(ctx, ctx.secret);
    let branches: { id: string; name: string }[] | undefined;
    try {
      const body = await client.get('/v1/branches');
      const data = Array.isArray(body.data) ? (body.data as Json[]) : [];
      branches = data.map((b) => ({ id: String(b.id), name: kardoName(b.name) || String(b.id) }));
    } catch (e) {
      if (!(e instanceof AdapterError) || e.code !== 'AUTH') throw e;
      // Şube listesi izni yoksa adisyon okuma iznini dene.
      await client.get('/v1/receipts', { limit: '1' });
    }
    return {
      message: branches?.length ? `Bağlantı çalışıyor. Kardo'da ${branches.length} şube görünüyor.` : 'Bağlantı çalışıyor.',
      branches,
      requests: client.requests,
      secret: client.secret,
    };
  },

  async pull(ctx): Promise<PullResult<KardoSecret>> {
    const client = new KardoClient(ctx, ctx.secret);
    const state: KardoState = { ...(ctx.state ?? {}) };
    const now = ctx.now.getTime();

    if (!state.catalogAt || now - new Date(state.catalogAt).getTime() > CATALOG_EVERY_MS) {
      state.productCategory = await loadCatalog(client);
      state.catalogAt = ctx.now.toISOString();
    }
    const catalog = state.productCategory ?? {};
    const categoryOf = (pid: string | null) => (pid ? catalog[pid] ?? null : null);

    const since = state.closedSince ? new Date(state.closedSince).getTime() : ctx.config.startFrom ? new Date(ctx.config.startFrom).getTime() : now - 24 * 3600_000;
    const from = since - OVERLAP_MS;
    let to = Math.min(now, from + MAX_WINDOW_MS);
    let rows: Json[] = [];
    // Pencere çok kalabalıksa ikiye böl (en fazla 4 kez).
    for (let attempt = 0; ; attempt++) {
      const res = await client.list(
        '/v1/receipts',
        { 'filters[closed_at_gteq]': new Date(from).toISOString(), 'filters[closed_at_lteq]': new Date(to).toISOString() },
        MAX_LIST_PAGES,
      );
      if (res.complete || attempt >= 4) {
        rows = res.rows;
        break;
      }
      to = from + Math.floor((to - from) / 2);
    }
    const closed = rows
      .filter((r) => r.status === 'closed' && str(r.closed_at))
      .map((r) => ({ r, closedAt: new Date(str(r.closed_at)).getTime() }))
      .filter((x) => Number.isFinite(x.closedAt))
      .sort((a, b) => a.closedAt - b.closedAt);

    const known = await ctx.known(closed.map((x) => String(x.r.id)));
    const sales: NormalizedSale[] = [];
    let details = 0;
    let highWater = to;
    let done = to >= now;
    for (const { r, closedAt } of closed) {
      const writtenAt = known.get(String(r.id));
      const updatedAt = new Date(str(r.updated_at)).getTime();
      if (writtenAt && Number.isFinite(updatedAt) && updatedAt <= writtenAt.getTime()) continue;
      if (details >= ctx.config.maxDetailsPerRun) {
        highWater = Math.max(since, closedAt - 1);
        done = false;
        break;
      }
      const body = await client.get(`/v1/receipts/${encodeURIComponent(String(r.id))}`);
      details++;
      const sale = kardoReceiptToSale((body.data ?? body) as Json, ctx.branchId, categoryOf);
      if (sale) sales.push(sale);
    }
    state.closedSince = new Date(highWater).toISOString();
    return { sales, dayCloses: [], state, secret: client.secret, done, requests: client.requests };
  },
};
