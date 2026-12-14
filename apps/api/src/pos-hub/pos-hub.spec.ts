/**
 * Kasa bağlantı merkezi (34. aşama) saf birimleri: eşleme anahtarları,
 * KDV etiketinden oran, Kardo adisyon dönüşümü ve çekme akışı, fiş ve Z
 * mutabakatı, bağlantı bilgisinin şifrelenmesi, primde garsona yazma.
 */
import { attribute, SaleFact, staffParts, targetMeasure } from '../bonus/bonus';
import { paymentKeyOf, productKeyOf, staffKeyOf, taxKeyOf, taxRateFromLabel } from '../sales/normalized';
import { kardoAdapter, kardoReceiptToSale } from './adapters/kardo';
import { AdapterError } from './adapters/types';
import { dayCloseStatus, receiptIssues } from './reconcile';
import { openConnectionSecret, sealConnectionSecret, secretHint } from './secret';

const ENV = { POS_SECRET_KEY: 'pos-secret-key-pos-secret-key-123456' } as NodeJS.ProcessEnv;
const SRC = '11111111-1111-1111-1111-111111111111';
const BR = '22222222-2222-2222-2222-222222222222';

describe('eşleme anahtarları', () => {
  it('ürün kodu varsa koddan, yoksa addan; Türkçe küçük harf ve boşluk', () => {
    expect(productKeyOf('Latte', ' LT-01 ')).toBe('c:lt-01');
    expect(productKeyOf('  IRMIK   Helvası ', null)).toBe('n:ırmık helvası');
    expect(productKeyOf('İçecek', undefined)).toBe(productKeyOf('içecek', null));
  });

  it('KDV anahtarı oran ya da etiketten; ödeme etiketten, yoksa yöntemden', () => {
    expect(taxKeyOf(null, 1000)).toBe('%10');
    expect(taxKeyOf(' KDV  %8 ', 800)).toBe('kdv %8');
    expect(taxKeyOf(null, null)).toBeNull();
    expect(paymentKeyOf(' Multinet ', 'MEAL_CARD')).not.toBe(paymentKeyOf('', 'MEAL_CARD'));
    expect(paymentKeyOf('Nakit', 'CASH')).toBe(paymentKeyOf('NAKİT', 'CASH'));
  });

  it('garson anahtarı kimlikten, yoksa addan', () => {
    expect(staffKeyOf('42', 'Ali')).toBe('i:42');
    expect(staffKeyOf(null, ' Ali  Veli ')).toBe('n:ali veli');
    expect(staffKeyOf(null, null)).toBeNull();
  });

  it('KDV etiketinden oran', () => {
    expect(taxRateFromLabel('%10')).toBe(1000);
    expect(taxRateFromLabel('KDV %8')).toBe(800);
    expect(taxRateFromLabel('20')).toBe(2000);
    expect(taxRateFromLabel('0.20')).toBe(2000);
    expect(taxRateFromLabel('%1,5')).toBe(150);
    expect(taxRateFromLabel('KDV dahil')).toBeNull();
    expect(taxRateFromLabel('KDV1')).toBeNull();
    expect(taxRateFromLabel('KDV 10%')).toBe(1000);
    expect(taxRateFromLabel('%150')).toBeNull();
  });
});

const receipt = (over: Record<string, unknown> = {}) => ({
  id: 'r-1',
  status: 'closed',
  check_no: 17,
  closed_at: '2026-12-10T12:30:00Z',
  updated_at: '2026-12-10T12:30:00Z',
  total_amount: 245,
  total_discount_amount: 10,
  vat_amount: 22.27,
  items: [
    { product_id: 5, name: 'Latte', amount: 2, unit_price: 80, discount_amount: 0, vat_rate: 10, canceled: false, staff: { id: 7, name: 'Ali' } },
    { product_id: 9, name: 'Tost', amount: 1, unit_price: 95, discount_amount: 0, vat_rate: 10, canceled: false, staff: { id: 8, name: 'Ayşe' } },
    { product_id: 9, name: 'Tost', amount: 1, unit_price: 95, discount_amount: 0, vat_rate: 10, canceled: true, staff: { id: 8, name: 'Ayşe' } },
  ],
  payments: [
    { amount: 200, status: 'success', payment_method: { name: { tr: 'Kredi Kartı' }, system_type: 'credit_card' }, staff: { id: 8, name: 'Ayşe' } },
    { amount: 45, status: 'success', payment_method: { name: { tr: 'Multinet' }, system_type: 'running_account' } },
    { amount: 999, status: 'failed', payment_method: { name: { tr: 'Nakit' }, system_type: 'cash' } },
  ],
  ...over,
});

