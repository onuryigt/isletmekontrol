/**
 * Çekmece geçmişi (`GET /pos/drawer/log`): bütün yetkili şubeler tek istekte,
 * süzgeçler, sayfalama, sayfadan bağımsız toplamlar, seçenek listeleri ve fiş
 * bağlantısı. Yalnız şubeyle yapılan eski çağrı aynı yanıtı vermeyi sürdürür.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../src/db/prisma.service';
import { createTestApp, signup, SignedUp } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const URL = '/pos/drawer/log';
const FROM = '2026-06-10T00:00:00.000Z';
const TO = '2026-06-11T00:00:00.000Z';
const at = (time: string) => new Date(`2026-06-10T${time}:00.000Z`);

describe('Çekmece geçmişi', () => {
  const businessName = 'Çekmece Geçmişi';
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kit: ReturnType<typeof posKit>;
  let kadikoy: string;
  let arsiv: string;
  let till: { id: string; deviceToken: string };
  let tillK: typeof till;
  let tillX: typeof till;
  let merkezSale: { ticketId: string; number: number; saleId: string };
  let kadikoySale: typeof merkezSale;
  const ayse = randomUUID();
  const mehmet = randomUUID();
  const zeynep = randomUUID();
  /** Kısa ad → kayıt kimliği. */
  const ids: Record<string, string> = {};

  const run = <T>(fn: Parameters<PrismaService['run']>[1], account = A) => app.get(PrismaService).run({ accountId: account.accountId }, fn) as Promise<T>;
  const log = (query: Record<string, string | number> = {}, who: { token: string } = A) => kit.api(who).get(URL).query({ from: FROM, to: TO, ...query });
  const body = async (query: Record<string, string | number> = {}, who: { token: string } = A) => (await log(query, who).expect(200)).body;
  const names = (b: { items: { id: string }[] }) => b.items.map((i) => Object.keys(ids).find((k) => ids[k] === i.id) ?? i.id);

  /** Yetkileri verilen yeni bir rolle kişi ekler. */
  async function person(name: string, permissions: { permission: string; scope: string }[], units: object[]): Promise<Person> {
    await kit.api(A).post('/roles').send({ name, permissions }).expect(201);
    return kit.invite(name, units, name);
  }

  /** Şubede satışı olan gerçek bir adisyon. */
  async function sell(terminal: typeof till, branchId: string, pin: string, itemId: string, methodId: string) {
    const cashier = await kit.invite('Personel', [{ branchId }], 'Kasiyer ' + pin);
    await kit.api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin }).expect(200);
    const t = kit.terminal(terminal.deviceToken, await kit.login(terminal.deviceToken, cashier.membershipId, pin));
    const ticket = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const added = (await kit.cmd(t, ticket, { type: 'ADD_ITEM', menuItemId: itemId })).ticket;
    await kit.cmd(t, added, { type: 'PAY', paymentMethodId: methodId });
    const row = await run<{ number: number; saleId: string | null }>((tx) => tx.posTicket.findUniqueOrThrow({ where: { id: ticket.id } }));
    expect(row.saleId).toBeTruthy();
    return { ticketId: ticket.id as string, number: row.number, saleId: row.saleId! };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Çekmece Geçmişi');
    B = await signup(app, 'Başka Hesap');
    kit = posKit(() => app, () => A);
    await kit.api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await kit.api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    const branch = async (name: string) => (await kit.api(A).post('/branches').send({ businessId: A.businessId, name }).expect(201)).body.id as string;
    kadikoy = await branch('Kadıköy');
    arsiv = await branch('Eski Şube');
    till = await kit.pairedTerminal(A, A.branchId, 'Kasa 1');
    tillK = await kit.pairedTerminal(A, kadikoy, 'Kasa 1');
    tillX = await kit.pairedTerminal(A, arsiv, 'Eski Kasa');
    const item = (await kit.api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 1000, taxRateBp: 1000 }).expect(201)).body.id;
    const card = (await kit.api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'CARD', name: 'Kart' }).expect(201)).body.id;
    merkezSale = await sell(till, A.branchId, '1357', item, card);
    kadikoySale = await sell(tillK, kadikoy, '9753', item, card);
    // Kalemi olmayan (satış kaydı bulunmayan) ve satışı silinmiş adisyonlar.
    const bare = randomUUID();
    const lost = randomUUID();
    const ticket = { accountId: A.accountId, businessId: A.businessId, branchId: A.branchId, openedByName: 'Ayşe' };

    const row = (key: string, r: { branchId: string; createdAt: Date } & Record<string, unknown>) => ({ id: (ids[key] = randomUUID()), accountId: A.accountId, type: 'DRAWER_OPEN', ...r });
    const M = { branchId: A.branchId, requestedTerminalId: till.id };
    const AYSE = { requestedByMembershipId: ayse, requestedByName: 'Ayşe' };
    const MEHMET = { requestedByMembershipId: mehmet, requestedByName: 'Mehmet' };
    const ZEYNEP = { requestedByMembershipId: zeynep, requestedByName: 'Zeynep' };
    await run(async (tx) => {
      await tx.posTicket.createMany({ data: [{ ...ticket, id: bare, number: 9001 }, { ...ticket, id: lost, number: 9002, saleId: randomUUID() }] });
      await tx.posDeviceCommand.createMany({
        data: [
          // Kişinin adı sonradan değişmiş: seçenekte son adı görünür.
          row('noSaleOk', { ...M, ...AYSE, requestedByName: 'Ayşe Eski', reason: 'NO_SALE', status: 'OK', note: 'bozuk para', createdAt: at('08:00') }),
          row('noSaleFail', { ...M, ...AYSE, reason: 'NO_SALE', status: 'FAILED', errorCode: 'X', error: 'Açılmadı', createdAt: at('08:10') }),
          row('saleOk', { ...M, ...MEHMET, reason: 'SALE', status: 'OK', ticketId: merkezSale.ticketId, createdAt: at('09:00') }),
          row('saleTimeout', { ...M, ...MEHMET, reason: 'SALE', status: 'TIMEOUT', ticketId: lost, createdAt: at('09:10') }),
          row('refund', { ...M, ...MEHMET, reason: 'REFUND', status: 'NO_BRIDGE', createdAt: at('09:20') }),
          row('cashIn', { ...M, ...AYSE, reason: 'CASH_IN', status: 'PENDING', createdAt: at('09:30') }),
          row('cashOut', { ...M, ...AYSE, reason: 'CASH_OUT', status: 'SENT', createdAt: at('09:40') }),
          row('anonymous', { branchId: A.branchId, reason: 'SALE', status: 'OK', ticketId: bare, createdAt: at('09:50') }),
          row('kNoSale', { branchId: kadikoy, requestedTerminalId: tillK.id, ...MEHMET, reason: 'NO_SALE', status: 'OK', createdAt: at('10:00') }),
          row('kSale', { branchId: kadikoy, requestedTerminalId: tillK.id, ...MEHMET, reason: 'SALE', status: 'OK', ticketId: kadikoySale.ticketId, createdAt: at('10:10') }),
          row('xNoSale', { branchId: arsiv, requestedTerminalId: tillX.id, ...ZEYNEP, reason: 'NO_SALE', status: 'UNSUPPORTED', createdAt: at('10:20') }),
          // Listeye girmeyenler: başka komut türü, bitiş anı ve başlangıçtan önce.
          { ...row('bell', { ...M, ...ZEYNEP, status: 'OK', createdAt: at('10:30') }), type: 'BELL' },
          row('atEnd', { ...M, ...AYSE, reason: 'NO_SALE', status: 'OK', createdAt: new Date(TO) }),
          row('before', { ...M, ...AYSE, reason: 'NO_SALE', status: 'OK', createdAt: new Date(+new Date(FROM) - 1) }),
        ],
      });
      // Aynı anda düşen 1.100 kayıt: 1.000 sınırı, toplam ve sabit sıra için ayrı bir gün.
      await tx.posDeviceCommand.createMany({
        data: Array.from({ length: 1100 }, (_, i) => ({ accountId: A.accountId, type: 'DRAWER_OPEN', ...M, ...AYSE, reason: i % 4 ? 'SALE' : 'NO_SALE', status: i % 10 ? 'OK' : 'TIMEOUT', createdAt: new Date('2026-05-05T12:00:00.000Z') })),
      });
    });
    await run((tx) => tx.posDeviceCommand.createMany({ data: [{ accountId: B.accountId, branchId: B.branchId, type: 'DRAWER_OPEN', reason: 'NO_SALE', status: 'OK', requestedByMembershipId: randomUUID(), requestedByName: 'Yabancı', createdAt: at('10:40') }] }), B);
    await kit.api(A).post(`/branches/${arsiv}/archive`).expect((r) => expect([200, 201]).toContain(r.status));
  });
  afterAll(async () => {
    await app?.close();
  });

  const MERKEZ = ['anonymous', 'cashOut', 'cashIn', 'refund', 'saleTimeout', 'saleOk', 'noSaleFail', 'noSaleOk'];
  const ALL = ['xNoSale', 'kSale', 'kNoSale', ...MERKEZ];

  it('eski çağrı: yalnız şubeyle aynı alanlar ve özet; yeni alanlar eklenir', async () => {
    const b = await body({ branchId: A.branchId });
    expect(b).toMatchObject({ from: FROM, to: TO, total: 8 });
    expect(b.summary).toEqual({ total: 8, opened: 3, noSale: 2, noSaleOpened: 1, sale: 3, refund: 1, cashIn: 1, cashOut: 1, failed: 3 });
    expect(names(b)).toEqual(MERKEZ);
    expect(b.items.at(-1)).toEqual({
      id: ids.noSaleOk, at: '2026-06-10T08:00:00.000Z', reason: 'NO_SALE', note: 'bozuk para', status: 'OK', errorCode: null, error: null,
      staffName: 'Ayşe Eski', terminalName: 'Kasa 1', ticketId: null, paymentMethodId: null,
      branchId: A.branchId, branchName: 'Merkez', businessName, staffId: ayse, terminalId: till.id, ticketNumber: null, saleId: null,
    });
    expect(b.items[0]).toMatchObject({ staffName: null, terminalName: null, staffId: null, terminalId: null });
  });

  it('tarih verilmezse son 24 saat; sayfalama verilmezse en çok 1.000 satır, toplam yine tam', async () => {
    const recent = (await kit.api(A).get(URL).expect(200)).body;
    expect(+new Date(recent.to) - +new Date(recent.from)).toBe(24 * 3_600_000);
    expect(recent).toMatchObject({ total: 0, items: [], options: { staff: [], terminals: [] } });
    const day = { from: '2026-05-05T00:00:00.000Z', to: '2026-05-06T00:00:00.000Z' };
    const b = await body({ ...day, branchId: A.branchId });
    expect(b.items).toHaveLength(1000);
    expect(b.total).toBe(1100);
    expect(b.summary).toMatchObject({ total: 1100, opened: 990, failed: 110, noSale: 275, noSaleOpened: 220, sale: 825 });
  });

  it('sayfalar aynı andaki kayıtlarda da çakışmaz ve toplamı değiştirmez', async () => {
    const day = { from: '2026-05-05T00:00:00.000Z', to: '2026-05-06T00:00:00.000Z' };
    const seen = new Set<string>();
    let summary: unknown;
    for (let offset = 0; offset < 1200; offset += 200) {
      const b = await body({ ...day, limit: 200, offset });
      expect(b.items).toHaveLength(offset === 1000 ? 100 : 200);
      for (const i of b.items) seen.add(i.id);
      summary ??= b.summary;
      expect(b.summary).toEqual(summary);
      expect(b.total).toBe(1100);
    }
    expect(seen.size).toBe(1100);
    // Yalnız `offset` verilirse de sayfa sınırı geçerli; sonun ötesi boş sayfa, dolu toplam.
    expect((await body({ ...day, offset: 0 })).items).toHaveLength(200);
    expect(await body({ ...day, offset: 5000 })).toMatchObject({ total: 1100, items: [] });
    expect(names(await body({ limit: 2, offset: 1 }))).toEqual(ALL.slice(1, 3));
  });

  it('şube verilmezse arşivdekiler dahil bütün yetkili şubeler; başka hesap görünmez', async () => {
    const b = await body();
    expect(names(b)).toEqual(ALL);
    expect(b.summary).toEqual({ total: 11, opened: 5, noSale: 4, noSaleOpened: 2, sale: 4, refund: 1, cashIn: 1, cashOut: 1, failed: 4 });
    expect(b.items.slice(0, 3).map((i: any) => [i.branchId, i.branchName, i.terminalName])).toEqual([
      [arsiv, 'Eski Şube', 'Eski Kasa'],
      [kadikoy, 'Kadıköy', 'Kasa 1'],
      [kadikoy, 'Kadıköy', 'Kasa 1'],
    ]);
    expect(names(await body({ branchId: arsiv }))).toEqual(['xNoSale']);
    await log({ branchId: B.branchId }).expect(404);
    expect(await body({ staffId: randomUUID() })).toMatchObject({ total: 0, items: [], summary: { total: 0, opened: 0, failed: 0 } });
  });

  it('başlangıç anındaki kayıt girer, bitiş anındaki girmez', async () => {
    const b = await body({ from: at('08:00').toISOString(), to: at('10:00').toISOString() });
    // `noSaleOk` tam başlangıçta, `kNoSale` tam bitişte.
    expect(names(b)).toEqual(MERKEZ);
    expect(b.summary).toMatchObject({ total: 8, opened: 3, noSale: 2, noSaleOpened: 1 });
  });

  it('süzgeçler listeyi ve toplamı birlikte daraltır, seçenekleri daraltmaz', async () => {
    const options = {
      staff: [{ id: ayse, name: 'Ayşe' }, { id: mehmet, name: 'Mehmet' }, { id: zeynep, name: 'Zeynep' }],
      terminals: [
        { id: tillX.id, name: 'Eski Kasa', branchId: arsiv, branchName: 'Eski Şube', businessName, removed: false },
        { id: tillK.id, name: 'Kasa 1', branchId: kadikoy, branchName: 'Kadıköy', businessName, removed: false },
        { id: till.id, name: 'Kasa 1', branchId: A.branchId, branchName: 'Merkez', businessName, removed: false },
      ],
    };
    const cases: [Record<string, string>, string[]][] = [
      [{ result: 'opened' }, ['kSale', 'kNoSale', 'anonymous', 'saleOk', 'noSaleOk']],
      [{ result: 'failed' }, ['xNoSale', 'refund', 'saleTimeout', 'noSaleFail']],
      [{ result: 'waiting' }, ['cashOut', 'cashIn']],
      [{ reason: 'REFUND' }, ['refund']],
      [{ reason: 'CASH_IN,CASH_OUT' }, ['cashOut', 'cashIn']],
      [{ staffId: mehmet }, ['kSale', 'kNoSale', 'refund', 'saleTimeout', 'saleOk']],
      [{ terminalId: tillK.id }, ['kSale', 'kNoSale']],
      [{ staffId: mehmet, reason: 'SALE,NO_SALE', result: 'opened' }, ['kSale', 'kNoSale', 'saleOk']],
    ];
    for (const [query, expected] of cases) {
      const b = await body(query);
      expect([query, names(b)]).toEqual([query, expected]);
      expect([query, b.total, b.summary.total]).toEqual([query, expected.length, expected.length]);
      expect(b.options).toEqual(options);
      // Sayfa daralsa da özet aynı.
      expect((await body({ ...query, limit: 1 })).summary).toEqual(b.summary);
    }
    // Seçenekler şubeye ve tarihe uyar.
    expect((await body({ branchId: kadikoy, staffId: ayse })).options).toEqual({ staff: [options.staff[1]], terminals: [options.terminals[1]] });
  });

  it('fiş bağlantısı: satış varsa ve o şubede fiş görme yetkisi varsa dolu', async () => {
    const links = (b: any) => Object.fromEntries(b.items.filter((i: any) => i.ticketId).map((i: any) => [Object.keys(ids).find((k) => ids[k] === i.id), [i.ticketNumber, i.saleId]]));
    const own = links(await body());
    expect(own).toEqual({
      saleOk: [merkezSale.number, merkezSale.saleId],
      kSale: [kadikoySale.number, kadikoySale.saleId],
      anonymous: [9001, null],
      saleTimeout: [9002, null],
    });
    await kit.api(A).get('/sales/' + merkezSale.saleId).expect(200);

    // Çekmeceyi her şubede, fişi yalnız Merkez'de görebilen kişi.
    const partial = await person('Merkez fişi', [{ permission: 'POS_MANAGE', scope: 'ACCOUNT' }, { permission: 'SALES_VIEW', scope: 'BRANCH' }], [{ branchId: A.branchId }]);
    const seen = await body({}, partial);
    expect(names(seen)).toEqual(ALL);
    expect(links(seen)).toEqual({ ...own, kSale: [kadikoySale.number, null] });
    await kit.api(partial).get('/sales/' + merkezSale.saleId).expect(200);
    await kit.api(partial).get('/sales/' + kadikoySale.saleId).expect(403);
  });

  it('şube kapsamı: yalnız kendi şubesi; yetkisiz şube ve hiç yetkili şube yoksa 403', async () => {
    const narrow = await person('Kadıköy çekmece', [{ permission: 'POS_MANAGE', scope: 'BRANCH' }], [{ branchId: kadikoy }]);
    const b = await body({}, narrow);
    expect(names(b)).toEqual(['kSale', 'kNoSale']);
    expect(b.summary).toMatchObject({ total: 2, opened: 2 });
    expect(b.options).toEqual({ staff: [{ id: mehmet, name: 'Mehmet' }], terminals: [{ id: tillK.id, name: 'Kasa 1', branchId: kadikoy, branchName: 'Kadıköy', businessName, removed: false }] });
    expect(b.items[0]).toMatchObject({ ticketNumber: kadikoySale.number, saleId: null });
    // Yetkisiz şubenin terminali ya da kişisi süzgeçle de açılmaz.
    expect(await body({ terminalId: till.id }, narrow)).toMatchObject({ total: 0, items: [] });
    const denied = await log({ branchId: A.branchId }, narrow).expect(403);
    expect(denied.body.message).toBe('Bu şubenin çekmece kaydını görme yetkiniz yok.');

    const none = await person('Şubesiz çekmece', [{ permission: 'POS_MANAGE', scope: 'BRANCH' }], []);
    await log({}, none).expect(403);
    const other = await person('Çekmece göremez', [{ permission: 'SALES_VIEW', scope: 'ACCOUNT' }], []);
    await log({}, other).expect(403);
  });

  it('geçersiz süzgeç ve tarih 400; sınır 92 gün, saat geri alınırsa 1 saat fazlası', async () => {
    const bad: Record<string, string | number>[] = [
      { reason: 'YOK' }, { reason: 'SALE,YOK' }, { reason: '' }, { result: 'OK' }, { result: '' }, { staffId: 'x' }, { terminalId: 'x' }, { branchId: 'x' },
      { limit: 0 }, { limit: 201 }, { limit: 'abc' }, { limit: 1.5 }, { offset: -1 }, { offset: 'abc' }, { offset: '1e300' }, { bilinmeyen: '1' },
      { from: 'dün' }, { from: '2026-W24' }, { to: '2026-13-01' }, { from: TO, to: TO }, { from: TO, to: FROM },
      { from: '2026-01-01T00:00:00.000Z', to: '2026-04-03T01:00:00.001Z' },
    ];
    for (const q of bad) expect([q, (await log({ branchId: A.branchId, ...q })).status]).toEqual([q, 400]);
    const good = [
      { from: '2026-01-01T00:00:00.000Z', to: '2026-04-03T00:00:00.000Z' },
      { from: '2026-01-01T00:00:00.000Z', to: '2026-04-03T01:00:00.000Z' },
      // Yerel saatle 92 takvim günü; arada saat geri alınır.
      { from: '2026-08-01T00:00:00+02:00', to: '2026-11-01T00:00:00+01:00' },
    ];
    for (const q of good) expect([q, (await log(q)).status]).toEqual([q, 200]);
    // Bitiş verilmezse şimdiye kadar sayılır: eski bir başlangıç sınırı aşar.
    await kit.api(A).get(URL).query({ from: '2020-01-01T00:00:00.000Z' }).expect(400);
  });

  it('aynı adlı şubeler işletme adıyla, kaldırılmış terminal işaretiyle ayrılır', async () => {
    const other = (await kit.api(A).post('/businesses').send({ name: 'İkinci İşletme' }).expect(201)).body.id as string;
    const twin = (await kit.api(A).post('/branches').send({ businessId: other, name: 'Merkez' }).expect(201)).body.id as string;
    const [oldTill, newTill, twinTill] = [randomUUID(), randomUUID(), randomUUID()];
    const createdAt = new Date('2026-04-01T09:00:00.000Z');
    await run(async (tx) => {
      const till = (id: string, branchId: string, revokedAt: Date | null) => ({ id, accountId: A.accountId, branchId, name: 'Kasa 9', revokedAt });
      await tx.posTerminal.createMany({ data: [till(oldTill, A.branchId, createdAt), till(newTill, A.branchId, null), till(twinTill, twin, null)] });
      await tx.posDeviceCommand.createMany({
        data: [
          [A.branchId, oldTill],
          [A.branchId, newTill],
          [twin, twinTill],
        ].map(([branchId, requestedTerminalId]) => ({ accountId: A.accountId, branchId, requestedTerminalId, type: 'DRAWER_OPEN' as const, reason: 'NO_SALE', status: 'OK' as const, createdAt })),
      });
    });
    const day = { from: '2026-04-01T00:00:00.000Z', to: '2026-04-02T00:00:00.000Z' };
    const all = await body(day);
    expect(all.items.map((i: any) => [i.branchId, i.branchName, i.businessName]).sort()).toEqual(
      [
        [A.branchId, 'Merkez', businessName],
        [A.branchId, 'Merkez', businessName],
        [twin, 'Merkez', 'İkinci İşletme'],
      ].sort(),
    );
    const terminal = (id: string, branchId: string, business: string, removed: boolean) => ({ id, name: 'Kasa 9', branchId, branchName: 'Merkez', businessName: business, removed });
    expect(all.options.terminals).toHaveLength(3);
    expect(all.options.terminals).toEqual(expect.arrayContaining([terminal(oldTill, A.branchId, businessName, true), terminal(newTill, A.branchId, businessName, false), terminal(twinTill, twin, 'İkinci İşletme', false)]));
    const one = await body({ ...day, branchId: twin });
    expect(one.items[0].businessName).toBe('İkinci İşletme');
    expect(one.options.terminals).toEqual([terminal(twinTill, twin, 'İkinci İşletme', false)]);
  });
});
