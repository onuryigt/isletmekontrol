/**
 * Ciro soruları: yazılan dönemin ve şubelerin cirosu, panelin şube raporundaki
 * rakamın aynısı. Beklenen tutarlar elle hesaplandı. Kayıtlı iş günü, ciro
 * dışı tutar, iade, iptal, gece kesimi, farklı para birimi ve takip sorusu
 * gerçek PostgreSQL ile denenir.
 *
 * Takvim: bugün 23 Aralık 2026 Çarşamba, 21.00. Hafta 21 Aralık Pazartesi.
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import type { Access } from '../src/access/access';
import { AccessService } from '../src/access/access.service';
import { AiService } from '../src/ai/ai.service';
import { rangeText } from '../src/ai/period';
import { AI_PROVIDER, FakeAiProvider } from '../src/ai/provider';
import { AiToolsService } from '../src/ai/tools';
import { SalesDepthService } from '../src/sales/sales-depth.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const NOW = new Date('2026-12-23T21:00:00+03:00');

describe('asistan ciro soruları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let kadikoy: string;
  let clock = NOW;
  let provider: FakeAiProvider;
  let source: string;
  const api = (token = A.token) => as(app, token, A.accountId);
  const post = async (body: Record<string, unknown>, token = A.token) => (await api(token).post('/ai/ask').send(body).expect(200)).body;
  const ask = async (text: string, extra: object = {}, token = A.token) => {
    const r = await post({ text, ...extra }, token);
    expect([text, r.credits]).toEqual([text, 0]);
    return { ...r.messages[1], conversationId: r.conversation.id as string };
  };
  const access = async (): Promise<Access> => {
    const loaded = await app.get(AccessService).load(A.userId, A.accountId);
    return ((loaded as any).access ?? loaded) as Access;
  };
  const run = async (tool: string, input: object = {}, now = clock) => app.get(AiToolsService).run(tool, await access(), now, input);
  const tl = (minor: number) => `${(minor / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
  const panel = async (from: string, to: string, q: object = {}) => (await api().get('/sales-reports/branches').query({ from, to, ...q }).expect(200)).body;

  async function sale(branch: string, day: string, hm: string, total: number, o: { type?: string; status?: string; nonRevenue?: number; currency?: string; business?: string; businessDate?: string } = {}) {
    const id = randomUUID();
    await db.query(
      `INSERT INTO sales(id,account_id,business_id,branch_id,source_id,external_id,sold_at,business_date,type,status,total,non_revenue_total,currency,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now())`,
      [id, A.accountId, o.business ?? A.businessId, branch, source, id, new Date(`${day}T${hm}:00+03:00`).toISOString().slice(0, 19), o.businessDate ?? day, o.type ?? 'SALE', o.status ?? 'COMPLETED', total, o.nonRevenue ?? 0, o.currency ?? 'TRY'],
    );
    return id;
  }

  beforeAll(async () => {
    const previous = process.env.AI_DRIVER;
    process.env.AI_DRIVER = 'fake';
    try {
      app = await createTestApp();
    } finally {
      if (previous === undefined) delete process.env.AI_DRIVER;
      else process.env.AI_DRIVER = previous;
    }
    for (const s of [AiService, SalesDepthService]) (app.get(s) as { now: () => Date }).now = () => clock;
    provider = app.get<FakeAiProvider>(AI_PROVIDER);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ciro Kafe');
    await api().put('/modules/AI').send({ enabled: true }).expect(200);
    kadikoy = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    await api().post('/branches').send({ businessId: A.businessId, name: 'Boş Şube' }).expect(201);
    await db.query("UPDATE branches SET name = 'Merkez' WHERE id = $1", [A.branchId]);
    await db.query('UPDATE branches SET day_cutoff_hour = 4 WHERE account_id = $1', [A.accountId]);
    source = randomUUID();
    await db.query("INSERT INTO sales_sources(id,account_id,business_id,name,kind,updated_at) VALUES ($1,$2,$3,'Kasa','FILE',now())", [source, A.accountId, A.businessId]);
    const m = A.branchId;
    // Bugün: Merkez 100 - 20 ciro dışı - 10 iade = 70; Kadıköy 40.
    await sale(m, '2026-12-23', '12:00', 10_000, { nonRevenue: 2_000 });
    await sale(m, '2026-12-23', '13:00', 1_000, { type: 'RETURN' });
    await sale(m, '2026-12-23', '14:00', 99_900, { status: 'CANCELLED' });
    await sale(kadikoy, '2026-12-23', '12:00', 4_000);
    // Dün (22): 200; gece 01.30 satışı 22'nin iş günüdür: 30. Önceki gün (21): 50.
    await sale(m, '2026-12-22', '12:00', 20_000);
    await sale(m, '2026-12-23', '01:30', 3_000, { businessDate: '2026-12-22' });
    await sale(kadikoy, '2026-12-21', '12:00', 5_000);
    // Geçen hafta (14-20): 14 → 60, 15 → 80, 16 12.00 → 90, 16 22.00 → 7, 19 → 500 Kadıköy.
    await sale(m, '2026-12-14', '12:00', 6_000);
    await sale(m, '2026-12-15', '12:00', 8_000);
    await sale(m, '2026-12-16', '12:00', 9_000);
    await sale(m, '2026-12-16', '22:00', 700);
    await sale(kadikoy, '2026-12-19', '12:00', 50_000);
    // İki hafta önce (7-13): 11. Geçen ay: 5 Kasım 300, 23 Kasım 20.00 → 25 ve 22.00 → 35, 28 Kasım 1000 Kadıköy.
    await sale(m, '2026-12-10', '12:00', 1_100);
    await sale(m, '2026-11-05', '12:00', 30_000);
    await sale(m, '2026-11-23', '20:00', 2_500);
    await sale(m, '2026-11-23', '22:00', 3_500);
    await sale(kadikoy, '2026-11-28', '12:00', 100_000);
    // Ekim 450. Mart 2026 600. Geçen yıl 5 Ocak 70, 30 Aralık 2025 9.
    await sale(m, '2026-10-15', '12:00', 45_000);
    await sale(kadikoy, '2026-03-15', '12:00', 60_000);
    await sale(m, '2025-01-05', '12:00', 7_000);
    await sale(m, '2025-12-30', '12:00', 900);
  });
  afterEach(() => { clock = NOW; });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  const DEC = 7_000 + 4_000 + 20_000 + 3_000 + 5_000 + 6_000 + 8_000 + 9_000 + 700 + 50_000 + 1_100;
  const NOV = 30_000 + 2_500 + 3_500 + 100_000;
  /** Soru, araç, tarih aralığı, Merkez ve Kadıköy cirosu, önceki dönem. */
  const CASES: [string, string, string, string, number, number, number | null][] = [
    ['Ciro ne kadar?', 'revenue_today', '2026-12-23', '2026-12-23', 7_000, 4_000, 9_000],
    ['bugün ne kadar sattık', 'revenue_today', '2026-12-23', '2026-12-23', 7_000, 4_000, 9_000],
    ['Dün ne kadar sattık?', 'revenue_yesterday', '2026-12-22', '2026-12-22', 23_000, 0, 8_000],
    ['Bu hafta ciro', 'revenue_week', '2026-12-21', '2026-12-23', 30_000, 9_000, 23_000],
    ['Geçen hafta ciro', 'revenue_period', '2026-12-14', '2026-12-20', 23_700, 50_000, 1_100],
    ['Bu ay ciro ne kadar', 'revenue_period', '2026-12-01', '2026-12-23', DEC - 59_000, 59_000, 32_500],
    ['geçen ayın cirosu', 'revenue_period', '2026-11-01', '2026-11-30', 36_000, 100_000, 45_000],
    ['mart cirosu', 'revenue_period', '2026-03-01', '2026-03-31', 0, 60_000, null],
    ['bu yıl ciro', 'revenue_period', '2026-01-01', '2026-12-23', DEC - 59_000 + 36_000 + 45_000, 59_000 + 100_000 + 60_000, 7_000],
    ['son 7 gün ciro', 'revenue_period', '2026-12-17', '2026-12-23', 30_000, 59_000, 24_100],
    ['son 3 ay ciro', 'revenue_period', '2026-10-01', '2026-12-23', DEC - 59_000 + 36_000 + 45_000, 159_000, null],
  ];

  it.each(CASES)('%s → %s: %s – %s, panel raporuyla aynı', async (q, tool, from, to, merkez, kad, previous) => {
    const a = await ask(q);
    expect(a.intent).toBe(tool);
    const total = merkez + kad;
    expect(a.content).toContain(`Net ciro ${tl(total)}`);
    expect(a.content).toContain(String(Number(to.slice(8))));
    expect(a.content).toContain(to.slice(0, 4));
    if (previous === null) expect(a.content).toMatch(/kayıt yok/);
    else expect(a.content).toContain(tl(previous));
    // Tek toplam değil: her şube ayrı satırda, satışı olmayan da.
    const net = (name: string) => a.table.rows.find((r: string[]) => r[0].endsWith(`· ${name}`))[a.table.columns.indexOf('Net ciro')];
    const empty = tool === 'revenue_today' ? '0,00 TL' : 'Satış yok';
    expect(a.table.rows).toHaveLength(3);
    expect([net('Merkez'), net('Kadıköy'), net('Boş Şube')]).toEqual([merkez ? tl(merkez) : empty, kad ? tl(kad) : empty, empty]);
    // Aynı aralıkla açılan panel raporu.
    const r = await panel(from, to);
    expect(r.totals.net).toBe(total);
    const byName = Object.fromEntries(r.rows.map((x: any) => [x.branch, x.net]));
    expect(byName).toMatchObject({ Merkez: merkez, Kadıköy: kad });
    const out = await run(tool, { text: q });
    expect(out.data).toMatchObject({ from, to, net: total, receipts: r.totals.receipts, currency: 'TRY', unit: 'minor', results: [{ currency: 'TRY', net: total, returns: r.totals.returns, previousNet: previous ?? 0 }] });
    expect(a.sources[0].path).toBe(`/panel/satis-raporlari/branches?from=${from}&to=${to}`);
  });

  it('tek gün ve haftanın günü kendi gününü okur, bir hafta önceki aynı günle kıyaslanır', async () => {
    for (const [q, day, week] of [["5 Kasım'da ciro ne kadardı?", '2026-11-05', '2026-10-29'], ['Geçen cuma ciro', '2026-12-18', '2026-12-11'], ['Pazar günü ne kadar sattık', '2026-12-20', '2026-12-13']] as const) {
      const a = await ask(q);
      const net = (await panel(day, day)).totals.net;
      expect([q, a.intent]).toEqual([q, 'revenue_period']);
      expect(a.content).toContain(rangeText({ from: day, to: day }));
      if (net) expect(a.content).toContain(tl(net));
      else expect(a.content).toMatch(/satış yok/);
      expect(a.content).toContain(rangeText({ from: week, to: week }));
    }
    expect((await ask("5 Kasım'da ciro ne kadardı?")).content).toContain('Perşembe (5 Kasım 2026)');
    const today = await ask('23 Aralık ciro');
    expect(today.content).toContain('Bugün (23 Aralık 2026)');
  });

  it('şube şube sorulunca her şubenin satırı gelir; adı yazılan şube yalnız kendisidir', async () => {
    for (const q of ['Şube şube ciroları söyle', 'hangi şube ne kadar sattı', 'her şubenin cirosu bu ay', 'şubelerin geçen haftaki cirosu']) {
      const a = await ask(q);
      expect([q, a.table?.rows.length]).toEqual([q, 3]);
    }
    const a = await ask("Kadıköy'ün geçen haftaki cirosu");
    expect(a.table.rows).toEqual([['Ciro Kafe · Kadıköy', tl(50_000), 1, 'Satış yok', '—']]);
    expect(a.content).toContain('Kadıköy · Geçen hafta (14 Aralık 2026 – 20 Aralık 2026)');
    expect((await panel('2026-12-14', '2026-12-20', { branchId: kadikoy })).totals.net).toBe(50_000);
    expect(a.sources[0].path).toContain(`branchId=${kadikoy}`);
    for (const [q, tool, net] of [['Kadıköy bugün ne kadar sattı', 'revenue_today', 4_000], ['Kadıköy dün ciro', 'revenue_yesterday', 0], ['Kadıköy bu hafta ciro', 'revenue_week', 9_000]] as const) {
      const r = await ask(q);
      expect([q, r.intent, r.table?.rows.length ?? 0]).toEqual([q, tool, net ? 1 : 0]);
      if (net) expect(r.content).toContain(tl(net));
      else expect(r.content).toMatch(/satış yok/);
      expect(JSON.stringify(r)).not.toContain('Merkez');
    }
    // Olmayan şube: rakam yok.
    const none = await ask('Bostancı şubesinin bu ayki cirosu');
    expect(none.content).toContain('bulamadım');
    expect(none.table).toBeNull();
  });

  it('eski araç anahtarları: soru yazılmadan varsayılan dönem, yazılınca yazılan dönem; tanınmayan kalem rakam almaz', async () => {
    expect((await run('revenue_yesterday')).data).toMatchObject({ day: '2026-12-22', net: 23_000, receipts: 2, avgBasket: 11_500, previousDayNet: 5_000, lastWeekNet: 8_000, currency: 'TRY' });
    expect((await run('revenue_week')).data).toMatchObject({ weekStart: '2026-12-21', net: 39_000, previousNet: 23_000, currency: 'TRY' });
    expect((await run('revenue_today')).data).toMatchObject({ totals: [{ currency: 'TRY', net: 11_000, receipts: 2, returns: 1_000, lastWeek: 9_000, lastCount: 1 }] });
    expect((await run('revenue_today', { text: "Today's revenue" })).text).toContain(tl(11_000));
    expect((await run('revenue_week', { text: 'Geçen hafta ciro' })).data).toMatchObject({ from: '2026-12-14', to: '2026-12-20', net: 73_700 });
    for (const text of ['Kadıköy hariç ciro', 'kahve cirosu', 'geçen yıl ciro', 'nakit ciro', 'bu ay ne kadar ciro lazım', 'bu hafta ciro ne kadar olur']) {
      for (const tool of ['revenue_today', 'revenue_week', 'revenue_period']) {
        const r = await run(tool, { text });
        expect([text, tool, r.denied, r.table]).toEqual([text, tool, true, undefined]);
        expect(r.text).not.toMatch(/\d,\d\d/);
      }
    }
    // Dış asistan: dönem ayrı gelir, okunamayan dönem varsayılana düşmez.
    expect((await run('revenue_period', { period: 'geçen ay' })).data).toMatchObject({ from: '2026-11-01', net: NOV });
    expect((await run('revenue_period', { period: 'geçen yaz' })).denied).toBe(true);
    expect((await run('revenue_period')).data).toMatchObject({ from: '2026-12-23', to: '2026-12-23', net: 11_000 });
  });

  it('dünün iadesi cirodan düşülür, ortalama sepeti değiştirmez', async () => {
    const id = await sale(A.branchId, '2026-12-22', '15:00', 2_000, { type: 'RETURN' });
    try {
      // Fişler 200 + 30; iade 20. Sepet (200 + 30) / 2 = 115, net 210.
      expect((await run('revenue_yesterday')).data).toMatchObject({ net: 21_000, receipts: 2, avgBasket: 11_500, results: [{ returns: 2_000 }] });
    } finally {
      await db.query('DELETE FROM sales WHERE id = $1', [id]);
    }
  });

  it('dar yetkili kişi yalnız kendi şubesini görür', async () => {
    const role = (await api().post('/roles').send({ name: 'Ciro okur', permissions: [{ permission: 'SALES_VIEW', scope: 'BRANCH' }, { permission: 'AI_USE', scope: 'BRANCH' }] }).expect(201)).body;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('ciro'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const token = (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Dar Yetki', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken;
    for (const q of ['Dün ciro', 'bu hafta ciro', 'geçen hafta ciro', 'bugün ciro']) {
      const a = await ask(q, {}, token);
      expect(a.table.rows).toHaveLength(1);
      expect(JSON.stringify(a)).not.toContain('Kadıköy');
    }
    expect((await ask('geçen hafta ciro', {}, token)).content).toContain(tl(23_700));
  });

  it('takip sorusu ilk yanıtın tarihini, şubesini ve saatini korur; sonradan gelen satış karışmaz', async () => {
    for (const [q, tool] of [['Kadıköy bu ay ciro', 'revenue_period'], ['Kadıköy bugün ciro', 'revenue_today'], ['bu hafta ciro', 'revenue_week'], ['dün ciro', 'revenue_yesterday'], ['geçen hafta ciro', 'revenue_period']]) {
      clock = NOW;
      const first = await ask(q);
      const late = await sale(kadikoy, '2026-12-23', '22:00', 77_700);
      clock = new Date('2027-01-02T12:00:00+03:00');
      const r = await post({ text: 'Bunu yorumla', conversationId: first.conversationId });
      expect(r.credits).toBeGreaterThan(0);
      const context = provider.calls.at(-1)!.context as { tool: string; text: string; table: unknown };
      expect([q, context.tool]).toEqual([q, tool]);
      expect(context.table).toEqual(first.table);
      expect(context.text).toBe(first.content);
      await db.query('DELETE FROM sales WHERE id = $1', [late]);
    }
  });

  it('kapsamı saklanmamış ya da şubesi arşivlenmiş ciro yanıtı yorumlanmaz; kredi ve sağlayıcı kullanılmaz', async () => {
    for (const [q, tool] of [['bugün ciro', 'revenue_today'], ['dün ciro', 'revenue_yesterday'], ['bu hafta ciro', 'revenue_week'], ['bu ay ciro', 'revenue_period']]) {
      for (const change of ['kapsam', 'arşiv']) {
        clock = NOW;
        const old = await ask(q);
        if (change === 'kapsam') await db.query("UPDATE ai_messages SET data = data - 'answered' WHERE id = $1", [old.id]);
        else await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [kadikoy]);
        try {
          clock = new Date('2026-12-24T12:00:00+03:00');
          const calls = provider.calls.length;
          const r = await post({ text: 'Bunu yorumla', conversationId: old.conversationId });
          expect([q, change, r.credits, provider.calls.length - calls]).toEqual([q, change, 0, 0]);
          expect(r.messages[1]).toMatchObject({ intent: tool, grounding: 'none', table: null, credits: 0 });
          expect(r.messages[1].content).toMatch(/yeniden sorun/);
        } finally {
          await db.query('UPDATE branches SET archived_at = NULL WHERE id = $1', [kadikoy]);
        }
      }
    }
  });

  it('art arda ciro yorumları ilk yanıtın dönemini, şubesini ve anını kullanır', async () => {
    clock = NOW;
    const first = await ask('Kadıköy bu ay ciro');
    const late = await sale(kadikoy, '2026-12-23', '22:00', 77_700);
    try {
      for (const [i, text] of ['Bunu yorumla', 'Neden böyle?', 'Ne yapmalıyım?'].entries()) {
        clock = new Date(Date.parse('2027-01-02T12:00:00+03:00') + i * 60_000);
        expect((await post({ text, conversationId: first.conversationId })).credits).toBeGreaterThan(0);
        expect(provider.calls.at(-1)!.context).toMatchObject({ tool: 'revenue_period', text: first.content, table: first.table });
      }
    } finally {
      await db.query('DELETE FROM sales WHERE id = $1', [late]);
    }
  });

  it('gece yarısından sonra kesim saatine kadar "bugün" önceki iş günüdür', async () => {
    clock = new Date('2026-12-23T02:00:00+03:00');
    const a = await ask('bugün ciro');
    expect(a.content).toContain('22 Aralık 2026');
    expect(a.content).toContain(`Net ciro ${tl(23_000)}`);
    // Takvim 23'üne döndü ama iş günü 22: yılsız "23 Aralık" geçen yıla gitmez; yıl yazılırsa o yıldır.
    expect((await ask('23 Aralık ciro')).content).toContain('Bu dönem henüz başlamadı');
    expect((await ask('23 Aralık 2025 ciro')).content).toContain('23 Aralık 2025');
    expect((await ask('22 Aralık ciro')).content).toContain('22 Aralık 2026');
    // Bir şubenin günü erken döner: her şube kendi iş gününde, tarihi tabloda.
    await db.query('UPDATE branches SET day_cutoff_hour = 0 WHERE id = $1', [kadikoy]);
    // Geçen hafta 02.00'ye kadar: Merkez'in 15'i 80 + 20, Kadıköy'ün 16'sı 7. Sonraki satışlar karşılaştırmaya girmez.
    const ids = [
      await sale(A.branchId, '2026-12-16', '01:00', 2_000, { businessDate: '2026-12-15' }),
      await sale(A.branchId, '2026-12-16', '03:00', 1_500, { businessDate: '2026-12-15' }),
      await sale(kadikoy, '2026-12-16', '01:00', 700),
      await sale(kadikoy, '2026-12-16', '03:00', 900),
    ];
    try {
      const b = await ask('bugün ciro');
      expect(b.table.rows.map((r: string[]) => [r[0].split(' · ')[1], r[1], r[2], r[4]])).toEqual(expect.arrayContaining([['Merkez', '2026-12-22', tl(23_000), tl(10_000)], ['Kadıköy', '2026-12-23', tl(4_000), tl(700)]]));
      expect(b.content).toContain('kendi iş gününe');
    } finally {
      await db.query('DELETE FROM sales WHERE id = ANY($1::uuid[])', [ids]);
      await db.query('UPDATE branches SET day_cutoff_hour = 4 WHERE id = $1', [kadikoy]);
    }
  });

  it('farklı para birimleri toplanmaz: her birinin ara toplamı, tabloda şube ve birim başına satır', async () => {
    const euro = randomUUID();
    await db.query("INSERT INTO businesses(id,account_id,name,currency,updated_at) VALUES ($1,$2,'Euro Bar','EUR',now())", [euro, A.accountId]);
    const liman = (await api().post('/branches').send({ businessId: euro, name: 'Liman' }).expect(201)).body.id;
    // Satışı olmayan euro işletmesi ayrı bir toplam doğurmaz.
    expect((await ask('geçen hafta ciro')).content).not.toContain('EUR');
    const ids = [
      await sale(liman, '2026-12-15', '12:00', 12_300, { currency: 'EUR', business: euro }),
      await sale(liman, '2026-12-22', '12:00', 4_500, { currency: 'EUR', business: euro }),
      await sale(liman, '2026-12-23', '12:00', 1_500, { currency: 'EUR', business: euro }),
      // Aynı şubede ikinci para birimi.
      await sale(kadikoy, '2026-12-15', '12:00', 2_200, { currency: 'USD' }),
    ];
    const a = await ask('geçen hafta ciro');
    for (const part of ['Net ciro 123,00 EUR', 'Net ciro 737,00 TL', 'Net ciro 22,00 USD', 'Farklı para birimleri toplanmadı']) expect(a.content).toContain(part);
    expect(a.table.rows.filter((r: string[]) => r[0].endsWith('Kadıköy')).map((r: string[]) => r[1]).sort()).toEqual(['22,00 USD', '500,00 TL']);
    const data = (await run('revenue_period', { text: 'geçen hafta ciro' })).data as any;
    expect(data.results.map((r: any) => [r.currency, r.net])).toEqual([['EUR', 12_300], ['TRY', 73_700], ['USD', 2_200]]);
    expect(data).not.toHaveProperty('net');
    expect(data).not.toHaveProperty('currency');
    for (const [tool, eur] of [['revenue_today', '15,00 EUR'], ['revenue_yesterday', '45,00 EUR'], ['revenue_week', '60,00 EUR']]) expect((await run(tool)).text).toContain(eur);
    // Tek birimli kapsamda düz alan doğru birimi taşır.
    const only = await run('revenue_yesterday', { text: 'Liman dün ciro' });
    expect(only.data).toMatchObject({ net: 4_500, currency: 'EUR' });
    expect(only.text).not.toContain(' TL');
    await db.query('DELETE FROM sales WHERE id = ANY($1::uuid[])', [ids]);
  });

  it('arşivdeki şubenin dönemdeki satışı panelde olduğu gibi sayılır', async () => {
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [kadikoy]);
    try {
      const a = await ask('geçen hafta ciro');
      expect(a.content).toContain(`Net ciro ${tl((await panel('2026-12-14', '2026-12-20')).totals.net)}`);
      expect(JSON.stringify((await ask('dün ciro')).table.rows)).not.toContain('Kadıköy');
    } finally {
      await db.query('UPDATE branches SET archived_at = NULL WHERE id = $1', [kadikoy]);
    }
  });
});