describe('Kardo adisyonu → satış', () => {
  const cat = (pid: string | null) => (pid === '5' ? 'Sıcak İçecek' : null);

  it('iptal satırı ve başarısız ödeme atlanır; garson en çok satan, ödeme tipi sisteme göre', () => {
    const s = kardoReceiptToSale(receipt(), BR, cat)!;
    expect(s).toMatchObject({ externalId: 'r-1', receiptNo: '17', branchId: BR, type: 'SALE', status: 'COMPLETED', total: 24500, discountTotal: 1000, taxTotal: 2227 });
    expect(s.items).toHaveLength(2);
    expect(s.items[0]).toMatchObject({ name: 'Latte', category: 'Sıcak İçecek', productCode: '5', quantity: 2, unitPrice: 8000, total: 16000, taxRateBp: 1000, staffId: '7', staffName: 'Ali' });
    expect(s.items[1]).toMatchObject({ category: null, staffId: '8' });
    expect(s.payments).toEqual([
      { method: 'CARD', label: 'Kredi Kartı', amount: 20000 },
      { method: 'MEAL_CARD', label: 'Multinet', amount: 4500 },
    ]);
    expect(s).toMatchObject({ staffId: '7', staffName: 'Ali' });
  });

  it('satırda garson yoksa ödemeyi alan; açık adisyon ve hatalı kayıt atlanır', () => {
    const items = [{ product_id: 1, name: 'Su', amount: 1, unit_price: 10 }];
    expect(kardoReceiptToSale(receipt({ items }), BR, cat)).toMatchObject({ staffId: '8', staffName: 'Ayşe' });
    expect(kardoReceiptToSale(receipt({ status: 'open' }), BR, cat)).toBeNull();
    expect(kardoReceiptToSale(receipt({ closed_at: 'dün' }), BR, cat)).toBeNull();
  });

  it('eksi tutar iade, hepsi iptal ve sıfır tutar iptal sayılır', () => {
    expect(kardoReceiptToSale(receipt({ total_amount: -50 }), BR, cat)).toMatchObject({ type: 'RETURN', total: 5000 });
    const allCancelled = receipt({ total_amount: 0, items: [{ product_id: 1, name: 'Su', amount: 1, unit_price: 10, canceled: true }] });
    expect(kardoReceiptToSale(allCancelled, BR, cat)).toMatchObject({ status: 'CANCELLED', items: [] });
  });
});

describe('Kardo ayarları', () => {
  it('yalnızca Kardo adresine bağlanır', () => {
    expect(kardoAdapter.parseConfig({})).toMatchObject({ baseUrl: 'https://api.kardoapp.com' });
    expect(() => kardoAdapter.parseConfig({ baseUrl: 'https://evil.example.com' })).toThrow(AdapterError);
    expect(() => kardoAdapter.parseConfig({ baseUrl: 'http://api.kardoapp.com' })).toThrow(AdapterError);
    expect(kardoAdapter.parseConfig({ baseUrl: 'https://api.kardopos.com' }).baseUrl).toContain('kardopos.com');
  });

  it('anahtar ya da istemci bilgisi; boş gizli bilgi eskisini korur', () => {
    expect(kardoAdapter.parseSecret({ apiKey: 'kardo_live_abcdefghijklmnop' })).toEqual({ mode: 'KEY', apiKey: 'kardo_live_abcdefghijklmnop' });
    expect(() => kardoAdapter.parseSecret({ apiKey: 'kısa' })).toThrow(AdapterError);
    const prev = kardoAdapter.parseSecret({ clientId: 'istemci-1', clientSecret: 'gizli-bilgi-uzun-12345' });
    expect(kardoAdapter.parseSecret({ clientId: 'istemci-1', clientSecret: '' }, prev)).toMatchObject({ mode: 'CLIENT', clientSecret: 'gizli-bilgi-uzun-12345' });
    expect(kardoAdapter.secretHint({ mode: 'KEY', apiKey: 'kardo_live_abcdefghijklmnop' })).toBe('••••mnop');
  });
});

type Route = (url: URL) => { status?: number; body?: unknown; headers?: Record<string, string> };

