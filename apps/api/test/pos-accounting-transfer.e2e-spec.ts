import { PosAccountingService } from '../src/pos/accounting/accounting.service';
import { NO_LIVE_DRIVER } from '../src/pos/accounting/drivers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180000);
describe('Muhasebe programına aktarım · ayar, eşleme, tekil ve saatlik aktarım', () => {
  let k: Pos5;
  let url: string;
  const KEY = 'gizli-muhasebe-anahtari-9731';
  const api = () => k.kit.api(k.A);
  const sale = async (methodId: string) => {
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: methodId });
    return t.id as string;
  };
  const rows = async (ticketId: string) => (await k.db.query('SELECT * FROM pos_accounting_transfers WHERE ticket_id=$1 ORDER BY seq', [ticketId])).rows;
  const settings = (body: object, status = 200) => api().put(url + '/settings').send({ provider: 'FAKE', autoHourly: false, ...body }).expect(status);
  let methods: { key: string; name: string; kind: string }[];
  const fullMap = (except: string[] = []) => methods.filter((m) => !except.includes(m.key)).map((m) =>
    m.key === k.methods.cash.id ? { methodKey: m.key, type: 'CASH', targetKind: 'KASA', targetCode: '100.01', targetName: 'Merkez kasa' }
      : m.key === k.methods.card.id ? { methodKey: m.key, type: 'CARD', targetKind: 'BANKA', targetCode: '102.01', targetName: 'POS bankası' }
        : { methodKey: m.key, type: 'SKIP' });

  beforeAll(async () => {
    k = await pos5Setup('Muhasebe aktarımı');
    url = '/pos/accounting/' + k.A.branchId;
  });
  afterAll(async () => k?.close());

  it('başlangıçta sağlayıcı yok; anahtar mühürlenir, geri gösterilmez, kayda yazılmaz', async () => {
    const first = (await api().get(url).expect(200)).body;
    expect(first.settings).toMatchObject({ provider: 'NONE', apiKeySaved: false, autoHourly: false });
    expect(first.liveDrivers).toEqual([]);
    methods = first.methods;
    expect(methods.map((m) => m.key)).toEqual(expect.arrayContaining([k.methods.cash.id, 'delivery-CASH']));
    expect(first.missing).toHaveLength(methods.length);

    // Eşleme ve bağlantı testi olmadan otomatik aktarım açılamaz.
    const blocked = (await settings({ apiKey: KEY, autoHourly: true }, 409)).body.message as string;
    expect(blocked).toContain('Eşlenmemiş ödeme yöntemi');
    expect(blocked).toContain('Bağlantı testi');

    const saved = (await settings({ apiKey: KEY })).body;
    expect(saved).toMatchObject({ provider: 'FAKE', apiKeySaved: true, autoHourly: false });
    const view = JSON.stringify((await api().get(url).expect(200)).body);
    expect(view).not.toContain(KEY);
    const raw = (await k.db.query('SELECT api_key_sealed FROM pos_accounting_settings WHERE branch_id=$1', [k.A.branchId])).rows[0].api_key_sealed;
    expect(raw).toMatch(/^p1\./);
    expect(raw).not.toContain(KEY);
    const logs = (await k.db.query("SELECT action, meta FROM audit_logs WHERE account_id=$1 AND action LIKE 'pos.accounting%' ORDER BY created_at", [k.A.accountId])).rows;
    expect(logs.map((l) => l.action)).toEqual(['pos.accounting_settings_changed', 'pos.accounting_key_changed']);
    expect(JSON.stringify(logs)).not.toContain(KEY);
  });

  it('eşleme hedef ister; eksik eşleme uyarısı ve bağlantı testi', async () => {
    await api().put(url + '/mappings').send({ mappings: [{ methodKey: k.methods.cash.id, type: 'CASH' }] }).expect(400);
    await api().put(url + '/mappings').send({ mappings: [{ methodKey: '00000000-0000-4000-8000-000000000000', type: 'SKIP' }] }).expect(404);
    const partial = (await api().put(url + '/mappings').send({ mappings: fullMap([k.methods.card.id]) }).expect(200)).body;
    expect(partial.missing).toEqual([k.methods.card.id]);
    expect((await api().post(url + '/test').expect(201)).body).toMatchObject({ ok: true, live: false });
    expect((await settings({ autoHourly: true }, 409)).body.message).toContain('Eşlenmemiş ödeme yöntemi var');
    await api().put(url + '/mappings').send({ mappings: fullMap() }).expect(200);
    expect((await api().get(url).expect(200)).body).toMatchObject({ missing: [], autoBlockers: [] });
  });

  it('önizleme kalemleri gösterir, gönderim her adisyonu bir kez aktarır', async () => {
    const a = await sale(k.methods.cash.id);
    const b = await sale(k.methods.card.id);
    const preview = (await api().get(url + '/preview').expect(200)).body;
    const pa = preview.items.find((i: { ticketId: string }) => i.ticketId === a);
    expect(pa).toMatchObject({ kind: 'SALE', amount: 2000, error: null, items: [expect.objectContaining({ type: 'CASH', targetCode: '100.01', amount: 2000 })] });
    expect(await rows(a)).toEqual([]);

    const run = (await api().post(url + '/run').expect(201)).body;
    expect(run).toMatchObject({ trigger: 'MANUAL', total: 2, sent: 2, failed: 0 });
    expect((await api().post(url + '/run').expect(201)).body).toMatchObject({ total: 0, sent: 0, message: 'Aktarılacak yeni adisyon yok.' });
    for (const id of [a, b]) expect(await rows(id)).toEqual([expect.objectContaining({ status: 'OK', attempts: 1, seq: 0, kind: 'SALE', provider: 'FAKE' })]);
    expect((await rows(b))[0].items.items[0]).toMatchObject({ type: 'CARD', targetKind: 'BANKA', targetCode: '102.01' });
    expect((await k.db.query("SELECT count(*)::int AS n FROM audit_logs WHERE account_id=$1 AND action='pos.accounting_run_manual'", [k.A.accountId])).rows[0].n).toBe(2);
  });

  it('eksik eşlemede başarısız kalır, düzeltilince saatlik iş yeniden dener', async () => {
    await api().put(url + '/mappings').send({ mappings: fullMap([k.methods.card.id]) }).expect(200);
    const c = await sale(k.methods.card.id);
    const failed = (await api().post(url + '/run').expect(201)).body;
    expect(failed).toMatchObject({ total: 1, sent: 0, failed: 1 });
    expect(failed.message).toContain('Eşlemesi eksik ödeme yöntemi');
    expect((await rows(c))[0]).toMatchObject({ status: 'FAILED', attempts: 1 });
    await api().put(url + '/mappings').send({ mappings: fullMap() }).expect(200);
    const service = k.app.get(PosAccountingService);
    const scope = { accountId: k.A.accountId, businessId: k.A.businessId, branchId: k.A.branchId, timezone: 'Europe/Istanbul' };
    expect(await service.run(scope, 'AUTO')).toMatchObject({ trigger: 'AUTO', total: 1, sent: 1 });
    expect(await rows(c)).toEqual([expect.objectContaining({ status: 'OK', attempts: 2 })]);
  });

  it('otomatik aktarım açılınca zamanlayıcı kapalı adisyonları aktarır; gerçek sağlayıcı dürüstçe reddedilir', async () => {
    expect((await settings({ autoHourly: true })).body.autoHourly).toBe(true);
    const d = await sale(k.methods.cash.id);
    await k.app.get(PosAccountingService).tick();
    expect(await rows(d)).toEqual([expect.objectContaining({ status: 'OK' })]);
    const view = (await api().get(url).expect(200)).body;
    expect(view.runs[0]).toMatchObject({ trigger: 'AUTO', sent: 1 });
    expect(view.counts.OK).toBeGreaterThanOrEqual(4);

    // Sağlayıcı değişirken otomatik aktarım açık kalamaz; WEGS için canlı sürücü yok.
    await settings({ provider: 'WEGS', autoHourly: true }, 409);
    await settings({ provider: 'WEGS' });
    const test = (await api().post(url + '/test').expect(201)).body;
    expect(test).toEqual({ ok: false, message: NO_LIVE_DRIVER, live: false });
    expect((await settings({ provider: 'WEGS', autoHourly: true }, 409)).body.message).toContain('Bağlantı testi');
    const e = await sale(k.methods.cash.id);
    expect((await api().post(url + '/run').expect(201)).body).toMatchObject({ sent: 0, failed: 1 });
    expect((await rows(e))[0]).toMatchObject({ status: 'FAILED', provider: 'WEGS', error: NO_LIVE_DRIVER });
  });

  it('gitmeyenler gün ve nedenle listelenir; yalnız seçilen yeniden gider, giden ikinci kez gitmez', async () => {
    const f = await sale(k.methods.cash.id);
    await api().post(url + '/run').expect(201);
    // Dün kapanmış gibi: gün süzgeci adisyonun kapanışına bakar.
    await k.db.query("UPDATE pos_tickets SET closed_at = closed_at - interval '1 day' WHERE id=$1", [f]);
    const from = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    await settings({ provider: 'WEGS', transferFrom: from });
    const all = (await api().get(url + '/failed').expect(200)).body;
    expect(all.count).toBe(2);
    expect(all.days).toHaveLength(2);
    expect(all.rows.map((r: { ticketId: string }) => r.ticketId)).toContain(f);
    const old = (await api().get(url + '/failed?day=' + all.days[1].day).expect(200)).body;
    expect(old).toMatchObject({ count: 1, rows: [{ ticketId: f, seq: 0, kind: 'SALE', amount: 2000, error: NO_LIVE_DRIVER }] });
    await api().get(url + '/failed?day=dun').expect(400);

    // Sonradan iptal edilen adisyon artık aktarılmaz: listede de kalmaz, yeniden gönderilemez.
    await k.db.query("UPDATE pos_tickets SET status='CANCELLED' WHERE id=$1", [f]);
    expect((await api().get(url + '/failed').expect(200)).body.count).toBe(1);
    expect((await api().get(url).expect(200)).body.counts.FAILED).toBe(1);
    await api().post(url + '/resend').send({ items: [{ ticketId: f, seq: 0 }] }).expect(409);
    await k.db.query("UPDATE pos_tickets SET status='PAID' WHERE id=$1", [f]);
    // Gece kapanan şubede 02.00'deki adisyon önceki iş günündedir.
    const night = old.rows[0].day as string;
    const closed = (await k.db.query('SELECT closed_at::text AS at FROM pos_tickets WHERE id=$1', [f])).rows[0].at;
    await k.db.query("UPDATE pos_tickets SET closed_at = ($2 || ' 23:00')::timestamp WHERE id=$1", [f, night]);
    const dayOf = async () => (await api().get(url + '/failed').expect(200)).body.rows.find((r: { ticketId: string }) => r.ticketId === f).day;
    const calendar = await dayOf();
    await k.db.query('UPDATE branches SET day_cutoff_hour = 5 WHERE id=$1', [k.A.branchId]);
    expect([calendar, await dayOf()]).toEqual([new Date(Date.parse(night) + 86_400_000).toISOString().slice(0, 10), night]);
    await k.db.query('UPDATE branches SET day_cutoff_hour = NULL WHERE id=$1', [k.A.branchId]);
    await k.db.query('UPDATE pos_tickets SET closed_at = $2::timestamp WHERE id=$1', [f, closed]);
    // Aktarımın başladığı günden eskisi de öyle.
    await settings({ provider: 'WEGS', transferFrom: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10) });
    expect((await api().get(url + '/failed').expect(200)).body).toMatchObject({ count: 0, rows: [], days: [] });
    await settings({ provider: 'WEGS', transferFrom: from });

    await settings({ provider: 'FAKE' });
    const other = all.rows.find((r: { ticketId: string }) => r.ticketId !== f);
    const sent = (await api().post(url + '/resend').send({ items: [{ ticketId: f, seq: 0 }] }).expect(201)).body;
    expect(sent).toMatchObject({ trigger: 'MANUAL', total: 1, sent: 1, failed: 0 });
    expect((await rows(f))[0]).toMatchObject({ status: 'OK', attempts: (old.rows[0].attempts as number) + 1 });
    expect((await rows(other.ticketId))[0].status).toBe('FAILED');
    await api().post(url + '/resend').send({ items: [{ ticketId: f, seq: 0 }] }).expect(409);
    await api().post(url + '/resend').send({ items: [] }).expect(400);
    expect((await rows(f))).toHaveLength(1);
  });

  it('muhasebeci yalnız kendi şubesinde görür ve gönderir; bağlantı ile eşlemeye dokunamaz', async () => {
    const { kit, A } = k;
    await api().put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await api().post('/roles').send({ name: 'Muhasebeci', permissions: [{ permission: 'FINANCE_MANAGE', scope: 'BRANCH' }] }).expect(201);
    const other = (await api().post('/branches').send({ businessId: A.businessId, name: 'Öteki şube' }).expect(201)).body.id;
    const p = await kit.invite('Muhasebeci', [{ branchId: A.branchId }], 'Meral Muhasebe');
    const q = await kit.invite('Muhasebeci', [{ branchId: other }], 'Öteki Muhasebe');
    const me = kit.api({ ...A, token: p.token });
    expect((await me.get(url).expect(200)).body.canManage).toBe(false);
    expect((await api().get(url).expect(200)).body.canManage).toBe(true);
    const row = (await me.get(url + '/failed').expect(200)).body.rows[0];
    expect((await me.post(url + '/resend').send({ items: [{ ticketId: row.ticketId, seq: row.seq }] }).expect(201)).body).toMatchObject({ sent: 1, failed: 0 });
    await me.put(url + '/settings').send({ provider: 'FAKE', autoHourly: false }).expect(403);
    await me.put(url + '/mappings').send({ mappings: [] }).expect(403);
    await me.post(url + '/test').expect(403);
    const far = kit.api({ ...A, token: q.token });
    await far.get(url).expect(403);
    await far.post(url + '/run').expect(403);
    await kit.api({ ...A, token: k.cashier.token }).get(url + '/failed').expect(403);
  });
});
