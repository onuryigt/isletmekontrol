/**
 * Wi-Fi bilgileri ayrı sayfa ve ayrı izinle (POS_WIFI) yönetilir: kapsam, eşzamanlı
 * değişiklik, satış ekranını yöneten ama Wi-Fi izni olmayan kişi ve göçün dağılımı.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Client } from 'pg';

import { testEnv } from './helpers';
import type { SignedUp } from './helpers';
import type { Person } from './pos-helpers';
import { receiptWorld, ReceiptWorld, sellingTerminal, ticketWith } from './pos6-receipt-kit';

jest.setTimeout(120_000);

describe('Wi-Fi bilgileri', () => {
  let w: ReceiptWorld;
  let A: SignedUp;
  let B: SignedUp;
  let otherBranchId: string;
  let db: Client;
  const api = (who?: Person | SignedUp, account?: SignedUp) => w.kit.api(who ?? A, account);
  const url = (branchId: string) => `/pos/branch-info/${branchId}/wifi`;
  /** Tek izinli role sahip, yalnız ilk şubeye bağlı kişi. */
  const holder = async (permission: string) => {
    await api().post('/roles').send({ name: permission, permissions: [{ permission, scope: 'BRANCH' }] }).expect(201);
    return w.kit.invite(permission, [{ branchId: A.branchId }], permission);
  };

  beforeAll(async () => {
    w = await receiptWorld();
    ({ A, B } = w);
    otherBranchId = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db?.end();
    await w?.app.close();
  });

  it('ağ eklenir, okunur, karekodu gelir; aynı ad, otuz birinci ağ ve başka hesap reddedilir', async () => {
    const empty = (await api().get(url(A.branchId)).expect(200)).body;
    expect(empty).toMatchObject({ branchId: A.branchId, wifi: [], limit: 30, shown: 5, version: expect.any(String) });
    const saved = (await api().put(url(A.branchId)).send({ version: empty.version, wifi: [{ ssid: 'Kafe;Misafir', password: 'kahve2026', label: 'Salon' }, { ssid: 'Acik' }] }).expect(200)).body;
    expect(saved.wifi).toEqual([
      { ssid: 'Kafe;Misafir', password: 'kahve2026', label: 'Salon', qr: expect.stringMatching(/^data:image\/svg\+xml;base64,/) },
      { ssid: 'Acik', password: null, label: null, qr: expect.stringMatching(/^data:image\/svg\+xml;base64,/) },
    ]);
    expect(saved.version).not.toBe(empty.version);
    expect((await api().get(url(A.branchId)).expect(200)).body).toEqual(saved);
    const send = (wifi: unknown) => api().put(url(A.branchId)).send({ version: saved.version, wifi });
    expect((await send([{ ssid: 'X' }, { ssid: 'X' }]).expect(400)).body.code).toBe('POS_BRANCH_INFO_INVALID');
    await send(Array.from({ length: 31 }, (_, i) => ({ ssid: `Ag${i}` }))).expect(400);
    await api(B, B).get(url(A.branchId)).expect(404);
    await api(B, B).put(url(A.branchId)).send({ version: saved.version, wifi: [] }).expect(404);
  });

  it('başkası bu sırada değiştirdiyse üstüne yazmaz; fiş metni bu yoldan değişmez', async () => {
    await api().put(`/pos/branch-info/${A.branchId}`).send({ receiptFooter: 'Yine bekleriz' }).expect(200);
    const v = (await api().get(url(A.branchId)).expect(200)).body.version;
    const res = await Promise.all(['Bir', 'Iki'].map((ssid) => api().put(url(A.branchId)).send({ version: v, wifi: [{ ssid }] })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(res.find((r) => r.status === 409)!.body.code).toBe('POS_WIFI_CHANGED');
    expect((await api().get(`/pos/branch-info/${A.branchId}`).expect(200)).body.receiptFooter).toBe('Yine bekleriz');
  });

  it('yalnız Wi-Fi izni olan kişi kendi şubesinde yönetir, diğer satış ayarlarına giremez', async () => {
    const p = await holder('POS_WIFI');
    const now = (await api(p).get(url(A.branchId)).expect(200)).body;
    await api(p).put(url(A.branchId)).send({ version: now.version, wifi: [{ ssid: 'Yeni', password: '12345678' }] }).expect(200);
    await api(p).get(url(otherBranchId)).expect(403);
    await api(p).get(`/pos/branch-info/${A.branchId}`).expect(403);
    expect((await api(p).get('/me/branches?permission=POS_WIFI').expect(200)).body.map((b: { id: string }) => b.id)).toEqual([A.branchId]);
  });

  it('Wi-Fi izni olmayan yönetici şifreyi şube bilgisinden de göremez ve değiştiremez', async () => {
    const p = await holder('POS_MANAGE');
    await api(p).get(url(A.branchId)).expect(403);
    expect((await api(p).get(`/pos/branch-info/${A.branchId}`).expect(200)).body.wifi).toEqual([]);
    await api(p).put(`/pos/branch-info/${A.branchId}`).send({ wifi: [] }).expect(403);
    await api(p).put(`/pos/branch-info/${A.branchId}`).send({ receiptFooter: 'Güle güle' }).expect(200);
    expect((await api().get(url(A.branchId)).expect(200)).body.wifi).toHaveLength(1);
  });

  it('Wi-Fi izni olmayan işletme yöneticisi fiş ön izlemesinde, deneme baskısında ve yazdırma kuyruğunda şifreyi göremez', async () => {
    // 42 sütunda alt satıra bölünen uzun şifre de gizlenir.
    const long = 'UzunSifre-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJ';
    const now = (await api().get(url(A.branchId)).expect(200)).body;
    await api().put(url(A.branchId)).send({ version: now.version, wifi: [{ ssid: 'Fisteki', password: 'gizli-kahve' }, { ssid: 'Uzun', password: long }] }).expect(200);
    await api().post('/roles').send({ name: 'Wi-Fi görmeyen', permissions: [{ permission: 'POS_MANAGE', scope: 'BUSINESS' }] }).expect(201);
    const p = await w.kit.invite('Wi-Fi görmeyen', [{ businessId: A.businessId }], 'İzinsiz Yönetici');
    const printer = (await api().post('/pos/printers').send({ branchId: A.branchId, name: 'Kasa yazıcısı', connection: 'CLOUD', columns: 42, isDefault: true }).expect(201)).body;
    const till = await sellingTerminal(w);
    await ticketWith(w, till.client, [{ item: 'Latte' }]);
    const template = { businessId: A.businessId, branchId: A.branchId, kind: 'BILL', source: 'LAST_TICKET', columns: 42 };
    const secret = /gizli-kahve|UzunSifre|0123456789|ABCDEFGHIJ/;

    const own = (await api().post('/pos/receipt-templates/preview').send(template).expect(200)).body;
    expect(own.text).toContain('gizli-kahve');
    const seen = (await api(p).post('/pos/receipt-templates/preview').send(template).expect(200)).body;
    expect(seen).toMatchObject({ source: 'LAST_TICKET' });
    expect(seen.text).toContain('WiFi: Fisteki');
    expect(JSON.stringify(seen)).not.toMatch(secret);

    const test = async (who?: Person) => (await api(who).post('/pos/receipt-templates/test').send({ ...template, printerId: printer.id, clientRequestId: randomUUID() }).expect(200)).body.id as string;
    const job = async (id: string, who?: Person) => (await api(who).get('/pos/print-jobs/' + id).expect(200)).body;
    expect((await job(await test(p))).content).not.toMatch(secret);
    const printed = await test();
    expect((await job(printed)).content).toContain('gizli-kahve');
    const hidden = await job(printed, p);
    expect(hidden.content).toContain('WiFi: Fisteki');
    expect(hidden.content).toContain('Latte');
    expect(JSON.stringify(hidden)).not.toMatch(secret);
    // Şifre sonradan değişse de eski fişin satırı gizli kalır.
    const after = (await api().get(url(A.branchId)).expect(200)).body;
    await api().put(url(A.branchId)).send({ version: after.version, wifi: [{ ssid: 'Yeni', password: '12345678' }] }).expect(200);
    expect((await job(printed, p)).content).not.toContain('gizli-kahve');
  });

  it('otuz ağ yazılır; fişe ve müşteri ekranına listenin ilk beşi girer', async () => {
    const now = (await api().get(url(A.branchId)).expect(200)).body;
    const wifi = Array.from({ length: 30 }, (_, i) => ({ ssid: `Oda${i + 1}`, password: `sifre-${i + 100}` }));
    const saved = (await api().put(url(A.branchId)).send({ version: now.version, wifi }).expect(200)).body;
    expect(saved.wifi).toHaveLength(30);
    const till = await sellingTerminal(w, 'Kasa 2');
    const ilk = ['Oda1', 'Oda2', 'Oda3', 'Oda4', 'Oda5'];
    const ssids = (rows: { ssid: string }[]) => rows.map((r) => r.ssid);
    expect(ssids((await till.client.get('/pos/customer-display/local').expect(200)).body.wifi)).toEqual(ilk);
    await ticketWith(w, till.client, [{ item: 'Latte' }]);
    const text = (await api().post('/pos/receipt-templates/preview').send({ businessId: A.businessId, branchId: A.branchId, kind: 'BILL', source: 'LAST_TICKET', columns: 42 }).expect(200)).body.text as string;
    expect(text.match(/Oda\d+/g)).toEqual(ilk);
  });

  it('işlem geçmişine ağ adı yazılır, şifre yazılmaz', async () => {
    const rows = (await db.query(`SELECT meta::text AS meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.settings_updated'`, [A.accountId])).rows.map((r) => r.meta).join('\n');
    expect(rows).toContain('Yeni');
    expect(rows).not.toMatch(/12345678|kahve2026|gizli-kahve/);
  });

  it('göç, satış ekranını yöneten rol ve kişilere izni aynı kapsamla yazar; tekrarı bir şey değiştirmez', async () => {
    const granted = async () => (await db.query(`SELECT r.name, p.scope FROM role_permissions p JOIN roles r ON r.id = p.role_id WHERE p.account_id = $1 AND p.permission = 'POS_WIFI' ORDER BY 1`, [B.accountId])).rows;
    const before = await granted();
    expect(before.length).toBeGreaterThan(0);
    await db.query(`DELETE FROM role_permissions WHERE account_id = $1 AND permission = 'POS_WIFI'`, [B.accountId]);
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270301282500_wifi_izni/migration.sql'), 'utf8');
    for (let i = 0; i < 2; i++) await db.query('BEGIN;' + sql + 'COMMIT;');
    expect(await granted()).toEqual(before);
    expect((await db.query(`SELECT bool_and(relforcerowsecurity) AS ok FROM pg_class WHERE relname IN ('role_permissions', 'member_permission_overrides')`)).rows[0].ok).toBe(true);
  });
});