function fakeFetch(route: Route) {
  const calls: URL[] = [];
  const fn = (async (input: string | URL) => {
    const url = new URL(String(input));
    calls.push(url);
    const r = route(url);
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const ctx = (fetchFn: typeof fetch, over: Record<string, unknown> = {}) => ({
  sourceId: SRC,
  branchId: BR,
  timeZone: 'Europe/Istanbul',
  config: kardoAdapter.parseConfig({ startFrom: '2026-12-10T00:00:00Z' }),
  secret: { mode: 'KEY' as const, apiKey: 'kardo_live_abcdefghijklmnop' },
  state: null,
  now: new Date('2026-12-10T18:00:00Z'),
  fetch: fetchFn,
  known: async () => new Map<string, Date>(),
  ...over,
});

describe('Kardo çekme', () => {
  const kardo = (receipts: Record<string, unknown>[]): Route => (url) => {
    if (url.pathname === '/v1/categories') return { body: { data: [{ id: 1, name: { tr: 'Sıcak İçecek' } }], meta: { has_more: false } } };
    if (url.pathname === '/v1/products') return { body: { data: [{ id: 5, category_id: 1 }], meta: { has_more: false } } };
    if (url.pathname === '/v1/receipts') return { body: { data: receipts.map(({ items: _i, payments: _p, ...r }) => r), meta: { has_more: false } } };
    const m = url.pathname.match(/^\/v1\/receipts\/(.+)$/);
    if (m) return { body: { data: receipts.find((r) => r.id === decodeURIComponent(m[1])) } };
    return { status: 404, body: {} };
  };

  it('kapanan adisyonları ayrıntısıyla çeker, kategoriyi katalogdan yazar, durumu ilerletir', async () => {
    const { fn, calls } = fakeFetch(kardo([receipt(), receipt({ id: 'r-2', closed_at: '2026-12-10T13:00:00Z' }), receipt({ id: 'r-3', status: 'open' })]));
    const res = await kardoAdapter.pull(ctx(fn));
    expect(res.sales.map((s) => s.externalId)).toEqual(['r-1', 'r-2']);
    expect(res.sales[0].items[0].category).toBe('Sıcak İçecek');
    expect(res.done).toBe(true);
    expect(res.state.closedSince).toBe('2026-12-10T18:00:00.000Z');
    expect(res.requests).toBe(5);
    const list = calls.find((c) => c.pathname === '/v1/receipts')!;
    expect(list.searchParams.get('filters[closed_at_gteq]')).toBe('2026-12-09T23:50:00.000Z');
    expect(calls.every((c) => c.host === 'api.kardoapp.com')).toBe(true);
  });

  it('daha önce yazılmış ve değişmemiş adisyonu tekrar istemez; sınırda yarıda kalır', async () => {
    const rs = [receipt(), receipt({ id: 'r-2', closed_at: '2026-12-10T13:00:00Z' }), receipt({ id: 'r-3', closed_at: '2026-12-10T14:00:00Z' })];
    const { fn, calls } = fakeFetch(kardo(rs));
    const res = await kardoAdapter.pull(
      ctx(fn, {
        config: kardoAdapter.parseConfig({ startFrom: '2026-12-10T00:00:00Z', maxDetailsPerRun: 10 }),
        known: async () => new Map([['r-1', new Date('2026-12-10T12:31:00Z')]]),
      }),
    );
    expect(res.sales.map((s) => s.externalId)).toEqual(['r-2', 'r-3']);
    expect(calls.filter((c) => c.pathname.startsWith('/v1/receipts/'))).toHaveLength(2);
  });

  it('kredi bitince ve anahtar reddedilince anlaşılır hata', async () => {
    const credits = fakeFetch(() => ({ status: 402, body: { error: { code: 'insufficient_credits' } } }));
    await expect(kardoAdapter.pull(ctx(credits.fn))).rejects.toMatchObject({ code: 'CREDITS' });
    const auth = fakeFetch(() => ({ status: 401, body: {} }));
    await expect(kardoAdapter.pull(ctx(auth.fn))).rejects.toMatchObject({ code: 'AUTH' });
    const limited = fakeFetch(() => ({ status: 429, body: {}, headers: { 'retry-after': '120' } }));
    await expect(kardoAdapter.pull(ctx(limited.fn))).rejects.toMatchObject({ code: 'RATE_LIMIT', retryAfterSec: 120 });
  });
});

describe('mutabakat', () => {
  it('ödeme ve satır toplamı fiş tutarıyla karşılaştırılır (indirim payıyla)', () => {
    const ok = { status: 'COMPLETED', total: 24500, discountTotal: 1000, items: [{ total: 25500 }], payments: [{ amount: 24500 }] };
    expect(receiptIssues(ok, 100)).toEqual([]);
    expect(receiptIssues({ ...ok, payments: [{ amount: 20000 }] }, 100)).toEqual(['PAYMENTS']);
    expect(receiptIssues({ ...ok, items: [{ total: 30000 }] }, 100)).toEqual(['ITEMS']);
    expect(receiptIssues({ ...ok, payments: [{ amount: 24550 }] }, 100)).toEqual([]);
    expect(receiptIssues({ ...ok, status: 'CANCELLED', payments: [] }, 100)).toEqual([]);
    // POS-5: servis ücreti kalemlerde değil fiş toplamında.
    expect(receiptIssues({ ...ok, total: ok.total + 2000, payments: [{ amount: ok.total + 2000 }], serviceCharge: 2000 }, 100)).toEqual([]);
  });

  it('Z raporu farkı', () => {
    expect(dayCloseStatus(100000, 100050, 100)).toEqual({ status: 'OK', diff: 50 });
    expect(dayCloseStatus(100000, 95000, 100)).toEqual({ status: 'MISMATCH', diff: -5000 });
  });
});

describe('bağlantı bilgisi şifreleme', () => {
  it('yalnızca aynı kaynak için açılır, değişiklik fark edilir', () => {
    const sealed = sealConnectionSecret(SRC, { apiKey: 'gizli' }, ENV);
    expect(sealed).not.toContain('gizli');
    expect(openConnectionSecret(SRC, sealed, ENV)).toEqual({ apiKey: 'gizli' });
    expect(() => openConnectionSecret(BR, sealed, ENV)).toThrow();
    const parts = sealed.split('.');
    parts[3] = Buffer.from('bozuk').toString('base64url');
    expect(() => openConnectionSecret(SRC, parts.join('.'), ENV)).toThrow();
    expect(() => sealConnectionSecret(SRC, { a: 1 }, {} as NodeJS.ProcessEnv)).toThrow();
    expect(secretHint('abc')).toBe('••••');
  });
});

describe('primde garsona yazma', () => {
  const at = new Date('2026-12-07T10:00:00Z');
  const shifts = [
    { membershipId: 'ayse', branchId: BR, from: new Date('2026-12-07T06:00:00Z'), to: new Date('2026-12-07T15:00:00Z') },
    { membershipId: 'burak', branchId: BR, from: new Date('2026-12-07T06:00:00Z'), to: new Date('2026-12-07T15:00:00Z') },
  ];
  const sale = (over: Partial<SaleFact>): SaleFact => ({ branchId: BR, soldAt: at, type: 'SALE', total: 1000, items: [], ...over });

  it('fiş kalemlerin garsonlarına tutar oranında bölünür; fiş sayısı bir kez', () => {
    const parts = staffParts(
      sale({ total: 900, staffId: 'ayse', items: [{ name: 'a', code: null, quantity: 1, total: 600, staffId: 'ayse' }, { name: 'b', code: null, quantity: 1, total: 400, staffId: 'burak' }] }),
    );
    expect(parts.map((p) => [p.staffId, p.sale.total, p.sale.receipt !== false])).toEqual([
      ['ayse', 540, true],
      ['burak', 360, false],
    ]);
  });

  it('eşlenmiş garsona doğrudan, eşlenmemişte mesaidekilere bölünür; uygun olmayan garsonun satışı kimseye yazılmaz', () => {
    const eligible = new Set(['ayse', 'burak']);
    const res = attribute(
      [sale({ total: 1000, staffId: 'ayse' }), sale({ total: 600 }), sale({ total: 300, staffId: 'mudur' })],
      targetMeasure('REVENUE', []),
      { mode: 'SHIFT', eligible, shifts, branchMembers: new Map() },
    );
    expect(Object.fromEntries(res.byMember)).toEqual({ ayse: 1300, burak: 300 });
    expect(res.unattributed).toBe(300);
    const receipts = attribute([sale({ staffId: 'ayse' }), sale({ staffId: 'ayse' })], targetMeasure('RECEIPTS', []), { mode: 'SHIFT', eligible, shifts, branchMembers: new Map() });
    expect(receipts.byMember.get('ayse')).toBe(2);
  });
});
