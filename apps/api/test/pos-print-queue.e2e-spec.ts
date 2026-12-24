/**
 * POS-6 yazdırma kuyruğu (docs/pos-6.md §3) uçtan uca, sunucu (sahte)
 * sürücüsüyle: başarı, kağıt bitti, çevrimdışı, zaman aşımı; artan beklemeyle
 * yeniden deneme, 2 hatadan sonra yedeğe aktarma, deneme hakkı bitince kalıcı
 * hata ve elle yeniden dene / başka yazıcıya gönder / iptal. İdempotent
 * terminal istekleri (clientRequestId), yazıcıya mesaj sınırları, KDS'e iş
 * açılmaması, adisyon rozeti özeti, yazıcı yönetimi doğrulamaları.
 */
import { randomUUID } from 'node:crypto';

import { Client } from 'pg';

import { PrismaService } from '../src/db/prisma.service';
import { testEnv } from './helpers';
import { createPrinter, printApp, printSetup, until } from './pos6-print-kit';

jest.setTimeout(120_000);

describe('POS-6 yazdırma kuyruğu (sahte sürücü)', () => {
  let env: Awaited<ReturnType<typeof printApp>>;
  let S: Awaited<ReturnType<typeof printSetup>>;
  const later = (min: number) => new Date(Date.now() + min * 60_000);

  const job = (id: string) =>
    S.admin()
      .get(`/pos/print-jobs/${id}`)
      .expect(200)
      .then((r) => r.body);
  const settled = (id: string, pred: (j: any) => boolean, ms = 3_000) => until(() => job(id), pred, ms);
  const request = (body: Record<string, unknown>, status = 200) =>
    S.T()
      .post('/pos/print/requests')
      .send({ clientRequestId: randomUUID(), ...body })
      .expect(status)
      .then((r) => r.body);

  beforeAll(async () => {
    env = await printApp();
    S = await printSetup(env.app, 'Kuyruk Kafe');
  });
  afterAll(async () => {
    await env.app?.close();
  });

  it('yazıcı doğrulamaları: ad, IP, USB adı, sütun, KDS, tek varsayılan', async () => {
    const api = S.admin();
    const b = S.A.branchId;
    const err = (body: Record<string, unknown>) =>
      api
        .post('/pos/printers')
        .send({ branchId: b, ...body })
        .expect(400)
        .then((r) => r.body);
    expect((await err({ name: '  ' })).message).toBe('Yazıcı adı boş olamaz.');
    expect((await err({ name: 'Ağ', connection: 'NETWORK' })).code).toBe('POS_PRINTER_HOST_REQUIRED');
    expect((await err({ name: 'Ağ', connection: 'NETWORK', host: '300.1.1.1' })).code).toBe('POS_PRINTER_HOST_INVALID');
    expect((await err({ name: 'USB', connection: 'USB' })).code).toBe('POS_PRINTER_USB_REQUIRED');
    expect((await err({ name: 'Dar', connection: 'CLOUD', columns: 40 })).message).toMatch(/32, 42 ya da 48/);
    expect(
      (
        await err({
          name: 'Etiket',
          connection: 'CLOUD',
          deviceType: 'LABEL',
          isDefault: true,
        })
      ).code,
    ).toBe('POS_PRINTER_DEFAULT_INVALID');
    const net = await createPrinter(api, {
      branchId: b,
      name: 'Ağ Yazıcı',
      connection: 'NETWORK',
      host: '192.168.1.50',
    });
    expect(net).toMatchObject({
      port: 9100,
      health: 'warn',
      bridge: { online: false },
    });
    const kds = await createPrinter(api, {
      branchId: b,
      name: 'Mutfak Ekranı',
      kind: 'KDS',
      connection: 'NETWORK',
      host: '10.0.0.1',
    });
    expect(kds).toMatchObject({
      connection: 'NONE',
      host: null,
      isDefault: false,
      health: 'ok',
    });
    expect((await err({ name: 'KDS2', kind: 'KDS', isDefault: true })).code).toBe('POS_PRINTER_DEFAULT_INVALID');
    expect((await err({ name: 'Ağ Yazıcı', connection: 'CLOUD' })).code).toBe('POS_PRINTER_NAME_TAKEN');
    const d1 = await createPrinter(api, {
      branchId: b,
      name: 'Kasa Fiş',
      connection: 'CLOUD',
      isDefault: true,
      columns: 42,
    });
    const d2 = await createPrinter(api, {
      branchId: b,
      name: 'Kasa Fiş 2',
      connection: 'CLOUD',
    });
    await api.post(`/pos/printers/${d2.id}/default`).expect(200);
    await api.post(`/pos/printers/${kds.id}/default`).expect(400);
    const list = (await api.get(`/pos/printers?branchId=${b}`).expect(200)).body as any[];
    expect(list.filter((p) => p.isDefault).map((p) => p.id)).toEqual([d2.id]);
    expect(list.find((p) => p.id === d1.id).isDefault).toBe(false);
    // Sıralama.
    const ids = list.map((p) => p.id).reverse();
    const ordered = (await api.put('/pos/printers/order').send({ branchId: b, ids }).expect(200)).body as any[];
    expect(ordered.map((p) => p.id)).toEqual(ids);
    // Kasiyer panelden yazıcı yönetemez.
    await S.kit.api(S.cashier).get(`/pos/printers?branchId=${b}`).expect(403);
    // KDS'e iş açılmaz (no-op).
    const db = env.app.get(PrismaService);
    const r = await db.run({ accountId: S.A.accountId }, (tx) =>
      env.queue.enqueue(tx, {
        accountId: S.A.accountId,
        branchId: b,
        printerId: kds.id,
        kind: 'KITCHEN',
        document: { columns: 48, lines: [{ text: 'x' }] },
      }),
    );
    expect(r).toEqual({ id: '', status: 'SKIPPED', duplicate: false });
    for (const p of [net, kds, d1, d2]) await api.post(`/pos/printers/${p.id}/archive`).expect(200);
  });

  it('başarılı deneme çıktısı: PRINTED, son basım zamanı, metin ön izleme; KDS ve arşiv denenemez', async () => {
    const p = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'Bulut',
      connection: 'CLOUD',
      columns: 32,
    });
    const r = (await S.admin().post(`/pos/printers/${p.id}/test`).expect(200)).body;
    const j = await settled(r.jobId, (x) => x.status === 'PRINTED');
    expect(j).toMatchObject({
      kind: 'TEST',
      attempts: 1,
      printerName: 'Bulut',
      errorCode: null,
    });
    expect(j.content).toContain('DENEME ÇIKTISI');
    expect(j.content.split('\n').every((l: string) => l.length <= 32)).toBe(true);
    expect(j.history.map((h: any) => h.status)).toEqual(['DISPATCHED', 'PRINTED']);
    const list = (await S.admin().get(`/pos/printers?branchId=${S.A.branchId}`).expect(200)).body as any[];
    expect(list.find((x) => x.id === p.id)).toMatchObject({
      health: 'ok',
      pending: 0,
      failed: 0,
      lastPrintedAt: expect.any(String),
    });
    await S.admin().post(`/pos/printers/${p.id}/archive`).expect(200);
    await S.admin().post(`/pos/printers/${p.id}/test`).expect(400);
    await S.admin().post(`/pos/printers/${p.id}/restore`).expect(200);
  });

  it('kağıt bitti / çevrimdışı / zaman aşımı: iş FAILED + kod, yeniden denenecek; terminal rozeti ve özet', async () => {
    const make = (name: string, fakeMode: string) =>
      createPrinter(S.admin(), {
        branchId: S.A.branchId,
        name,
        connection: 'CLOUD',
        settings: { fakeMode },
      });
    const paper = await make('Kağıtsız', 'paper_out');
    const off = await make('Kapalı', 'offline');
    const slow = await make('Yavaş', 'timeout');
    const ticket = (await S.T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const db = env.app.get(PrismaService);
    const ids: string[] = [];
    for (const p of [paper, off, slow]) {
      const r = await db.run({ accountId: S.A.accountId }, (tx) =>
        env.queue.enqueue(tx, {
          accountId: S.A.accountId,
          branchId: S.A.branchId,
          printerId: p.id,
          kind: 'KITCHEN',
          ticketId: ticket.id,
          document: { columns: 48, lines: [{ text: `Fiş ${p.name}` }] },
          dedupeKey: `op-${p.id}:KITCHEN`,
        }),
      );
      ids.push(r.id);
    }
    const codes = [];
    for (const id of ids) codes.push((await settled(id, (x) => x.status === 'FAILED')).errorCode);
    expect(codes).toEqual(['PAPER_OUT', 'OFFLINE', 'TIMEOUT']);
    const filtered = (await S.admin().get('/pos/print-jobs')
      .query({ branchId: S.A.branchId, status: 'FAILED', errorCode: 'PAPER_OUT' })
      .expect(200)).body.items;
    expect(filtered.map((x: { id: string }) => x.id)).toContain(ids[0]);
    expect(filtered.every((x: { errorCode: string }) => x.errorCode === 'PAPER_OUT')).toBe(true);
    const first = await job(ids[0]);
    expect(first).toMatchObject({
      retrying: true,
      attempts: 1,
      error: expect.stringMatching(/kağıt/i),
    });
    expect(new Date(first.nextAttemptAt).getTime() - Date.now()).toBeLessThanOrEqual(5_000);
    // Aynı anahtarla ikinci iş açılmaz.
    const dup = await db.run({ accountId: S.A.accountId }, (tx) =>
      env.queue.enqueue(tx, {
        accountId: S.A.accountId,
        branchId: S.A.branchId,
        printerId: paper.id,
        kind: 'KITCHEN',
        ticketId: ticket.id,
        document: { columns: 48, lines: [] },
        dedupeKey: `op-${paper.id}:KITCHEN`,
      }),
    );
    expect(dup).toMatchObject({ id: ids[0], duplicate: true });
    // Adisyon rozeti.
    const badge = await db.run({ accountId: S.A.accountId }, (tx) => env.queue.ticketStatus(tx, ticket.id));
    expect(badge).toMatchObject({
      pending: 0,
      printed: 0,
      failed: 3,
      noBridge: false,
    });
    expect(badge.failures.map((f) => f.errorCode).sort()).toEqual(['OFFLINE', 'PAPER_OUT', 'TIMEOUT']);
    expect(badge.failures.find(f => f.id === first.id)).toMatchObject({ revision: first.revision, retrying: true });
    const unrelated = await S.T().post('/pos/print/jobs/' + ids[1] + '/retry')
      .send({ expectedRevision: first.revision }).expect(409);
    expect(unrelated.body.code).toBe('POS_PRINT_CHANGED');
    // Şube özeti (terminal göstergesi).
    const st = (await S.T().get('/pos/print/status').expect(200)).body;
    expect(st.failed).toBeGreaterThanOrEqual(3);
    expect(st.indicator.printers.state).toBe('warn');
    expect(st.printers.find((x: any) => x.id === paper.id)).toMatchObject({
      retrying: 1,
      lastErrorCode: 'PAPER_OUT',
      health: 'warn',
    });
    for (const id of ids) {
      const expectedRevision = (await job(id)).revision;
      const cancel = () => S.admin().post(`/pos/print-jobs/${id}/cancel`).send({ expectedRevision });
      const outcomes = await Promise.all([cancel(), cancel()]);
      expect(outcomes.map(r => r.status).sort()).toEqual([200, 409]);
      expect(outcomes.find(r => r.status === 409)!.body.code).toBe('POS_PRINT_CHANGED');
    }
    const cancelled = await job(ids[0]);
    expect(cancelled.status).toBe('CANCELLED');
    await S.admin().post(`/pos/print-jobs/${ids[0]}/cancel`).send({ expectedRevision: cancelled.revision }).expect(400);
  });

  it('art arda 2 hatadan sonra yedek yazıcıya aktarılır ve orada basılır', async () => {
    const backup = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'Yedek',
      connection: 'CLOUD',
    });
    const main = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'Ana',
      connection: 'CLOUD',
      backupPrinterId: backup.id,
      settings: { fakeMode: 'offline' },
    });
    const r = await request({ kind: 'TEST', printerId: main.id });
    const id = r.jobs[0].id;
    let j = await settled(id, (x) => x.status === 'FAILED');
    expect(j).toMatchObject({ printerId: main.id, attempts: 1 });
    await env.queue.tick(later(1));
    j = await settled(id, (x) => x.status === 'PRINTED');
    expect(j).toMatchObject({
      printerId: backup.id,
      originalPrinterId: main.id,
      attempts: 3,
    });
    expect(j.history.map((h: any) => h.status)).toEqual(['DISPATCHED', 'FAILED', 'PENDING', 'DISPATCHED', 'FAILED', 'FAILOVER', 'DISPATCHED', 'PRINTED']);
    // Terminal isteği durumu: basıldı.
    const st = (await S.T().get(`/pos/print/requests/${r.clientRequestId}`).expect(200)).body;
    expect(st).toMatchObject({
      status: 'PRINTED',
      jobs: [{ id, printerName: 'Yedek' }],
    });
    // Yazıcı listesinde filtre ilk yazıcıyla da bulur.
    const list = (await S.admin().get(`/pos/print-jobs?branchId=${S.A.branchId}&printerId=${main.id}`).expect(200)).body;
    expect(list.items.map((x: any) => x.id)).toContain(id);
  });

  it('deneme hakkı bitince kalıcı hata; elle yeniden dene ve başka yazıcıya gönder', async () => {
    const bad = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'Bozuk',
      connection: 'CLOUD',
      settings: { fakeMode: 'paper_out' },
    });
    const good = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'Sağlam',
      connection: 'CLOUD',
    });
    const r = await request({ kind: 'TEST', printerId: bad.id });
    const id = r.jobs[0].id;
    await settled(id, (x) => x.status === 'FAILED' && x.attempts === 1);
    for (let i = 2; i <= 6; i += 1) {
      await env.queue.tick(later(10 * i));
      await settled(id, (x) => x.status === 'FAILED' && x.attempts === i);
    }
    let j = await job(id);
    expect(j).toMatchObject({
      status: 'FAILED',
      retrying: false,
      nextAttemptAt: null,
      attempts: 6,
      maxAttempts: 6,
    });
    await env.queue.tick(later(500));
    expect((await job(id)).attempts).toBe(6);
    // Sağlık: kalıcı hata kırmızı, terminal uyarısı.
    const st = (await S.T().get('/pos/print/status').expect(200)).body;
    expect(st.printers.find((x: any) => x.id === bad.id)).toMatchObject({
      failed: 1,
      health: 'error',
    });
    expect(st.warnings.join(' ')).toMatch(/Bozuk: 1 fiş basılamadı/);
    const terminalJob = async () => {
      const response = await S.T().get(`/pos/print/requests/${r.clientRequestId}`).expect(200);
      expect(response.body.jobs).toHaveLength(1);
      return response.body.jobs[0];
    };
    const previous = (await terminalJob()).revision;
    expect(typeof previous).toBe('string');
    expect(previous).toBe(j.revision);

    const checkRejected = async (expectedRevision?: string) => {
      for (const terminal of [true, false]) {
        const api = terminal ? S.T() : S.admin();
        const path = terminal ? '/pos/print/jobs/' : '/pos/print-jobs/';
        for (const action of terminal ? ['retry', 'reroute'] : ['retry', 'reroute', 'cancel']) {
          const result = await api.post(path + id + '/' + action)
            .send({ expectedRevision, ...(action === 'reroute' ? { printerId: good.id } : {}) }).expect(409);
          expect(result.body.code).toBe('POS_PRINT_CHANGED');
        }
      }
    };
    await checkRejected();
    expect(await job(id)).toMatchObject({ revision: previous, attempts: 6, history: j.history });

    // İki kasiyer aynı hata kaydını gördüğünde yalnız bir tekrar gönderilir.
    const retry = () => S.T().post(`/pos/print/jobs/${id}/retry`).send({ expectedRevision: previous });
    const retries = await Promise.all([retry(), retry()]);
    expect(retries.map(reply => reply.status).sort()).toEqual([200, 409]);
    expect(retries.find(reply => reply.status === 409)!.body.code).toBe('POS_PRINT_CHANGED');
    expect(retries.find(reply => reply.status === 200)!.body).toMatchObject({status: 'PENDING', errorCode: null, error: null});
    j = await settled(id, x => x.attempts === 7 && x.status === 'FAILED');
    expect(j.history.filter((h: { status: string }) => h.status === 'RETRY')).toHaveLength(1);
    expect(j.revision).not.toBe(previous);
    await checkRejected(previous);
    expect(await job(id)).toMatchObject({ revision: j.revision, attempts: 7, history: j.history });

    expect(j).toMatchObject({ retrying: true, maxAttempts: 12 });
    for (const action of ['retry', 'reroute']) {
      const dto = { expectedRevision: j.revision, ...(action === 'reroute' ? { printerId: good.id } : {}) };
      const terminal = await S.T().post(`/pos/print/jobs/${id}/${action}`).send(dto).expect(409);
      const admin = await S.admin().post(`/pos/print-jobs/${id}/${action}`).send(dto).expect(409);
      expect(terminal.body.code).toBe('POS_PRINT_RETRYING');
      expect(admin.body.code).toBe('POS_PRINT_RETRYING');
    }
    expect(await job(id)).toMatchObject({ revision: j.revision, attempts: 7, history: j.history });
    for (let attempt = 8; attempt <= 12; attempt++) {
      // Elle yeniden denemeden sonraki iki saatlik bekleme sınırının içinde kalır.
      await env.queue.tick(later(6 * attempt));
      j = await settled(id, x => x.attempts === attempt && x.status === 'FAILED');
    }
    expect(j.retrying).toBe(false);

    // Panel ve kasa aynı anda aynı işi yedek yazıcıya geçirir.
    const reroute = { expectedRevision: (await terminalJob()).revision, printerId: good.id };
    const moves = await Promise.all([
      S.T().post(`/pos/print/jobs/${id}/reroute`).send(reroute),
      S.admin().post(`/pos/print-jobs/${id}/reroute`).send(reroute),
    ]);
    expect(moves.map(reply => reply.status).sort()).toEqual([200, 409]);
    expect(moves.find(reply => reply.status === 409)!.body.code).toBe('POS_PRINT_CHANGED');
    j = await settled(id, x => x.status === 'PRINTED');
    expect(j).toMatchObject({ printerId: good.id, originalPrinterId: bad.id, attempts: 13 });
    for (const status of ['REROUTE', 'PRINTED']) {
      expect(j.history.filter((h: { status: string }) => h.status === status)).toHaveLength(1);
    }
    await S.T().post(`/pos/print/jobs/${id}/retry`).send({ expectedRevision: j.revision }).expect(400);
    expect(await terminalJob()).toMatchObject({ id, status: 'PRINTED', revision: j.revision, attempts: 13 });
    // Başka şubenin işi yok sayılır.
    await S.T().post(`/pos/print/jobs/${randomUUID()}/retry`).expect(404);
  });

  it('çok bekleyen fiş kendiliğinden basılmaz (EXPIRED); elle yeniden denenince süre baştan sayılır', async () => {
    const p = await createPrinter(S.admin(), { branchId: S.A.branchId, name: 'Geç açılan', connection: 'CLOUD', settings: { fakeMode: 'offline' } });
    const r = await request({ kind: 'TEST', printerId: p.id });
    const id = r.jobs[0].id;
    await settled(id, (x) => x.status === 'FAILED' && x.attempts === 1);
    // Sıradaki deneme iki saatten sonra gelirse fiş kendiliğinden gönderilmez.
    await env.queue.tick(later(121));
    let j = await settled(id, (x) => x.errorCode === 'EXPIRED');
    expect(j).toMatchObject({ status: 'FAILED', retrying: false, nextAttemptAt: null, attempts: 1 });
    expect(j.error).toMatch(/çok bekledi/);
    await env.queue.tick(later(300));
    expect((await job(id)).attempts).toBe(1);
    await S.T().post(`/pos/print/jobs/${id}/retry`).send({ expectedRevision: j.revision }).expect(200);
    j = await settled(id, (x) => x.attempts === 2 && x.status === 'FAILED');
    expect(j.errorCode).toBe('OFFLINE');
  });

  it('terminal istekleri clientRequestId ile idempotent; bilinmeyen istek 404', async () => {
    const p = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'İdem',
      connection: 'CLOUD',
    });
    const clientRequestId = randomUUID();
    await S.T().get(`/pos/print/requests/${clientRequestId}`).expect(404);
    const a = (await S.T().post('/pos/print/requests').send({ clientRequestId, kind: 'TEST', printerId: p.id }).expect(200)).body;
    const b = (await S.T().post('/pos/print/requests').send({ clientRequestId, kind: 'TEST', printerId: p.id }).expect(200)).body;
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(true);
    expect(b.jobs.map((j: any) => j.id)).toEqual(a.jobs.map((j: any) => j.id));
    const st = await until(
      () =>
        S.T()
          .get(`/pos/print/requests/${clientRequestId}`)
          .expect(200)
          .then((r) => r.body),
      (x) => x.status === 'PRINTED',
    );
    expect(st.jobs).toHaveLength(1);
    const all = (await S.admin().get(`/pos/print-jobs?branchId=${S.A.branchId}&printerId=${p.id}`).expect(200)).body.items;
    expect(all).toHaveLength(1);
  });

  it('yazıcıya mesaj: 200 karakter sınırı, etiket yazıcısına yok, masa adı', async () => {
    const p = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'Mesaj',
      connection: 'CLOUD',
      columns: 42,
    });
    const label = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'Etiket',
      connection: 'CLOUD',
      deviceType: 'LABEL',
    });
    const long = await request({ kind: 'MESSAGE', printerId: p.id, message: 'a'.repeat(201) }, 400);
    expect(long.code).toBe('POS_MESSAGE_TOO_LONG');
    expect((await request({ kind: 'MESSAGE', printerId: p.id, message: '   ' }, 400)).code).toBe('POS_MESSAGE_EMPTY');
    expect((await request({ kind: 'MESSAGE', printerId: label.id, message: 'merhaba' }, 400)).code).toBe('POS_MESSAGE_LABEL_PRINTER');
    expect((await request({ kind: 'MESSAGE', message: 'merhaba' }, 400)).code).toBe('POS_PRINTER_REQUIRED');
    const ok = await request({
      kind: 'MESSAGE',
      printerId: p.id,
      message: `${'b'.repeat(180)} Masa 5 acil`,
    });
    const j = await settled(ok.jobs[0].id, (x) => x.status === 'PRINTED');
    expect(j.kind).toBe('MESSAGE');
    expect(j.content).toContain('MESAJ');
    expect(j.content).toContain('Ayşe Kasiyer');
    // Tam 200 karakter geçer.
    await request({
      kind: 'MESSAGE',
      printerId: p.id,
      message: 'c'.repeat(200),
    });
  });

  it('yazıcıya mesaj ayarı: kapatılınca terminal kapalı görür ve mesaj 400 ile durur; açılınca yeniden basılır', async () => {
    const p = await createPrinter(S.admin(), { branchId: S.A.branchId, name: 'Mesaj ayarı', connection: 'CLOUD' });
    const set = (printerMessages: boolean) => S.admin().put('/pos/print-settings').send({ businessId: S.A.businessId, values: { printerMessages } }).expect(200);
    const shown = async () => (await S.T().get('/pos/print/status').expect(200)).body.printerMessages;
    const message = { kind: 'MESSAGE', printerId: p.id, message: 'Masa 5 acil' };
    expect(await shown()).toBe(true);
    await set(false);
    expect(await shown()).toBe(false);
    expect((await request(message, 400)).code).toBe('POS_MESSAGE_DISABLED');
    await set(true);
    expect(await shown()).toBe(true);
    const ok = await request(message);
    expect((await settled(ok.jobs[0].id, (x) => x.status === 'PRINTED')).content).toContain('MASA 5 ACİL');
  });

  it('mutfak fişini yeniden bas: "TEKRAR" bandıyla yeni iş; mutfak fişi yoksa 400; hesap fişi için varsayılan yazıcı gerekir', async () => {
    const p = await createPrinter(S.admin(), {
      branchId: S.A.branchId,
      name: 'Mutfak Bulut',
      connection: 'CLOUD',
    });
    const ticket = (await S.T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    expect((await request({ kind: 'REPRINT_KITCHEN', ticketId: ticket.id }, 400)).code).toBe('POS_NOTHING_TO_REPRINT');
    const db = env.app.get(PrismaService);
    const orig = await db.run({ accountId: S.A.accountId }, (tx) =>
      env.queue.enqueue(tx, {
        accountId: S.A.accountId,
        branchId: S.A.branchId,
        printerId: p.id,
        kind: 'KITCHEN',
        ticketId: ticket.id,
        document: { columns: 48, lines: [{ text: '2 x Köfte' }] },
        dedupeKey: `op-${randomUUID()}:${p.id}:KITCHEN`,
      }),
    );
    await settled(orig.id, (x) => x.status === 'PRINTED');
    const re = await request({ kind: 'REPRINT_KITCHEN', ticketId: ticket.id });
    expect(re.jobs).toHaveLength(1);
    const j = await settled(re.jobs[0].id, (x) => x.status === 'PRINTED');
    expect(j.content.split('\n')[0]).toContain('TEKRAR');
    expect(j.content).toContain('2 x Köfte');
    const badge = await db.run({ accountId: S.A.accountId }, (tx) => env.queue.ticketStatus(tx, ticket.id));
    expect(badge).toMatchObject({ printed: 2, failed: 0, pending: 0 });
    // Varsayılan yazıcı yoksa hesap fişi 400.
    const defaults = ((await S.admin().get(`/pos/printers?branchId=${S.A.branchId}`).expect(200)).body as any[]).filter((x) => x.isDefault);
    for (const d of defaults) await S.admin().post(`/pos/printers/${d.id}/archive`).expect(200);
    expect((await request({ kind: 'REPRINT_BILL', ticketId: ticket.id }, 400)).code).toBe('POS_NO_BILL_PRINTER');
    expect((await request({ kind: 'REPRINT_BILL', ticketId: randomUUID() }, 404)).code).toBe('POS_TICKET_NOT_FOUND');
  });

  it('arşivlenen yazıcı: bağlı yönlendirmeler listelenir, yenisine taşınır; arşivdeki yazıcının işi yedeğe ya da NO_PRINTER', async () => {
    const api = S.admin();
    const oldP = await createPrinter(api, {
      branchId: S.A.branchId,
      name: 'Eski',
      connection: 'CLOUD',
    });
    const newP = await createPrinter(api, {
      branchId: S.A.branchId,
      name: 'Yeni',
      connection: 'CLOUD',
    });
    const user = await createPrinter(api, {
      branchId: S.A.branchId,
      name: 'Kullanan',
      connection: 'CLOUD',
      backupPrinterId: oldP.id,
    });
    const db = env.app.get(PrismaService);
    await db.run({ accountId: S.A.accountId }, (tx) =>
      tx.posStationRoute.create({
        data: {
          accountId: S.A.accountId,
          businessId: S.A.businessId,
          printerId: oldP.id,
          menuCategoryId: randomUUID(),
        },
      }),
    );
    const arch = (await api.post(`/pos/printers/${oldP.id}/archive`).expect(200)).body;
    expect(arch.routes).toHaveLength(1);
    expect(arch.backupOf.map((x: any) => x.id)).toEqual([user.id]);
    expect(arch.printer.archivedAt).toBeTruthy();
    const listed = (await api.get(`/pos/printers?branchId=${S.A.branchId}&archived=true`).expect(200)).body as any[];
    expect(listed.find((x) => x.id === oldP.id)).toBeTruthy();
    expect(((await api.get(`/pos/printers?branchId=${S.A.branchId}`).expect(200)).body as any[]).find((x) => x.id === oldP.id)).toBeUndefined();
    const moved = (await api.post(`/pos/printers/${oldP.id}/move-routes`).send({ toPrinterId: newP.id }).expect(200)).body;
    expect(moved).toMatchObject({ routes: 1, backups: 1 });
    const after = (await api.get(`/pos/printers?branchId=${S.A.branchId}`).expect(200)).body as any[];
    expect(after.find((x) => x.id === newP.id).routeCount).toBe(1);
    expect(after.find((x) => x.id === user.id).backupPrinterId).toBe(newP.id);
    // Arşivdeki yazıcıya düşen iş: yedeği yok → kalıcı NO_PRINTER.
    const r = await db.run({ accountId: S.A.accountId }, (tx) =>
      env.queue.enqueue(tx, {
        accountId: S.A.accountId,
        branchId: S.A.branchId,
        printerId: oldP.id,
        kind: 'KITCHEN',
        document: { columns: 48, lines: [{ text: 'x' }] },
      }),
    );
    const j = await settled(r.id, (x) => x.status === 'FAILED');
    expect(j).toMatchObject({ errorCode: 'NO_PRINTER', retrying: false });
  });
  it('zamanlayıcı taraması bekleyen işler için kısmi indeksi kullanır', async () => {
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const idx = (await db.query(`SELECT indexdef FROM pg_indexes WHERE tablename = 'pos_print_jobs' AND indexname = 'pos_print_jobs_active_idx'`)).rows[0];
      expect(idx?.indexdef).toMatch(/WHERE/);
      await db.query('BEGIN');
      // Otomatik istatistik bu hesap eklenmeden alınmışsa hesap tek satır sanılır ve düz hesap dizini seçilir. Dizinin
      // var olma nedeni güncel istatistikle sınanır:
      // binlerce bitmiş iş, birkaç bekleyen. Satırlar geri alınır.
      const filled = await db.query(
        `INSERT INTO pos_print_jobs (id, account_id, branch_id, printer_id, kind, content, document, status, created_at, updated_at)
         SELECT gen_random_uuid(), j.account_id, j.branch_id, j.printer_id, 'KITCHEN', 'x', '{}'::jsonb,
                CASE WHEN g % 1000 = 0 THEN 'PENDING' ELSE 'PRINTED' END, now() - g * interval '1 minute', now()
         FROM (SELECT * FROM pos_print_jobs WHERE account_id = $1::uuid LIMIT 1) j, generate_series(1, 5000) g`,
        [S.A.accountId],
      );
      expect(filled.rowCount).toBe(5000);
      await db.query('ANALYZE pos_print_jobs');
      await db.query('SET LOCAL enable_seqscan = off');
      const plan = async (sql: string, params: unknown[] = []) =>
        (await db.query(`EXPLAIN ${sql}`, params)).rows.map((r: { 'QUERY PLAN': string }) => r['QUERY PLAN']).join('\n');
      expect(await plan(`SELECT DISTINCT j.account_id FROM pos_print_jobs j WHERE j.status IN ('PENDING', 'DISPATCHED') OR (j.status = 'FAILED' AND j.next_attempt_at IS NOT NULL)`)).toContain('pos_print_jobs_active_idx');
      expect(await plan(
        `SELECT id FROM pos_print_jobs WHERE account_id = $1::uuid AND (status = 'DISPATCHED' OR (status = 'FAILED' AND next_attempt_at <= now()) OR (status = 'PENDING' AND (next_attempt_at IS NULL OR next_attempt_at <= now()))) ORDER BY created_at, id LIMIT 50`,
        [S.A.accountId],
      )).toContain('pos_print_jobs_active_idx');
    } finally {
      await db.query('ROLLBACK').catch(() => undefined);
      await db.end();
    }
  });
});
