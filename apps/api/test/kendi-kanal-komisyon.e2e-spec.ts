/** simpra-musteri-baglanti-40: işletmenin kendi satış kanalının komisyonu. Kanal bir sipariş türüdür; oran şubede, başlangıç tarihiyle durur. */
import { randomUUID } from 'node:crypto';

import { pos5Setup, type Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('kendi satış kanalının komisyonu', () => {
  let k: Pos5;
  const api = () => k.kit.api(k.A);
  const day = (offset = 0) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
  const panel = () => `/pos/delivery/${k.A.branchId}`;
  const commission = (data: object, status = 200) => api().post(`${panel()}/commission`).send(data).expect(status);
  const own = async () => (await api().get(panel()).expect(200)).body.ownChannels as { name: string; commission: { rateBp: number | null; history: unknown[] } }[];
  const report = async (from = day(), to = day()) => (await api().get('/sales-reports/channels').query({ from, to }).expect(200)).body;
  const row = (r: any, label: string) => r.rows.find((x: any) => x.label === label);
  /** Nakit kapanan satış: kebap 300 TL. */
  const sell = async (typeName?: string) => {
    const { ticket } = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), ...(typeName ? { typeName } : {}) }).expect(200)).body;
    const t = (await k.kit.cmd(k.M(), ticket, { type: 'ADD_ITEM', menuItemId: k.items.kebap } as any)).ticket;
    return (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id } as any)).ticket;
  };

  beforeAll(async () => {
    k = await pos5Setup('Kanal Kafe');
    await k.putSettings({ tableSales: true, multiTicket: true, orderTypes: ['Wolt', 'Servis aracı'] });
    await sell();
    await sell('Wolt');
    await sell('Servis aracı');
  });
  afterAll(async () => k?.close());

  let before: any;
  it('oran girilmemişken rapor değişmez, panel kanalları oransız listeler', async () => {
    before = await report();
    expect(before.rows).toHaveLength(1);
    expect(before.totals).toMatchObject({ net: 90_000, commission: 0, after: 90_000 });
    expect(await own()).toEqual([
      { name: 'Wolt', commission: { rateBp: null, history: [] } },
      { name: 'Servis aracı', commission: { rateBp: null, history: [] } },
    ]);
  });

  it('tanımlı olmayan tür ve bozuk ad reddedilir', async () => {
    await commission({ platform: 'TYPE:Yok', rateBp: 1000 }, 400);
    await commission({ platform: 'TYPE:', rateBp: 1000 }, 400);
    await commission({ platform: 'Wolt', rateBp: 1000 }, 400);
    await commission({ platform: 'TYPE:Wolt' }, 400);
  });

  it('oran girilince kanal kendi adıyla ayrılır; öbür tür ve toplam ciro değişmez', async () => {
    const { body } = await commission({ platform: 'TYPE:Wolt', rateBp: 1250 });
    expect(body).toMatchObject({ platform: 'TYPE:Wolt', rateBp: 1250, filled: 0, history: [{ from: day(), rateBp: 1250 }] });
    const r = await report();
    expect(row(r, 'Wolt')).toMatchObject({ group: 'channel', receipts: 1, net: 30_000, share: 33.3, commission: 3_750, after: 26_250 });
    expect(r.rows.filter((x: any) => x.label !== 'Wolt')).toEqual([expect.objectContaining({ label: before.rows[0].label, receipts: 2, net: 60_000, commission: 0, after: 60_000 })]);
    expect(r.totals).toMatchObject({ receipts: 3, net: 90_000, commission: 3_750, after: 86_250 });
    expect(r.chart.series.map((s: any) => s.name)).toContain('Wolt');
    expect(r.cards.find((c: any) => c.key === 'channel')).toMatchObject({ value: 33.3 });
    const csv = (await api().get('/sales-reports/channels/export').query({ from: day(), to: day(), format: 'csv' }).buffer(true).expect(200)).text;
    expect(csv).toContain('Wolt');
  });

  it('iade komisyonu da geri alır', async () => {
    const t = await sell('Wolt');
    expect(row(await report(), 'Wolt')).toMatchObject({ net: 60_000, commission: 7_500 });
    await k.kit.cmd(k.W(), t, { type: 'REFUND', reason: 'Müşteri iade etti', ...k.approve() } as any);
    expect(row(await report(), 'Wolt')).toMatchObject({ receipts: 2, net: 30_000, commission: 3_750, after: 26_250 });
  });

  it('başlangıçtan önceki satışta oran eksik sayılır; eski güne oran girilince tamamlanır, yeni oran eskisini bozmaz', async () => {
    await k.db.query(`UPDATE sales SET sold_at = sold_at - interval '5 days' WHERE id = (SELECT sale_id FROM pos_tickets WHERE type_name = 'Wolt' AND account_id = $1 ORDER BY number LIMIT 1)`, [k.A.accountId]);
    const gap = await report(day(-6));
    expect(row(gap, 'Wolt')).toMatchObject({ net: 30_000, commission: null, after: null, commissionMissing: 1 });
    expect(gap.totals).toMatchObject({ commission: null, after: null });
    expect(gap.notes.join(' ')).toContain('1 fişte kendi satış kanalınızın komisyon oranı girilmemiş');
    expect(gap.notes.join(' ')).not.toContain('pazaryeri fişinde');
    expect(gap.cards.find((c: any) => c.key === 'market').hint).not.toBe('Komisyon oranı girilmedi');
    await commission({ platform: 'TYPE:Wolt', from: day(-6), rateBp: 1000 });
    expect(row(await report(day(-6)), 'Wolt')).toMatchObject({ net: 30_000, commission: 3_000, after: 27_000 });
    // Oran başlamadan önceki dönem bugünkü rapordur.
    expect((await report(day(-20), day(-10))).rows).toEqual([]);
  });

  it('telefon siparişi de kanalın adıyla ayrılır, paket satırında ikinci kez sayılmaz', async () => {
    const was = await report();
    const post = async (path: string, body: object) => (await k.M().post(`/pos/terminal/delivery/orders${path}`).send(body).expect(201)).body;
    const { id } = await post('', { clientOpId: randomUUID(), items: [{ menuItemId: k.items.kebap, quantity: 1 }], orderType: 'TAKEAWAY', paymentChannel: 'CASH', typeName: 'Wolt' });
    for (const action of ['approve', 'prepared', 'deliver']) await post(`/${id}`, { action, ...(action === 'approve' ? { minutes: 15 } : {}) });
    const r = await report();
    expect(r.rows.reduce((a: number, x: any) => a + x.net, 0)).toBe(r.totals.net);
    expect(row(r, 'Wolt').net).toBe(row(was, 'Wolt').net + 30_000);
    expect(r.rows.some((x: any) => x.group === 'own')).toBe(false);
  });

  it('asistan ve paket payı, oranı girilmiş kanaldan gelen paketi de sayar', async () => {
    const r = await report();
    const wolt = r.sections[0].rows.find((x: any) => x.label === 'Wolt');
    expect(wolt).toMatchObject({ type: 'Kendi kanalı', net: row(r, 'Wolt').net, deliveryReceipts: 1, deliveryNet: 30_000, deliveryCommission: 3_750, deliveryAfter: 26_250 });
    expect(r.cards.find((c: any) => c.key === 'delivery').value).toBe(Math.round((30_000 / r.totals.net) * 1000) / 10);
    await api().put('/modules/AI').send({ enabled: true }).expect(200);
    const answer = (await api().post('/ai/ask').send({ text: 'Bugün paket servis cirosu' }).expect(200)).body.messages[1];
    expect(answer.intent).toBe('delivery_sales');
    expect(answer.content).toMatch(/Paket servis cirosu .*300.* 1 fiş/);
    expect(answer.content).toContain('kendi kanallarınız');
    expect(answer.table.rows).toEqual([['Wolt', 'Kendi kanalı', 1, expect.stringContaining('300'), expect.stringContaining('37,5'), expect.stringContaining('262,5')]]);
  });

  it('iade, yapıldığı günün değil satıldığı günün oranıyla düşülür', async () => {
    const was = row(await report(), 'Wolt');
    const t = await sell('Wolt');
    await k.kit.cmd(k.W(), t, { type: 'REFUND', reason: 'Müşteri iade etti', ...k.approve() } as any);
    // Satış beş gün öncesine taşınır, iadesi bugünde kalır.
    await k.db.query(`UPDATE sales SET sold_at = sold_at - interval '5 days' WHERE id = (SELECT sale_id FROM pos_tickets WHERE id = $1)`, [t.id]);
    const now = row(await report(), 'Wolt');
    // Beş gün önce %10, bugün %12,5.
    expect([now.net - was.net, now.commission - was.commission]).toEqual([-30_000, -3_000]);
  });

  it('ayarlardan kalkmış tür, oranı girilmemiş öbür şubede de listelenir ve oranı girilebilir', async () => {
    const other = (await api().post('/branches').send({ businessId: k.A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    await k.putSettings({ tableSales: true, multiTicket: true, orderTypes: ['Servis aracı'] });
    expect((await api().get(`/pos/delivery/${other}`).expect(200)).body.ownChannels).toEqual([
      { name: 'Servis aracı', commission: { rateBp: null, history: [] } },
      { name: 'Wolt', commission: { rateBp: null, history: [] } },
    ]);
    const set = (rateBp: number | null) => api().post(`/pos/delivery/${other}/commission`).send({ platform: 'TYPE:Wolt', rateBp }).expect(200);
    await set(900);
    await set(null);
  });

  it('kanal tablosu, kendi kanal komisyonunu düşmediğini bildirir', async () => {
    expect((await api().get(`${panel()}/orders`).query({ from: day(), to: day() }).expect(200)).body.ownCommission).toBe(true);
  });

  it('tür ayarlardan kalkınca oranı panelde kalır; bütün oranlar boşaltılınca rapor eski haline döner', async () => {
    await k.putSettings({ tableSales: true, multiTicket: true, orderTypes: ['Servis aracı'] });
    expect((await own()).map((c) => c.name)).toEqual(['Servis aracı', 'Wolt']);
    await commission({ platform: 'TYPE:Wolt', rateBp: null });
    await commission({ platform: 'TYPE:Wolt', from: day(-6), rateBp: null });
    const r = await report();
    expect(row(r, 'Wolt')).toBeUndefined();
    expect(r.totals.after).toBe(r.totals.net);
  });
});
