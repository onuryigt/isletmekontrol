import type { INestApplication } from '@nestjs/common';
import { exampleTgoPackage } from '../src/pos/delivery/tgo-package';
import { PrismaService } from '../src/db/prisma.service';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(120_000);

type Action = 'run' | 'stagePassed' | 'stageFailed' | 'reset';
type Check = { key: string; title: string; passed: boolean };
type Channel = {
  platform: string; label: string; enabled: boolean; revision: number; localOnly?: boolean;
  checks: Check[]; localAt: string | null;
  stage: 'pending' | 'passed' | 'failed'; stageAt: string | null;
  field: 'pending' | 'unused' | 'passed' | 'failed'; fieldAt: string | null;
};
type Report = { branchId: string; channels: Channel[] };
type Field = { key: string; revision: number; status: Channel['field']; checkedAt: string | null };

describe('Yemek kanalları test merkezi', () => {
  const platforms = ['GETIR', 'MIGROS', 'TRENDYOL', 'YEMEKSEPETI'];
  const original = process.env;
  let app: INestApplication;
  let a: DeliveryKit;
  let b: DeliveryKit;
  let network: jest.SpiedFunction<typeof fetch>;
  const lab = (id: string) => '/pos/onboarding/' + id + '/channel-lab';
  const field = () => '/pos/onboarding/' + a.branchId + '/field';
  const read = async (): Promise<Report> => (await a.api.get(lab(a.branchId)).expect(200)).body;
  const channel = (report: Report, platform: string) => {
    const entry = report.channels.find(r => r.platform === platform);
    if (!entry) throw new Error('Kanal bulunamadı: ' + platform);
    return entry;
  };
  const current = async (platform: string) => channel(await read(), platform);
  const fieldRow = async (key: string): Promise<Field> =>
    (await a.api.get(field()).expect(200)).body.items.find((r: Field) => r.key === key);
  const saveField = (r: Field, status: Field['status'], code = 200) =>
    a.api.put(field()).send({ key: r.key, revision: r.revision, status }).expect(code);
  const data = ({ platform, revision }: Channel, action: Action) => ({ platform, revision, action });
  const put = (row: Channel, action: Action) => a.api.put(lab(a.branchId)).send(data(row, action));
  async function save(row: Channel, action: Action) {
    const result = await put(row, action).expect(200);
    expect(result.body.branchId).toBe(a.branchId);
    const saved = channel(result.body, row.platform);
    expect(saved.revision).toBe(row.revision + 1);
    expect(await current(row.platform)).toEqual(saved);
    return saved;
  }

  beforeAll(async () => {
    process.env = { ...original, DELIVERY_PLATFORM_DRIVER: 'fake' };
    network = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Sınama dış ağa çıkamaz.'));
    app = await createTestApp();
    a = await deliveryKit(app, 'Kanal laboratuvarı');
    b = await deliveryKit(app, 'Ayrı işletme');
    for (const platform of platforms) await a.platform({
      platform, remoteBranch: 'TEST-01', mappings: [{ code: 'PIDE', itemId: a.item }],
    });
  });

  afterAll(async () => {
    try {
      await app?.close();
      expect(network).not.toHaveBeenCalled();
    } finally {
      network?.mockRestore();
      process.env = original;
    }
  });

  it('şube ve hesap kapsamını hem okuma hem yazmada uygular, yalnız dört geçerli kanalı gösterir', async () => {
    const report = await read();
    expect(report.branchId).toBe(a.branchId);
    expect(report.channels.map(c => c.platform).sort()).toEqual(platforms);
    expect(report.channels.every(c => c.label && c.enabled)).toBe(true);
    expect(JSON.stringify(report)).not.toContain('deneme-anahtarı');
    const command = data(channel(report, 'GETIR'), 'run');
    await b.api.get(lab(a.branchId)).expect(404);
    await b.api.put(lab(a.branchId)).send(command).expect(404);
    const sibling = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Yan şube' }).expect(201)).body.id;
    const mgr = await a.kit.invite('Şube Müdürü', [{ branchId: sibling }], 'Sınırlı müdür');
    const outside = a.kit.api(mgr);
    await outside.get(lab(a.branchId)).expect(403);
    await outside.put(lab(a.branchId)).send(command).expect(403);
    await a.api.put(lab(a.branchId)).send({ ...command, platform: 'UNKNOWN' }).expect(400);
    await a.api.put(lab(a.branchId)).send({ ...command, action: 'passAll' }).expect(400);
    expect(await read()).toEqual(report);
  });

  it('yerel sınama ve temsilci onayı olmadan saha onayı verilemez, tekrar sınama her iki onayı kaldırır', async () => {
    const key = 'GETIR';
    const start = await current(key);
    expect(start).toMatchObject({ localAt: null, stage: 'pending', field: 'pending' });
    await put(start, 'stagePassed').expect(400);
    await saveField(await fieldRow(key), 'passed', 400);
    const local = await save(start, 'run');
    expect(local.localAt).toEqual(expect.any(String));
    expect(local.checks.length).toBeGreaterThan(0);
    expect(local.checks.every(c => c.key && c.title && c.passed)).toBe(true);
    expect(local).toMatchObject({ stage: 'pending', field: 'pending' });
    await put(start, 'run').expect(409);
    await saveField(await fieldRow(key), 'passed', 400);
    const verified = await save(local, 'stagePassed');
    expect(verified).toMatchObject({ stage: 'passed', stageAt: expect.any(String), field: 'pending' });
    const before = await fieldRow(key);
    await saveField(before, 'passed');
    await saveField(before, 'failed', 409);
    const confirmed = await current(key);
    expect(confirmed).toMatchObject({ stage: 'passed', field: 'passed', fieldAt: expect.any(String), revision: verified.revision });
    const oldField = await fieldRow(key);
    expect(oldField.revision).toBe(before.revision + 1);
    const rerun = await save(confirmed, 'run');
    expect(rerun).toMatchObject({ localAt: expect.any(String), stage: 'pending', stageAt: null, field: 'pending', fieldAt: null });
    expect((await fieldRow(key)).revision).toBeGreaterThan(oldField.revision);
    await saveField(await fieldRow(key), 'passed', 400);
  });

  it('aynı sürümden iki paralel yazımın yalnız biri kazanır, diğer kanalın sonucu değişmez', async () => {
    const key = 'MIGROS';
    const unaffected = await current('TRENDYOL');
    const start = await current(key);
    const writes = await Promise.all([
      put(start, 'run'), a.api.put(lab(a.branchId.toUpperCase())).send(data(start, 'run')),
    ]);
    expect(writes.map(r => r.status).sort()).toEqual([200, 409]);
    const saved = channel(writes.find(w => w.status === 200)!.body, key);
    expect(saved.revision).toBe(start.revision + 1);
    expect(await current(key)).toEqual(saved);
    const stage = await Promise.all([put(saved, 'stagePassed'), put(saved, 'stageFailed')]);
    expect(stage.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await current(key)).toEqual(channel(stage.find(w => w.status === 200)!.body, key));
    expect(await current('TRENDYOL')).toEqual(unaffected);
    const result = await current(key);
    const verified = result.stage === 'passed' ? result : await save(result, 'stagePassed');
    const oldField = await fieldRow(key);
    const [rerun, stale] = await Promise.all([
      put(verified, 'run'),
      a.api.put(field()).send({ key, revision: oldField.revision, status: 'passed' }),
    ]);
    expect(rerun.status).toBe(200);
    expect([200, 400, 409]).toContain(stale.status);
    // Saha önce kaydedilse bile yeniden sınama onu geçersiz kılmalı.
    expect(await current(key)).toMatchObject({ stage: 'pending', field: 'pending', fieldAt: null });
    expect(await fieldRow(key)).toMatchObject({ status: 'pending', checkedAt: null });
  });

  it('başarısız temsilci denemesi sahayı açmaz, sıfırlama yerel sonucu temizler', async () => {
    const key = 'TRENDYOL';
    const local = await save(await current(key), 'run');
    const failed = await save(local, 'stageFailed');
    expect(failed).toMatchObject({ stage: 'failed', stageAt: expect.any(String) });
    await saveField(await fieldRow(key), 'passed', 400);
    const cleared = await save(failed, 'reset');
    expect(cleared).toMatchObject({ localAt: null, stage: 'pending', stageAt: null, field: 'pending' });
    await put(cleared, 'stagePassed').expect(400);
  });

  it('mağaza değişince yalnız ilgili kanalın eski onaylarını geçersiz kılar, ticari kayıt oluşturmaz', async () => {
    const key = 'YEMEKSEPETI';
    const other = await current('GETIR');
    const local = await save(await current(key), 'run');
    const verified = await save(local, 'stagePassed');
    await saveField(await fieldRow(key), 'passed');
    expect((await current(key)).field).toBe('passed');
    await a.platform({ platform: key, remoteBranch: 'TEST-02', mappings: [{ code: 'PIDE', itemId: a.item }] });
    const changed = await current(key);
    expect(changed).toMatchObject({ localAt: null, stage: 'pending', stageAt: null, field: 'pending', fieldAt: null });
    expect(changed.revision).toBeGreaterThan(verified.revision);
    await put(verified, 'run').expect(409);
    expect(await current('GETIR')).toEqual(other);
    const counts = await app.get(PrismaService).run(a.owner, async tx => {
      const where = { branchId: a.branchId };
      return [await tx.posDelivery.count({ where }), await tx.posTicket.count({ where }),
        await tx.posKitchenItem.count({ where }), await tx.sale.count({ where })];
    });
    expect(counts).toEqual([0, 0, 0, 0]);
    expect(a.drivers.actions).toEqual([]);
  });

  it('test mağazasından tek paket okur, başka hesaba veya satışa taşımaz ve onay vermez', async () => {
    const path=lab(a.branchId)+'/tgo-read';
    const local=await save(await current('TRENDYOL'),'run');
    const pkg=exampleTgoPackage('153');
    const dto={platform:'TRENDYOL',revision:local.revision,packageId:pkg.id};
    const savedEnv=process.env;
    try {
      process.env={...savedEnv,NODE_ENV:'test',POS_MAC_DEMO:'0',POS_DEMO:'',TGO_STAGE_READ:'1',TGO_STAGE_BINDINGS:JSON.stringify([{
        accountId:a.accountId,branchId:a.branchId,storeId:'153',supplierId:'15',agent:'PosLab',
        key:'stage-only',secret:'fake',executor:'test@example.invalid'}])};
      const panel=await read();
      expect(channel(panel,'TRENDYOL')).toMatchObject({tgoAccess:'READY',tgoConfigured:true});
      expect(channel(panel,'GETIR')).toMatchObject({tgoAccess:'READY',tgoConfigured:true});
      expect(channel(panel,'MIGROS')).not.toHaveProperty('tgoAccess');
      expect(JSON.stringify(panel)).not.toMatch(/stage-only|test@example|PosLab|supplierId|storeId/);
      const other=(await b.api.get(lab(b.branchId)).expect(200)).body;
      expect(channel(other,'GETIR')).toMatchObject({tgoAccess:'UNBOUND',tgoConfigured:false});
      await b.api.post(path).send(dto).expect(404);
      await a.api.post(path).send({...dto,packageId:'../'}).expect(400);
      await a.api.post(path).send({...dto,revision:local.revision+1}).expect(409);
      expect(network).not.toHaveBeenCalled();
      network.mockResolvedValueOnce(Response.json({...pkg,appName:'TrendyolGo',supplierId:15}));
      const result=await a.api.post(path).send(dto).expect('Cache-Control','no-store').expect(200);
      expect(result.body).toEqual({platform:'TRENDYOL',branchId:a.branchId,revision:local.revision,
        total:25050,units:2,payment:'ONLINE',courier:'PLATFORM',status:'Created'});
      expect(network).toHaveBeenCalledTimes(1);
      const lookup={platform:dto.platform,revision:dto.revision,orderNumber:'0012345678'};
      await a.api.post(path).send({...lookup,packageId:pkg.id}).expect(400);
      expect(network).toHaveBeenCalledTimes(1);
      network.mockResolvedValueOnce(Response.json({
        page:0,size:50,totalCount:1,totalPages:1,content:[{...pkg,appName:'TrendyolGo',
          supplierId:15,orderNumber:lookup.orderNumber,packageModificationDate:Date.now(),address:'hidden'}],
      }));
      const identified=await a.api.post(path).send(lookup).expect(200);
      expect(identified.body).toEqual(result.body);
      expect(network).toHaveBeenCalledTimes(2);
      network.mockResolvedValueOnce(Response.json({secret:'never-return-this'},{status:403}));
      const denial=await a.api.post(path).send(dto).expect(502);
      expect(denial.body.code).toBe('TGO_AUTH');
      expect(JSON.stringify(denial.body)).not.toContain('never-return-this');
      network.mockClear();
      const now=await current('TRENDYOL');
      expect(now).toMatchObject({stage:'pending',field:'pending',revision:local.revision});
    } finally { process.env=savedEnv; }
  });

  it.each([
    { POS_DEMO: 'local', POS_MAC_DEMO: '0' },
    { POS_DEMO: '', POS_MAC_DEMO: '1' },
  ])('yerel denemede resmî onayları gizler ve yeni onay almaz ($POS_DEMO, Mac $POS_MAC_DEMO)', async mode => {
    const savedEnv = process.env;
    const legacyKey = 'GETIR';
    try {
      process.env = { ...savedEnv, POS_DEMO: '', POS_MAC_DEMO: '0' };
      const verified = await save(await save(await current(legacyKey), 'run'), 'stagePassed');
      await saveField(await fieldRow(legacyKey), 'passed');
      const legacy = await current(legacyKey);
      expect(legacy).toMatchObject({
        stage: 'passed', stageAt: expect.any(String), field: 'passed', fieldAt: expect.any(String),
      });

      process.env = { ...savedEnv, ...mode };
      const demo = await read();
      expect(demo.channels.map(row => row.platform).sort()).toEqual(platforms);
      for (const row of demo.channels) expect(row.localOnly).toBe(true);
      const masked = channel(demo, legacyKey);
      expect(masked).toMatchObject({
        revision: verified.revision, localAt: verified.localAt,
        stage: 'pending', stageAt: null, field: 'pending', fieldAt: null,
      });
      const field = await fieldRow(legacyKey);
      expect(field).toMatchObject({ status: 'pending', checkedAt: null, stagePassed: false });
      await saveField(field, 'passed', 400);
      await put(masked, 'stagePassed').expect(400);
      expect(await current(legacyKey)).toEqual(masked);

      process.env = { ...savedEnv, POS_DEMO: '', POS_MAC_DEMO: '0' };
      expect(await current(legacyKey)).toEqual(legacy);
      process.env = { ...savedEnv, ...mode };
      for (const platform of platforms) {
        const local = await save(await current(platform), 'run');
        expect(local).toMatchObject({ localOnly: true, localAt: expect.any(String), stage: 'pending', field: 'pending' });
        expect(local.checks.length).toBeGreaterThan(0);
        expect(local.checks.every(check => check.passed)).toBe(true);
        await put(local, 'stagePassed').expect(400);
        await saveField(await fieldRow(platform), 'passed', 400);
        const failed = await save(local, 'stageFailed');
        expect(failed).toMatchObject({ localOnly: true, stage: 'failed', stageAt: expect.any(String), field: 'pending' });
      }
    } finally {
      process.env = savedEnv;
    }
  });
});
