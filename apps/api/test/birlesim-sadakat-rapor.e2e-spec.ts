/**
 * Ayrı ayrı geliştirilmiş özelliklerin birlikte çalışması: Excel fiyatını geri
 * alma ile şube farklarını merkeze döndürme, şube kopyalama ile sadakat ürün
 * seçimi ve komisyon oranı, şube süzgeçli rapor dosyası ile erişim denetimi,
 * kiosk ayarları ile sadakat bilgisi. Yeni tablolar hesaplar arasında kapalıdır.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { PrismaService } from '../src/db/prisma.service';
import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, testEnv } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

describe('sadakat, komisyon, fiyat ve rapor özellikleri birlikte', () => {
  const env = process.env;
  let app: INestApplication, db: Client, k: DeliveryKit, other: DeliveryKit;
  let category: string, tea: string, copied: string;
  const day = (offset = 0) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
  const own = async (id: string, branchId: string) => (await db.query('SELECT price, available FROM pos_menu_item_prices WHERE item_id = $1 AND branch_id = $2', [id, branchId])).rows[0] ?? null;
  const product = async (name: string, price: number, extra: object = {}) =>
    (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name, price, taxRateBp: 1000, ...extra }).expect(201)).body.id as string;

  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'fake' };
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    k = await deliveryKit(app, 'Birleşim Kafe');
    other = await deliveryKit(app, 'Birleşim Komşu');
    await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    category = (await k.api.post('/pos/menu/categories').send({ businessId: k.businessId, name: 'İçecek' }).expect(201)).body.id;
    tea = await product('Çay', 4_000, { menuCategoryId: category });
    await k.api.put('/loyalty/program').send({
      businessId: k.businessId, active: true, name: 'Kart', type: 'POINTS', earnRateBp: 1000,
      earnScope: { itemIds: [], categoryIds: [category] }, rewardScope: { itemIds: [tea], categoryIds: [] },
    }).expect(200);
    await k.platform({ platform: 'GETIR', commissionBp: 1500 });
    copied = (await k.api.post(`/branches/${k.branchId}/copy`).send({ name: 'Kopya şube' }).expect(201)).body.branch.id;
  });
  afterAll(async () => {
    process.env = env;
    await db?.end();
    await app?.close();
  });

  it('kopyalanan şubede sadakat ürün seçimi kendiliğinden geçerlidir', async () => {
    await k.api.put(`/pos/staff/${k.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    const boss = await k.kit.invite('Şube Müdürü', [{ branchId: copied }], 'Kopya Müdürü');
    await k.api.put(`/pos/staff/${boss.membershipId}/pin`).send({ pin: '7531' }).expect(200);
    const device = (await k.kit.pairedTerminal(k.owner, copied, 'Kopya kasa')).deviceToken;
    const till = k.kit.terminal(device, await k.kit.login(device, boss.membershipId, '7531'));
    const member = (await k.api.post('/loyalty/members').send({ businessId: k.businessId, name: 'Ayşe Üye', phone: '05321234567', consent: true }).expect(201)).body;
    let ticket = (await till.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const menuItemId of [tea, k.item]) ticket = (await k.kit.cmd(till, ticket, { type: 'ADD_ITEM', menuItemId, quantity: 1 })).ticket;
    ticket = (await k.kit.cmd(till, ticket, { type: 'SET_CUSTOMER', customer: member.code })).ticket;
    const line = ticket.lines.find((l: { menuItemId: string }) => l.menuItemId === tea).id;
    expect((await till.get(`/pos/tickets/${ticket.id}/loyalty`).expect(200)).body.products).toEqual({ mode: 'SELECTED', earnLineIds: [line], rewardLines: [{ lineId: line, name: 'Çay', amount: 4_000 }] });
  });

  it('komisyon oranı şubenin paket servis ayarıdır, kopyada yeni şubeye geçmez', async () => {
    const { rows } = await db.query('SELECT branch_id FROM pos_channel_commissions WHERE account_id = $1', [k.accountId]);
    expect(rows.map((r) => r.branch_id)).toEqual([k.branchId]);
    const getir = (await k.api.get(`/pos/delivery/${copied}`).expect(200)).body.platforms.find((p: { platform: string }) => p.platform === 'GETIR');
    expect(getir?.commission?.rateBp ?? null).toBeNull();
  });

  it('Excel fiyatı ile merkeze dönüş ayrı ayrı geri alınır, biri ötekinin yazdığını ezmez', async () => {
    const id = await product('Limonata', 10_000);
    const load = (price: string) => k.api.post('/pos/menu/price-import').send({ businessId: k.businessId, dryRun: false, rows: [{ row: 2, id, branches: [{ branchId: copied, price }] }] }).expect(200);
    const excel = (await load('95')).body.batchId as string;
    const reset = (await k.api.post('/pos/menu/items/branch-reset').send({ businessId: k.businessId, ids: [id] }).expect(200)).body.batchId as string;
    expect(await own(id, copied)).toBeNull();

    // "Son toplu değişiklik" dönüşü değil Excel dosyasını gösterir; dönüş bu uçtan geri alınamaz.
    expect((await k.api.get('/pos/menu/price-batches/last').query({ businessId: k.businessId }).expect(200)).body.batch.id).toBe(excel);
    await k.api.post(`/pos/menu/price-batches/${reset}/undo`).expect(404);

    // Dosyanın yazdığı fiyat merkeze döndürülmüştü; satır zaten dosyadan önceki hâlinde, yazılacak ve bildirilecek bir şey yok.
    const undone = (await k.api.post(`/pos/menu/price-batches/${excel}/undo`).expect(200)).body;
    expect(undone).toMatchObject({ prices: 0, branchPrices: 0, branchSkipped: [] });
    expect(await own(id, copied)).toBeNull();

    // Dönüşün geri alınması dosyanın fiyatını geri getirir.
    expect((await k.api.post(`/pos/menu/branch-resets/${reset}/undo`).expect(200)).body).toMatchObject({ prices: 1, skipped: [] });
    expect(await own(id, copied)).toEqual({ price: 9_500, available: true });
  });

  it.each(['csv', 'xlsx', 'pdf'])('şube süzgeçli %s dosyası yalnız yazdığı şubelere erişim ister', async (format) => {
    const params = { from: day(-1), to: day() };
    const boss = await k.kit.invite('Şube Müdürü', [{ branchId: k.branchId }, { branchId: copied }], 'İki Şube Müdürü');
    const api = k.kit.api(boss);
    const make = async (extra: object) => {
      const id = (await api.post('/report-files').send({ slug: 'branches', format, params: { ...params, ...extra } }).expect(201)).body.id as string;
      for (let i = 0; i < 200; i += 1) {
        const { body } = await api.get(`/report-files/${id}`).expect(200);
        if (body.status !== 'PENDING' && body.status !== 'RUNNING') {
          expect(body).toMatchObject({ status: 'READY', format });
          return id;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('Dosya hazırlanmadı.');
    };
    const all = await make({});
    const one = await make({ excludeBranches: copied });
    for (const id of [all, one]) await api.get(`/report-files/${id}/download`).expect(200);
    await db.query('DELETE FROM membership_units WHERE membership_id = $1 AND branch_id = $2', [boss.membershipId, copied]);
    expect((await api.get(`/report-files/${all}/download`).expect(403)).body.code).toBe('REPORT_ACCESS_CHANGED');
    await api.get(`/report-files/${one}/download`).expect(200);
  });

  it('kiosk menüsü hem kiosk ayarını hem sadakat bilgisini döner; modül kapanınca sadakat alanı kalkar', async () => {
    await k.save('/menu', { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true });
    await k.api.put(k.panel + '/kiosk').send({ idleSeconds: 45 }).expect(200);
    const t = await k.kit.pairedTerminal(k.owner, k.branchId, 'KIOSK');
    const profile = (await k.api.post('/pos/terminal-profiles').send({ businessId: k.businessId, name: 'Kiosk', role: 'KIOSK' }).expect(201)).body;
    await k.api.patch('/pos/terminals/' + t.id).send({ profileId: profile.id }).expect(200);
    const menu = async () => (await k.kit.terminal(t.deviceToken).get('/pos/qr/kiosk').expect(200)).body;
    const seen = await menu();
    expect(seen).toMatchObject({ kioskSettings: { idleSeconds: 45 }, loyalty: { type: 'POINTS', name: 'Kart', mode: 'SELECTED' } });
    const flags = Object.fromEntries(seen.items.map((i: { id: string; loyalty: object }) => [i.id, i.loyalty]));
    expect(flags).toMatchObject({ [tea]: { earn: true, reward: true }, [k.item]: { earn: false, reward: false } });
    await k.api.put('/modules/LOYALTY').send({ enabled: false }).expect(200);
    const closed = await menu();
    expect(closed.kioskSettings).toMatchObject({ idleSeconds: 45 });
    expect(closed).not.toHaveProperty('loyalty');
    expect(closed.items[0]).not.toHaveProperty('loyalty');
    await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
  });

  it('hesap verisi dökümünde sadakat ürün seçimi vardır; başka hesabınki boştur', async () => {
    const scopes = async (kit: DeliveryKit) => (await kit.api.get('/account/export').expect(200)).body.loyalty.scopes;
    expect(await scopes(k)).toEqual([expect.objectContaining({ businessId: k.businessId, earn: { itemIds: [], categoryIds: [category] }, reward: { itemIds: [tea], categoryIds: [] } })]);
    expect(await scopes(other)).toEqual([]);
  });

  it('yeni tablolar hesaplar arasında okunmaz ve yazılmaz', async () => {
    const prisma = app.get(PrismaService);
    const read = (accountId: string) => prisma.run({ accountId }, async (tx) => [
      await tx.loyaltyScope.count({ where: { businessId: k.businessId } }),
      await tx.posChannelCommission.count({ where: { branchId: k.branchId } }),
    ]);
    expect(await read(k.accountId)).toEqual([1, 1]);
    expect(await read(other.accountId)).toEqual([0, 0]);
    await expect(prisma.run({ accountId: other.accountId }, (tx) => tx.$executeRaw`
      INSERT INTO loyalty_scopes (id, account_id, business_id, valid_from, created_by_name) VALUES (${randomUUID()}::uuid, ${k.accountId}::uuid, ${k.businessId}::uuid, now(), 'x')`)).rejects.toThrow(/row-level security/);
    await expect(prisma.run({ accountId: other.accountId }, (tx) => tx.$executeRaw`
      INSERT INTO pos_channel_commissions (id, account_id, branch_id, platform, valid_from, rate_bp, created_by_name) VALUES (${randomUUID()}::uuid, ${k.accountId}::uuid, ${k.branchId}::uuid, 'GETIR', now(), 100, 'x')`)).rejects.toThrow(/row-level security/);
    await other.api.post(k.panel + '/commission').send({ platform: 'GETIR', rateBp: 100 }).expect(404);
  });
});
