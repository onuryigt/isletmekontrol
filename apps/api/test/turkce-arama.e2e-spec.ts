/**
 * Kullanıcının yazdığı metinle arama veritabanının yerel ayarından bağımsızdır:
 * C.utf8'de de Türkçe yerel ayarda da "Işık" ile "IŞIK" aynı kaydı bulur.
 * Beklenen sonuç `foldTr` kuralıdır; kasa ekranı aynı kuralla süzer.
 */
import { INestApplication } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { Client } from 'pg';

import { PrismaService, Tx } from '../src/db/prisma.service';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
const names = (items: { name: string }[]) => items.map((i) => i.name).sort();

describe('Türkçe arama', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  const api = () => as(app, A.token, A.accountId);
  const party = async (name: string) => (await api().post('/finance/parties').send({ businessId: A.businessId, name, isSupplier: true }).expect(201)).body;

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Işıklı Büfe');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    for (const m of ['FINANCE', 'STOCK']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const STORED = ['IŞIK GIDA', 'ışIK kırtasiye', 'Işıkçı', 'isik', 'İçli Köfte', 'ÇIĞ KÖFTE', 'GÖZLEME', 'Süt %3 yağlı', 'Süt 3 yağlı', 'a_b', 'axb', 'ters\\bölü', 'SOSİSLİ SANDVİÇ'];

  it('cari, stok ve genel arama her yazılışla aynı kayıtları bulur', async () => {
    for (const n of STORED) await party(n);
    const cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const unitId = (await api().get('/stock/units').expect(200)).body.items[0].id;
    for (const n of STORED) await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: n, unitId }).expect(201);

    const light = ['IŞIK GIDA', 'Işıkçı', 'isik', 'ışIK kırtasiye'].sort();
    const cases: [string, string[]][] = [
      ...['ışık', 'IŞIK', 'Işık', 'ışIK', 'isik', 'ISIK', 'İŞİK'].map((q): [string, string[]] => [q, light]),
      ['Işık gıda', ['IŞIK GIDA']],
      ['kirtas', ['ışIK kırtasiye']],
      ['köfte', ['ÇIĞ KÖFTE', 'İçli Köfte'].sort()],
      ['İÇLİ', ['İçli Köfte']],
      ['cig kofte', ['ÇIĞ KÖFTE']],
      ['sosisli sandviç', ['SOSİSLİ SANDVİÇ']],
      ['süt %3', ['Süt %3 yağlı']],
      ['a_b', ['a_b']],
      ['s\\b', ['ters\\bölü']],
      ['%', ['Süt %3 yağlı']],
      ['sası', []],
    ];
    for (const [q, expected] of cases) {
      expect([q, names((await api().get('/finance/parties').query({ businessId: A.businessId, q }).expect(200)).body.items)]).toEqual([q, expected]);
      expect([q, names((await api().get('/stock/products').query({ businessId: A.businessId, q }).expect(200)).body.items)]).toEqual([q, expected]);
      if (q.length < 2) continue;
      const groups = (await api().get('/search').query({ q }).expect(200)).body.groups as { type: string; items: { title: string }[] }[];
      expect([q, (groups.find((g) => g.type === 'party')?.items ?? []).map((i) => i.title).sort()]).toEqual([q, expected]);
    }
    expect((await api().get('/search').query({ q: 'IŞIKLI' }).expect(200)).body.groups.map((g: { type: string }) => g.type)).toContain('business');
  });

  it('Prisma süzgeci, ham SQL ve kasadaki kural aynı sonucu verir', async () => {
    const { foldTr, trContains, trMatch, trNameKey, readLetterCase, setAsciiOnly } = await import('../src/db/tr-search');
    const words = ['ışık', 'IŞIK', 'Işık', 'ışIK', 'işik', 'ISIK', 'sısı', 'şişçi', 'ŞİŞÇİ', 'sucuk', 'ŞÜÇÜK', 'öğüt', 'OGUT', 'gİıI', 'çok ışıklı gözlük', 'COK ISIKLI GOZLUK', 'bal', 'BAL', '%', '_', 'kır', 'KİR', 'KÂĞIT', 'kâğıt', "ŞEF'İN \"İĞDE\"si", 'مطعم النور', 'CAFÉ', 'café'];
    await db.query('UPDATE ledger_parties SET archived_at = now() WHERE account_id = $1', [A.accountId]);
    for (const w of words) {
      await db.query(`INSERT INTO ledger_parties (id, account_id, business_id, name, is_supplier, created_by_name, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, true, 'Sahip', now())`, [A.accountId, A.businessId, w]);
    }
    const check = async (tx: Tx) => {
      for (const q of words) {
        const expected = words.filter((w) => foldTr(w).includes(foldTr(q))).sort();
        expect([q, names(await tx.ledgerParty.findMany({ where: { accountId: A.accountId, archivedAt: null, ...trContains('name', q) } }))]).toEqual([q, expected]);
        const raw = await tx.$queryRaw<{ name: string }[]>`SELECT p.name FROM ledger_parties p WHERE p.account_id = ${A.accountId}::uuid AND p.archived_at IS NULL AND ${trMatch(Prisma.sql`p.name`, q)}`;
        expect([q, names(raw)]).toEqual([q, expected]);
      }
      const [{ same }] = await tx.$queryRaw<{ same: number }[]>`SELECT count(*)::int AS same FROM ledger_parties p WHERE p.account_id = ${A.accountId}::uuid AND p.archived_at IS NULL AND ${trNameKey(Prisma.sql`p.name`)} = 'şişçi'`;
      expect(same).toBe(2);
    };
    await app.get(PrismaService).run({ accountId: A.accountId }, check);
    // Mac ve Windows yerel kurulumu veritabanını --locale=C ile açar: Ş, Ç, Ğ, Ü, Ö orada küçülmez.
    await db.query('ALTER TABLE ledger_parties ALTER COLUMN name TYPE text COLLATE "C"');
    const plainC = new PrismaClient({ datasourceUrl: testEnv().ownerUrl }); // uygulamanın hazır sorguları eski sütun türüne bağlı
    setAsciiOnly(true);
    try {
      await check(plainC as unknown as Tx);
    } finally {
      await readLetterCase(plainC);
      await plainC.$disconnect();
      await db.query('ALTER TABLE ledger_parties ALTER COLUMN name TYPE text COLLATE "default"');
    }
  });

  it('serbest yazılan tedarikçi adı kartına bağlanır; kır ile kir ayrı kalır', async () => {
    const categoryId = (await api().get('/finance/categories').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
    const expense = async (supplierName: string) =>
      (await api().post('/finance/expenses').send({ branchId: A.branchId, categoryId, businessDate: day(), amount: 1_000, paymentMethod: 'CASH', supplierName }).expect(201)).body.id as string;
    const before = [await expense('ALTIN ÇINAR'), await expense('ALTİN ÇINAR'), await expense('Altın Cınar')];
    const card = await party('Altın Çınar');
    const linked = async (id: string) => (await db.query('SELECT supplier_id FROM expenses WHERE id = $1', [id])).rows[0].supplier_id;
    expect(await Promise.all(before.map(linked))).toEqual([card.id, null, null]);
    expect(await linked(await expense('altın ÇINAR'))).toBe(card.id);
    expect(await linked(await expense('altin çinar'))).toBeNull();
  });

  it('aynı ürünün fiyat geçmişi bütün yazılışlarını toplar', async () => {
    const partyId = (await party('Hal')).id;
    for (const [i, productName] of ['KIRMIZI BİBER', 'Kırmızı biber', 'kirmizi biber'].entries()) {
      const inv = (
        await api()
          .post('/finance/invoices')
          .send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId, documentNo: `KB-${i}`, documentDate: day(), lines: [{ productName, quantity: 1, unit: 'kg', unitPrice: 1_000 * (i + 1), vatRate: 1 }] })
          .expect(201)
      ).body;
const approve = (body: object) => api().post(`/finance/invoices/${inv.id}/approve`).send(body);
      // Fiyat sapması da ürünü yazılışından bağımsız tanır; "kirmizi" başka addır.
      if (i === 1) expect((await approve({}).expect(409)).body).toMatchObject({ code: 'PRICE_DEVIATION', deviations: [{ previousDocumentNo: 'KB-0' }] });
      await approve(i === 1 ? { acknowledgePriceDeviation: true } : {}).expect((r) => { if (r.status >= 300) throw new Error(r.text); });
    }
    const history = (await api().get('/finance/invoice-lines/price-history').query({ businessId: A.businessId, productName: 'kırmızı BİBER' }).expect(200)).body;
    expect(history.suppliers.flatMap((s: { names: string[] }) => s.names).sort()).toEqual(['KIRMIZI BİBER', 'Kırmızı biber'].sort());
    const lines = (await api().get('/finance/invoice-lines').query({ businessId: A.businessId, productName: 'kırmızı BİBER' }).expect(200)).body;
    expect(lines.totals.count).toBe(2);
  });

  it('aynı ad denetiminde % ve _ harf olarak karşılaştırılır', async () => {
    const make = (name: string) => api().post('/task-templates').send({ name, items: [{ text: 'Madde' }] });
    await make('İndirim yaz 10').expect(201);
    await make('İndirim %10').expect(201);
    await make('indirim %10').expect(409);
  });

  it('genel arama bir harfi yanlış, eksik, fazla ya da yeri değişmiş adı da bulur; doğru yazım varsa yalnız onu verir', async () => {
    const other = await signup(app, 'Yabancı Hesap');
    for (const m of ['FINANCE', 'STOCK']) await as(app, other.token, other.accountId).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await as(app, other.token, other.accountId).post('/finance/parties').send({ businessId: other.businessId, name: 'Yıldırım Toptan', isSupplier: true }).expect(201);
    const old = await party('Yıldırım Eski');
    await db.query('UPDATE ledger_parties SET archived_at = now() WHERE id = $1', [old.id]);
    for (const n of ['Yıldırım Toptan', 'Kasap Ahmet', 'Kasar Dünyası', 'Yüzde 100% Doğal']) await party(n);
    const found = async (q: string) => ((await api().get('/search').query({ q }).expect(200)).body.groups.find((g: any) => g.type === 'party')?.items ?? []).map((i: any) => i.title);
    // Yanlış, eksik, fazla, yer değişmiş (tam ortası dahil), ilk ve son harf, ikinci sözcük, birlikte iki sözcük.
    for (const q of ['yildirin', 'yıldrım', 'yılldırım', 'yıldıırm', 'yılıdrım', 'zıldırım', 'yıldırmı', 'topdan', 'topta', 'yıldırım tptan', 'YILDİRİN']) expect([q, await found(q)]).toEqual([q, ['Yıldırım Toptan']]);
    expect(await found('kasap')).toEqual(['Kasap Ahmet']);
    expect(await found('kasat')).toEqual(['Kasap Ahmet', 'Kasar Dünyası']);
    for (const q of ['yıldorin', 'tapta',  'ıldırrm', 'ksp', '1234567', '%%%%', '____', '100% dogsl x', '\\\\\\\\']) expect([q, await found(q)]).toEqual([q, []]);
    expect(await found('100% dogsl')).toEqual(['Yüzde 100% Doğal']);
    for (const n of ['Domates (salkım)', 'Et/Balık Evi', 'Coca-Cola İçecek']) await party(n);
    for (const [q, name] of [['salkın', 'Domates (salkım)'], ['balil', 'Et/Balık Evi'], ['et/balil', 'Et/Balık Evi'], ['coca-colq', 'Coca-Cola İçecek']]) expect([q, await found(q)]).toEqual([q, [name]]);
    // Bir türde tam sonuç varken öteki türden yakın yazım gelmez; emojide kesilen uzun metin 500 vermez.
    await api().post('/branches').send({ businessId: A.businessId, name: 'Kasat' }).expect(201);
    expect((await api().get('/search').query({ q: 'kasat' }).expect(200)).body.groups.map((g: any) => g.type)).toEqual(['branch']);
    await api().get('/search').query({ q: `${'a'.repeat(59)}😀😀` }).expect(200);
  });

  it('yakın yazım aynı adlı çok kayıtta en yeni ve yetki içindeki kaydı kaçırmaz', async () => {
    const other = (await api().post('/branches').send({ businessId: A.businessId, name: 'Uzak Şube' }).expect(201)).body.id;
    const add = (branch: string, count: number, at: string) =>
      db.query(`INSERT INTO tasks (id, account_id, branch_id, title, created_by_id, created_at, updated_at) SELECT gen_random_uuid(), $1, $2, 'Kasa sayımı', (SELECT id FROM users LIMIT 1), $4::timestamp, now() FROM generate_series(1, $3) RETURNING id`, [A.accountId, branch, count, at]);
    await add(other, 8000, '2026-01-01');
    const mine = (await add(A.branchId, 1, '2026-02-01')).rows[0].id;
    const near = (await api().get('/search').query({ q: 'kasa sayimu' }).expect(200)).body.groups.find((g: any) => g.type === 'task').items;
    expect(near.map((i: any) => i.id)).toContain(mine);
  });

  it('yakın arama 50 bin cari kaydında hızlıdır', async () => {
    await db.query("INSERT INTO ledger_parties (id, account_id, business_id, name, is_supplier, created_by_name, updated_at) SELECT gen_random_uuid(), $1, $2, 'Firma ' || md5(g::text), true, 'Deneme', now() FROM generate_series(1, 50000) g", [A.accountId, A.businessId]);
    await db.query('ANALYZE ledger_parties');
    for (const q of ['yıldırin', 'uzun bir firma adi yıldırin toptan gida']) {
      const at = Date.now();
      await api().get('/search').query({ q }).expect(200);
      expect(Date.now() - at).toBeLessThan(3_000);
    }
  });
});
