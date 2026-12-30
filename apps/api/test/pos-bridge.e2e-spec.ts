/**
 * POS-6 cihaz köprüsü (docs/pos-6.md §4) uçtan uca, sahte köprüyle (gerçek
 * SSE bağlantısı + onay uçları): el sıkışma, köprü yokken iş PENDING
 * (NO_BRIDGE, "mutfağa gitmedi"), köprü bağlanınca işler sırayla itilir ve
 * hiçbiri iki kez basılmaz; yeniden bağlanmada basılmış iş yeniden
 * gönderilmez; 5 sn alındı zaman aşımı → belirsiz teslim; çekme kipi;
 * komutlar (bilinmeyen tür UNSUPPORTED ≤ 1 sn, yetenek yoksa hemen uyarı,
 * yanıtsızlık TIMEOUT); tartı; köprü olayları.
 */
import { randomUUID } from 'node:crypto';

import { as, signup } from './helpers';

import { setBellPressHandler } from '../src/pos/printing/bridge.service';
import { BridgeStream, createPrinter, openBridgeStream, printApp, printSetup, sleep, until } from './pos6-print-kit';

jest.setTimeout(120_000);

describe('POS-6 cihaz köprüsü', () => {
  let env: Awaited<ReturnType<typeof printApp>>;
  let S: Awaited<ReturnType<typeof printSetup>>;
  let kitchen: { id: string };
  let bar: { id: string };
  const streams: BridgeStream[] = [];
  const caps = (extra: Record<string, unknown> = {}) => ({
    print: [{ name: 'MUTFAK', connection: 'NETWORK' }],
    drawer: false,
    bell: false,
    scale: false,
    customerDisplay: false,
    ecr: [],
    ...extra,
  });

  const job = (id: string) =>
    S.admin()
      .get(`/pos/print-jobs/${id}`)
      .expect(200)
      .then((r) => r.body);
  const testJob = async (printerId: string) => {
    const r = (await S.T().post('/pos/print/requests').send({ clientRequestId: randomUUID(), kind: 'TEST', printerId }).expect(200)).body;
    return r.jobs[0].id as string;
  };
  const ack = (id: string, attempt: number, status: string, extra: Record<string, unknown> = {}) =>
    S.B()
      .post(`/pos/bridge/jobs/${id}/ack`)
      .send({ attempt, status, ...extra })
      .expect(200)
      .then((r) => r.body);
  const open = async () => {
    const s = await openBridgeStream(env.port, S.bridgeT.deviceToken);
    streams.push(s);
    expect(s.status).toBe(200);
    await s.waitFor((e) => e.event === 'hello');
    return s;
  };

  beforeAll(async () => {
    env = await printApp();
    S = await printSetup(env.app, 'Köprü Kafe');
    kitchen = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'Mutfak',
      connection: 'NETWORK',
      host: '192.168.1.60',
    });
    bar = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'Bar',
      connection: 'USB',
      usbName: 'EPSON-TM20',
    });
  });
  afterEach(() => {
    for (const s of streams.splice(0)) s.close();
  });
  afterAll(async () => {
    setBellPressHandler(null);
    await env.app?.close();
  });

  it('köprü uçları yalnız cihaz anahtarıyla; el sıkışmadan akış açılmaz', async () => {
    const { default: request } = await import('supertest');
    await request(env.app.getHttpServer()).post('/pos/bridge/hello').send({ capabilities: {} }).expect(401);
    await request(env.app.getHttpServer()).get('/pos/bridge/jobs').set('Authorization', 'Bearer ipt_yok').expect(401);
    const s = await openBridgeStream(env.port, S.bridgeT.deviceToken);
    streams.push(s);
    expect(s.status).toBe(400);
  });

  it('köprü yokken iş PENDING (NO_BRIDGE): terminalde "köprü yok" ve "mutfağa gitmedi"', async () => {
    const id = await testJob(kitchen.id);
    const j = await until(
      () => job(id),
      (x) => x.errorCode === 'NO_BRIDGE',
    );
    expect(j).toMatchObject({ status: 'PENDING', attempts: 0 });
    await env.queue.tick(new Date(Date.now() + 60_000));
    expect(await job(id)).toMatchObject({
      status: 'PENDING',
      attempts: 0,
      errorCode: 'NO_BRIDGE',
    });
    const st = (await S.T().get('/pos/print/status').expect(200)).body;
    expect(st.indicator.bridge).toEqual({ state: 'none', label: 'Köprü yok' });
    expect(st.noBridge).toBeGreaterThanOrEqual(1);
    expect(st.warnings.join(' ')).toMatch(/mutfağa gitmedi/);
    expect(st.printers.find((p: any) => p.id === kitchen.id)).toMatchObject({
      health: 'error',
      bridgeOnline: false,
      noBridge: 1,
    });
    await S.admin().post(`/pos/print-jobs/${id}/cancel`).send({ expectedRevision: (await job(id)).revision }).expect(200);
  });

  it('el sıkışma: yetenekler kaydedilir; atanmış yazıcılar ve zaman aşımları döner', async () => {
    const res = (
      await S.B()
        .post('/pos/bridge/hello')
        .send({
          version: '1.2.0',
          platform: 'windows',
          capabilities: caps({ drawer: true, unknownField: 1 }),
        })
        .expect(200)
    ).body;
    expect(res).toMatchObject({
      bridgeId: expect.any(String),
      receiveTimeoutMs: 5000,
      printTimeoutMs: 60000,
      commandTimeoutMs: 5000,
    });
    const byName = Object.fromEntries(res.printers.map((p: any) => [p.name, p]));
    expect(byName.Mutfak).toMatchObject({
      matched: true,
      host: '192.168.1.60',
      port: 9100,
      connection: 'NETWORK',
    });
    expect(byName.Bar).toMatchObject({ matched: false, usbName: 'EPSON-TM20' });
    const bridges = (await S.admin().get(`/pos/bridges?branchId=${S.A.branchId}`).expect(200)).body;
    expect(bridges).toHaveLength(1);
    expect(bridges[0]).toMatchObject({
      terminalId: S.bridgeT.id,
      terminalName: 'Köprü',
      version: '1.2.0',
      platform: 'windows',
      online: true,
      streaming: false,
    });
    expect(bridges[0].capabilities).toMatchObject({
      drawer: true,
      print: [{ name: 'MUTFAK' }],
    });
    expect(bridges[0].capabilities.unknownField).toBeUndefined();
  });

  it('köprü çevrimdışıyken gelen işler, köprü bağlanınca sırayla basılır; hiçbiri iki kez basılmaz', async () => {
    env.registry.clear();
    const ids = [];
    for (let i = 0; i < 3; i += 1) ids.push(await testJob(kitchen.id));
    const barJob = await testJob(bar.id);
    for (const id of ids)
      await until(
        () => job(id),
        (x) => x.errorCode === 'NO_BRIDGE',
      );

    await S.B().post('/pos/bridge/hello').send({ version: '1.2.0', capabilities: caps() }).expect(200);
    const s = await open();
    const deliveries = [];
    for (const id of ids) deliveries.push(await s.waitFor((e) => e.event === 'job' && e.data.id === id));
    // Sıra: oluşturulma sırası.
    expect(s.events.filter((e) => e.event === 'job').map((e) => e.data.id)).toEqual(ids);
    expect(deliveries[0].data).toMatchObject({
      attempt: 1,
      kind: 'TEST',
      copies: 1,
      printer: {
        id: kitchen.id,
        connection: 'NETWORK',
        host: '192.168.1.60',
        port: 9100,
        columns: 48,
      },
    });
    expect(deliveries[0].data.content).toContain('DENEME ÇIKTISI');
    expect(deliveries[0].data.document.lines.length).toBeGreaterThan(3);
    // Bar yazıcısı bu köprüde yok: iş köprüye gitmez.
    expect(s.events.some((e) => e.event === 'job' && e.data.id === barJob)).toBe(false);
    expect((await job(barJob)).errorCode).toBe('NO_BRIDGE');

    for (const id of ids) {
      expect((await ack(id, 1, 'RECEIVED')).applied).toBe(true);
      expect(await ack(id, 1, 'PRINTED')).toMatchObject({
        applied: true,
        status: 'PRINTED',
      });
    }
    // Yinelenen onay etkisiz.
    expect(await ack(ids[0], 1, 'PRINTED')).toMatchObject({
      applied: false,
      ignored: 'TERMINAL',
      status: 'PRINTED',
    });
    expect(await ack(ids[0], 1, 'FAILED', { errorCode: 'PAPER_OUT' })).toMatchObject({ applied: false, status: 'PRINTED' });
    for (const id of ids) expect(await job(id)).toMatchObject({ status: 'PRINTED', attempts: 1 });
    const list = (await S.admin().get(`/pos/printers?branchId=${S.A.branchId}`).expect(200)).body as any[];
    expect(list.find((p) => p.id === kitchen.id)).toMatchObject({
      health: 'ok',
      bridge: { online: true, streaming: true, terminalName: 'Köprü' },
    });
    expect(list.find((p) => p.id === bar.id)).toMatchObject({
      bridge: { online: false },
    });

    // Yeniden bağlanma: basılmış iş yeniden gönderilmez.
    s.close();
    const s2 = await open();
    await sleep(300);
    expect(s2.events.filter((e) => e.event === 'job')).toHaveLength(0);
    // Bağlıyken açılan iş canlı akışla hemen gelir.
    const live = await testJob(kitchen.id);
    const ev = await s2.waitFor((e) => e.event === 'job' && e.data.id === live);
    await ack(live, ev.data.attempt, 'PRINTED');
    expect((await S.T().get('/pos/print/status').expect(200)).body.indicator.bridge).toEqual({ state: 'warn', label: 'Bazı yazıcılar köprüde yok' });
    await S.admin().post(`/pos/print-jobs/${barJob}/cancel`).send({ expectedRevision: (await job(barJob)).revision }).expect(200);
  });

  it('basılmamış gönderilmiş iş yeniden bağlanınca aynı denemeyle yeniden itilir (köprü kimlikle idempotent)', async () => {
    const s = await open();
    const id = await testJob(kitchen.id);
    await s.waitFor((e) => e.event === 'job' && e.data.id === id);
    await ack(id, 1, 'RECEIVED');
    s.close();
    const s2 = await open();
    const again = await s2.waitFor((e) => e.event === 'job' && e.data.id === id);
    expect(again.data.attempt).toBe(1);
    // Köprü daha önce bastıysa basmadan PRINTED der.
    await ack(id, 1, 'PRINTED');
    expect(await job(id)).toMatchObject({ status: 'PRINTED', attempts: 1 });
  });

  it.each([false, true])('onay kesildiğinde yedeğe ve yeniden bağlanan köprüye ikinci baskı gitmez (alındı %s)', async received => {
    const s = await open();
    const id = await testJob(kitchen.id);
    const first = await s.waitFor(e => e.event === 'job' && e.data.id === id);
    if (received) await ack(id, 1, 'RECEIVED');
    const start = Date.parse((await job(id)).dispatchedAt);
    await env.queue.tick(new Date(start + (received ? 120000 : 6000)));
    await env.queue.tick(new Date(start + 600000));
    expect(await job(id)).toMatchObject({ status: 'FAILED', errorCode: 'DELIVERY_UNKNOWN', retrying: false, attempts: 1 });
    s.close();
    const reconnect = await open();
    expect(first.data.attempt).toBe(1);
    expect((await S.B().get('/pos/bridge/jobs').expect(200)).body.jobs.map((j: any) => j.id)).not.toContain(id);
    const expectedRevision = (await job(id)).revision;
    for (const action of ['retry', 'reroute']) {
      const dto = { expectedRevision, ...(action === 'reroute' ? { printerId: bar.id } : {}) };
      const terminal = await S.T().post(`/pos/print/jobs/${id}/${action}`).send(dto).expect(400);
      const panel = await S.admin().post(`/pos/print-jobs/${id}/${action}`).send(dto).expect(400);
      expect(terminal.body.code).toBe('POS_PRINT_UNCERTAIN');
      expect(panel.body.code).toBe('POS_PRINT_UNCERTAIN');
    }
    expect(await job(id)).toMatchObject({ revision: expectedRevision, attempts: 1, errorCode: 'DELIVERY_UNKNOWN' });
    expect(reconnect.events.some(e => e.event === 'job' && e.data.id === id)).toBe(false);
    expect(await ack(id, 1, 'PRINTED')).toMatchObject({ applied: true, status: 'PRINTED' });
  });

  it('köprü FAILED + kod dönünce iş FAILED, yazıcı son hatası ve terminal rozeti görünür', async () => {
    const s = await open();
    const id = await testJob(kitchen.id);
    await s.waitFor((e) => e.event === 'job' && e.data.id === id);
    await ack(id, 1, 'FAILED', {
      errorCode: 'COVER_OPEN',
      error: 'Kapak açık',
    });
    expect(await job(id)).toMatchObject({
      status: 'FAILED',
      errorCode: 'COVER_OPEN',
      error: 'Kapak açık',
      retrying: true,
    });
    const st = (await S.T().get('/pos/print/status').expect(200)).body;
    expect(st.printers.find((p: any) => p.id === kitchen.id)).toMatchObject({
      lastErrorCode: 'COVER_OPEN',
      retrying: 1,
    });
    await S.admin().post(`/pos/print-jobs/${id}/cancel`).send({ expectedRevision: (await job(id)).revision }).expect(200);
  });

  it('çekme kipi: canlı akışsız köprü işini GET /pos/bridge/jobs ile alır', async () => {
    const id = await testJob(kitchen.id);
    await sleep(100);
    // Akış yok ama köprü yakın zamanda görüldü: iş köprüyü bekler, NO_BRIDGE değil.
    expect(await job(id)).toMatchObject({ status: 'PENDING', errorCode: null });
    const pulled = (await S.B().get('/pos/bridge/jobs').expect(200)).body.jobs;
    expect(pulled.map((j: any) => j.id)).toEqual([id]);
    expect(pulled[0]).toMatchObject({
      attempt: 1,
      printer: { id: kitchen.id },
    });
    expect((await job(id)).status).toBe('DISPATCHED');
    // İkinci çekme aynı işi (onaylanmamış) yeniden verir.
    expect((await S.B().get('/pos/bridge/jobs').expect(200)).body.jobs.map((j: any) => j.id)).toEqual([id]);
    await ack(id, 1, 'PRINTED');
    expect((await S.B().get('/pos/bridge/jobs').expect(200)).body.jobs).toEqual([]);
  });

  it('komutlar: bilinmeyen tür ≤ 1 sn UNSUPPORTED; yetenek yoksa hemen; köprü yoksa NO_BRIDGE; yanıtsızlık TIMEOUT', async () => {
    await S.B()
      .post('/pos/bridge/hello')
      .send({ capabilities: caps({ bell: true, customerDisplay: true }) })
      .expect(200);
    const s = await open();
    // Köprü DISPLAY'i bildirdi ama uygulamadı: UNSUPPORTED yanıtı saklanır.
    const t0 = Date.now();
    // supertest isteği tembeldir: then ile hemen gönderilir.
    const pending = S.T()
      .post('/pos/device/commands')
      .send({ type: 'DISPLAY', payload: { text: 'Hoş geldiniz' } })
      .then((r) => r);
    const cmdEv = (async () => {
      const e = await s.waitFor((x) => x.event === 'command' && x.data.type === 'DISPLAY');
      await S.B().post(`/pos/bridge/commands/${e.data.id}/result`).send({ ok: false, errorCode: 'UNSUPPORTED' }).expect(200);
      return e;
    })();
    const [res, e] = await Promise.all([pending, cmdEv]);
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: e.data.id,
      type: 'DISPLAY',
      status: 'UNSUPPORTED',
      ok: false,
      errorCode: 'UNSUPPORTED',
    });
    expect(e.data.payload).toEqual({ text: 'Hoş geldiniz' });

    // Başarılı zil.
    const bell = S.T()
      .post('/pos/device/commands')
      .send({ type: 'BELL' })
      .then((r) => r);
    const be = await s.waitFor((x) => x.event === 'command' && x.data.type === 'BELL');
    await S.B().post(`/pos/bridge/commands/${be.data.id}/result`).send({ ok: true }).expect(200);
    expect((await bell).body).toMatchObject({ status: 'OK', ok: true });

    // Tartı yeteneği yok: hemen UNSUPPORTED (köprüye gitmez).
    const t1 = Date.now();
    const scale = (await S.T().post('/pos/scale/read').expect(200)).body;
    expect(Date.now() - t1).toBeLessThan(500);
    expect(scale).toMatchObject({
      ok: false,
      errorCode: 'UNSUPPORTED',
      canAdd: false,
      warning: 'Köprüde tartı yok.',
    });

    // Yanıtsızlık: TIMEOUT (testte süre kısaltılır).
    env.bridgeService.commandTimeoutMs = 300;
    const silent = (await S.T().post('/pos/device/commands').send({ type: 'BEEP' }).expect(200)).body;
    env.bridgeService.commandTimeoutMs = 5_000;
    expect(silent).toMatchObject({ status: 'TIMEOUT', errorCode: 'TIMEOUT' });
    // Geç yanıt durumu değiştirmez.
    await S.B().post(`/pos/bridge/commands/${silent.id}/result`).send({ ok: true }).expect(200);

    // Köprü yok: NO_BRIDGE.
    s.close();
    await sleep(200);
    const none = (await S.T().post('/pos/device/commands').send({ type: 'BELL' }).expect(200)).body;
    expect(none).toMatchObject({ status: 'NO_BRIDGE', errorCode: 'NO_BRIDGE' });
  });

  it('tartı: dengesiz okuma işaretlenir (Ekle kapalı), dengeli okuma eklenebilir', async () => {
    await S.B()
      .post('/pos/bridge/hello')
      .send({ capabilities: caps({ scale: true }) })
      .expect(200);
    const s = await open();
    const read = async (data: Record<string, unknown>) => {
      const p = S.T()
        .post('/pos/scale/read')
        .then((r) => r);
      const ev = await s.waitFor((x) => x.event === 'command' && x.data.type === 'SCALE_READ' && !x.data.answered);
      ev.data.answered = true;
      await S.B().post(`/pos/bridge/commands/${ev.data.id}/result`).send({ ok: true, data }).expect(200);
      return (await p).body;
    };
    expect(await read({ weightKg: 0.5124, stable: false })).toMatchObject({
      ok: true,
      weightKg: 0.512,
      stable: false,
      canAdd: false,
      warning: expect.stringMatching(/dengede değil/),
    });
    expect(await read({ weightKg: 1.25, stable: true })).toMatchObject({
      ok: true,
      weightKg: 1.25,
      stable: true,
      canAdd: true,
      warning: null,
    });
  });

  it('terazi panelden kurulur: bağlı köprüye hemen gider, okunur; kapalı köprü bağlanınca alır', async () => {
    const id = S.bridgeT.id;
    const setup = { port: 'COM3', baud: 4800, dataBits: 7, parity: 'EVEN', stopBits: 1 };
    const hello = async (extra: Record<string, unknown>) =>
      (await S.B().post('/pos/bridge/hello').send({ capabilities: caps(extra) }).expect(200)).body;
    const view = async () => (await S.admin().get('/pos/bridges?branchId=' + S.A.branchId).expect(200)).body.find((b: any) => b.terminalId === id);

    // Eski köprü: seçim kabul edilmez.
    expect((await hello({ scale: true })).scale).toBeNull();
    expect((await S.admin().put(`/pos/bridges/${id}/scale`).send(setup).expect(400)).body.message).toMatch(/desteklemiyor/);

    await hello({ scaleSetup: true, scalePorts: ['COM3', 'gizli', 7], device: { system: 'win32 10', processor: 'N100', memoryMb: 8192, seri: 'x' } });
    expect((await view()).capabilities).toMatchObject({ scaleSetup: true, scalePorts: ['COM3'], device: { system: 'win32 10', processor: 'N100', memoryMb: 8192 } });
    expect((await view()).capabilities.device.seri).toBeUndefined();
    await S.admin().put(`/pos/bridges/${id}/scale`).send({ port: '/etc/../passwd' }).expect(400);
    expect((await S.admin().put(`/pos/bridges/${id}/scale`).send({ port: 'COM9' }).expect(400)).body.message).toMatch(/bulunamadı/);

    // Köprü çevrimdışı: saklanır, uygulanmadığı söylenir; bağlanınca hello ile gelir.
    expect((await S.admin().put(`/pos/bridges/${id}/scale`).send(setup).expect(200)).body).toEqual({ scale: setup, applied: false, errorCode: 'NO_BRIDGE' });
    expect((await hello({ scaleSetup: true, scalePorts: ['COM3'], scale: true })).scale).toEqual(setup);
    expect((await view()).scale).toEqual(setup);

    const s = await open();
    const answer = async (type: string, body: Record<string, unknown>) => {
      const ev = await s.waitFor((x) => x.event === 'command' && x.data.type === type && !x.data.answered);
      ev.data.answered = true;
      await S.B().post(`/pos/bridge/commands/${ev.data.id}/result`).send(body).expect(200);
      return ev.data.payload;
    };
    const [read] = await Promise.all([S.admin().post(`/pos/bridges/${id}/scale/read`).expect(200), answer('SCALE_READ', { ok: true, data: { weightKg: 0.35056, stable: true } })]);
    expect(read.body).toEqual({ ok: true, weightKg: 0.351, stable: true, errorCode: null });
    const [silent] = await Promise.all([S.admin().post(`/pos/bridges/${id}/scale/read`).expect(200), answer('SCALE_READ', { ok: false, errorCode: 'TIMEOUT', error: 'veri yok' })]);
    expect(silent.body).toEqual({ ok: false, weightKg: null, stable: false, errorCode: 'TIMEOUT' });
    const [scan] = await Promise.all([S.admin().post(`/pos/bridges/${id}/scale/scan`).expect(200), answer('SCALE_PORTS', { ok: true })]);
    expect(scan.body.ok).toBe(true);
    const [off, payload] = await Promise.all([S.admin().put(`/pos/bridges/${id}/scale`).send({ port: null }).expect(200), answer('SCALE_SETUP', { ok: true })]);
    expect(off.body).toEqual({ scale: null, applied: true, errorCode: null });
    expect(payload).toEqual({ scale: null });

    // Başka hesabın yöneticisi köprüyü bulamaz.
    const other = await signup(env.app, 'Başka kafe');
    await as(env.app, other.token, other.accountId).post(`/pos/bridges/${id}/scale/read`).expect(404);
  });

  it('köprü olayları: masa zili kayıtlı dinleyiciye gider; tartı okuması saklanır; bilinmeyen olay UNSUPPORTED', async () => {
    // Varsayılan dinleyici garson çağrısı modülü: tanımsız zil kodu çağrı açmaz.
    const unknown = (await S.B().post('/pos/bridge/events').send({ type: 'BELL_PRESS', payload: { code: 'yok-boyle-zil' } }).expect(200)).body;
    expect(unknown.ok).toBe(false);
    expect(['UNKNOWN_BUTTON', 'UNSUPPORTED']).toContain(unknown.errorCode);
    const seen: any[] = [];
    setBellPressHandler(async (a) => {
      seen.push(a);
      return { callId: 'c1' };
    });
    const r = (
      await S.B()
        .post('/pos/bridge/events')
        .send({ type: 'BELL_PRESS', payload: { buttonId: 'z1' } })
        .expect(200)
    ).body;
    expect(r).toMatchObject({ ok: true, data: { callId: 'c1' } });
    expect(seen[0]).toMatchObject({
      accountId: S.A.accountId,
      branchId: S.A.branchId,
      bridgeTerminalId: S.bridgeT.id,
      payload: { buttonId: 'z1' },
    });
    expect(
      (
        await S.B()
          .post('/pos/bridge/events')
          .send({ type: 'SCALE', payload: { weightKg: 0.3, stable: true } })
          .expect(200)
      ).body.ok,
    ).toBe(true);
    expect(env.registry.lastScale.get(S.bridgeT.id)).toMatchObject({
      weightKg: 0.3,
      stable: true,
    });
    expect(
      (
        await S.B()
          .post('/pos/bridge/events')
          .send({ type: 'BARCODE', payload: { code: '8690000000001' } })
          .expect(200)
      ).body,
    ).toMatchObject({ ok: true, forwarded: true });
    expect((await S.B().post('/pos/bridge/events').send({ type: 'SMOKE' }).expect(200)).body).toMatchObject({ ok: false, errorCode: 'UNSUPPORTED' });
  });

  it('aynı yazıcıyı tanıyan iki köprüden yalnız terminalin seçtiği işi çeker', async () => {
    await S.B().post('/pos/bridge/hello').send({ capabilities: caps() }).expect(200);
    await S.T().post('/pos/bridge/hello').send({ capabilities: caps() }).expect(200);
    await S.admin().put('/pos/printer-terminals/' + S.till.id).send({
      branchId: S.A.branchId, billPrinterId: kitchen.id, printBridgeId: S.bridgeT.id, paymentDrawerEnabled: true,
    }).expect(200);
    const id = await testJob(kitchen.id);
    const other = (await S.T().get('/pos/bridge/jobs').expect(200)).body.jobs;
    expect(other.map((j: { id: string }) => j.id)).not.toContain(id);
    const jobs = (await S.B().get('/pos/bridge/jobs').expect(200)).body.jobs;
    expect(jobs).toContainEqual(expect.objectContaining({ id, attempt: 1 }));
    await ack(id, 1, 'PRINTED');
  });

  it('iki açık akışta tek fiş gönderir ve başka terminalden basıldı onayını kabul etmez', async () => {
    await S.B().post('/pos/bridge/hello').send({ capabilities: caps() }).expect(200);
    const older = await open();
    const latest = await open();
    const id = await testJob(kitchen.id);
    await latest.waitFor(e => e.event === 'job' && e.data.id === id);
    await S.T().post('/pos/bridge/hello').send({ capabilities: caps() }).expect(200);
    await S.T().post('/pos/bridge/jobs/' + id + '/ack').send({attempt:1,status:'PRINTED'}).expect(403);
    expect(await job(id)).toMatchObject({status:'DISPATCHED', attempts:1});
    expect(older.events.some(e => e.event === 'job' && e.data.id === id)).toBe(false);
    expect(await ack(id, 1, 'PRINTED')).toMatchObject({ applied:true });
  });

  it('aynı terminalin yeni cihazı önceki baskıyı üstlenemez, eski bağlantıya yeni fiş gitmez', async () => {
    await S.B().post('/pos/bridge/hello').send({ capabilities: caps() }).expect(200);
    const old = await open();
    const id = await testJob(kitchen.id);
    await old.waitFor(e => e.event === 'job' && e.data.id === id);
    await ack(id, 1, 'RECEIVED');
    const renew = await S.admin().post('/pos/terminals/' + S.bridgeT.id + '/pairing-code').send({}).expect(201);
    const request = (await import('supertest')).default;
    const paired = await request(env.app.getHttpServer()).post('/pos/terminal/pair')
      .send({code:renew.body.pairingCode}).expect(200);
    const replacement = S.kit.terminal(paired.body.deviceToken);
    await replacement.get('/pos/bridge/jobs').expect(400);
    await replacement.post('/pos/bridge/hello').send({capabilities:caps()}).expect(200);
    const next = await testJob(kitchen.id);
    const jobs = (await replacement.get('/pos/bridge/jobs').expect(200)).body.jobs;
    expect(jobs.map((j:{id:string})=>j.id)).not.toContain(id);
    expect(jobs.map((j:{id:string})=>j.id)).toContain(next);
    expect(old.events.some(e => e.event==='job' && e.data.id === next)).toBe(false);
    await replacement.post('/pos/bridge/jobs/' + id + '/ack').send({attempt:1,status:'PRINTED'}).expect(403);
    await replacement.post('/pos/bridge/jobs/' + next + '/ack').send({attempt:1,status:'PRINTED'}).expect(200);
    await env.queue.tick(new Date(Date.now()+120000));
    expect(await job(id)).toMatchObject({status:'FAILED',errorCode:'DELIVERY_UNKNOWN',retrying:false,attempts:1});
  });
});
