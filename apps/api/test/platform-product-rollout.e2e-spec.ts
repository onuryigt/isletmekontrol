import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup as baseSignup, setBusinessModel, testEnv, type SignedUp } from './helpers';

// Şube ayarları tek işletmeli hesapta kapalı; bu testler çok şubeli hesapla çalışır.
const signup = async (...args: Parameters<typeof baseSignup>) => {
  const who = await baseSignup(...args);
  await setBusinessModel(who.accountId, 'MULTI_BRANCH');
  return who;
};

const cli = require('../scripts/platform-admin.js');
const reason = 'Yalnız seçili şubenin açıklamasını güncelle';
const internalNote = 'Yönetim kontrol notu 750';
const rollout = '/platform/product-rollout/';
const installations = (id: string) => '/modules/branches/' + id + '/market/installations';

describe('Market ürün açıklamalarının şube dağıtımı', () => {
  let app: INestApplication;
  let admin: Awaited<ReturnType<typeof enroll>>;
  let owner: Client;

  async function enroll(role: string) {
    const user = await signup(app);
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: user.email, role }, () => undefined);
    const login = as(app, user.token);
    const setup = await login.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const confirm = await login.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    return { Authorization: 'Bearer ' + user.token, 'X-Platform-Session': confirm.body.platformSession };
  }

  beforeAll(async () => {
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    app = await createTestApp();
    admin = await enroll('yonetici');
  });
  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  const get = (path: string) => request(app.getHttpServer()).get(path).set(admin);
  const post = (path: string, data: object) => request(app.getHttpServer()).post(path).set(admin).send(data);
  const read = (key: string, user: SignedUp) => get(rollout + key).query({ accountId: user.accountId });
  const target = ({ accountId, branchId }: SignedUp, publishedRevision: number, revision = 0) =>
    ({ accountId, branchId, reason, publishedRevision, revision, action: 'activate' });
  const tenant = (user: SignedUp) => as(app, user.token, user.accountId);

  async function publish(key: string, description: string) {
    const path = '/platform/product-studio/' + key;
    const current = (await get(path).expect(200)).body;
    const files = current.files.map((file: {name:string; content:string}) => file.name === 'product.json'
      ? { ...file, content: JSON.stringify({ ...JSON.parse(file.content), description }) } : file);
    if (!files.some((f: {name:string}) => f.name === 'ekip.md')) files.push({name:'ekip.md',content:internalNote});
    const { revision } = (await request(app.getHttpServer()).put(path).set(admin)
      .send({ revision:current.revision, reason, files }).expect(200)).body;
    expect((await post(path+'/test', {revision}).expect(200)).body.lastRun.ok).toBe(true);
    await post(path+'/publish', {revision, reason}).expect(200);
    return revision as number;
  }

  it('yalnızca ikinci faktörlü yöneticiyi kabul eder ve şube sahipliğini doğrular', async () => {
    const user = await signup(app);
    const other = await signup(app);
    const path = rollout + 'POS';
    const data = target(user, 0);
    await request(app.getHttpServer()).get(path).set('Authorization', admin.Authorization)
      .query({accountId:user.accountId}).expect(401);
    await tenant(user).get(path).query({accountId:user.accountId}).expect(403);
    await tenant(user).post(path).send(data).expect(403);
    for (const role of ['operasyon','destek']) {
      const headers = await enroll(role);
      await request(app.getHttpServer()).get(path).set(headers).query({accountId:user.accountId}).expect(403);
      await request(app.getHttpServer()).post(path).set(headers).send(data).expect(403);
    }
    await read('BILINMEYEN', user).expect(404);
    await post(path, {...data, reason:' '}).expect(400);
    await post(path, {...data, description:'İstemciden açıklama'}).expect(400);
    await post(path, {...data, branchId:other.branchId, publishedRevision:(await read('POS',user)).body.publishedRevision}).expect(404);
  });

  it('hesap, bağımlılık ve doğrulama kontrollerini uygulayıp tarife değişiminde yeniden test ister', async () => {
    const user = await signup(app, undefined, undefined, { salesModule: false });
    const key = 'ANDROID_CALLER_ID';
    const path = rollout + key;
    const publishedRevision = await publish(key,'Telefon eşleme kılavuzu');
    const data = target(user,publishedRevision);
    const api = tenant(user);
    await api.put('/modules/POS').send({enabled:false}).expect(200);
    expect((await read(key,user).expect(200)).body.items[0].eligible).toBe(false);
    await post(path,data).expect(403);
    for (const module of ['SALES','POS']) await api.put('/modules/' + module).send({enabled:true}).expect(200);
    const blocked = 'TRENDYOL';
    const unverifiedRevision = await publish(blocked,'Kapalı entegrasyon');
    await post(rollout + blocked,target(user,unverifiedRevision)).expect(403);
    const policy = '/modules/branches/' + user.branchId + '/policy';
    await api.put(policy).send({blocked:['SALES'],revision:0}).expect(200);
    await post(path,data).expect(403);
    await api.put(policy).send({blocked:[],revision:1}).expect(200);
    await owner.query('UPDATE platform_market_tariff SET revision=revision+1 WHERE singleton');
    try {
      expect((await read(key,user)).body.ready).toBe(false);
      await post(path,data).expect(409);
      await post('/platform/product-studio/'+key+'/test',{revision:publishedRevision}).expect(200);
      const activated = (await post(path,data).expect(200)).body;
      expect(activated.items[0]).toMatchObject({eligible:true,revision:1,activeRevision:publishedRevision});
      const catalog = await api.get(installations(user.branchId)).expect(200);
      expect(catalog.body.items).toEqual([]);
      expect(catalog.body.descriptions).toContainEqual(expect.objectContaining({key,description:'Telefon eşleme kılavuzu'}));
      await api.put(policy).send({blocked:['SALES'],revision:2}).expect(200);
      expect((await api.get(installations(user.branchId))).body.descriptions ?? []).toEqual([]);
    } finally {
      await owner.query('UPDATE platform_market_tariff SET revision=revision-1 WHERE singleton');
    }
  });

  it('aynı anda tek dağıtım yapar, şubeyi yeni yayından yalıtır ve önceki açıklamaya ya da kataloğa döner', async () => {
    const key = 'POS';
    const path = rollout + key;
    const user = await signup(app);
    const other = await signup(app);
    const api = tenant(user);
    for (const module of ['SALES','POS']) await api.put('/modules/' + module).send({enabled:true}).expect(200);
    const sibling = (await api.post('/branches').send({businessId:user.businessId,name:'Şube B'}).expect(201)).body.id;
    const first = await publish(key,'Pilot metin A');
    const data = target(user,first);
    const before = (await read(key,user).expect(200).expect('Cache-Control',/no-store/)).body;
    expect(before.items).toContainEqual(expect.objectContaining({branchId:user.branchId,eligible:true,revision:0,activeRevision:null}));
    expect(before.items.some((i:{branchId:string})=>i.branchId===other.branchId)).toBe(false);
    const race = await Promise.all([post(path,data),post(path,data)]);
    expect(race.map(r=>r.status).sort()).toEqual([200,409]);
    const actual = async () => (await api.get(installations(user.branchId)).expect(200)).body;
    const catalog = await actual();
    expect(catalog.descriptions).toContainEqual({key,revision:first,description:'Pilot metin A'});
    for (const text of [reason,internalNote,'product.json','actor']) expect(JSON.stringify(catalog)).not.toContain(text);
    expect((await api.get(installations(sibling))).body.descriptions ?? []).toEqual([]);
    await tenant(other).get(installations(user.branchId)).expect(404);
    const db = new Client({connectionString:testEnv().appUrl});
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.account_id',$1,true),set_config('app.user_id',$2,true)",[other.accountId,other.userId]);
      expect((await db.query('SELECT product_key,description FROM platform_product_rollouts WHERE account_id=$1',[user.accountId])).rowCount).toBe(0);
      await db.query('ROLLBACK');
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.account_id',$1,true),set_config('app.user_id',$2,true)",[user.accountId,user.userId]);
      const args = [user.accountId, user.branchId, key];
      expect((await db.query('SELECT description FROM platform_product_rollouts WHERE account_id=$1 AND branch_id=$2 AND product_key=$3',args)).rows)
        .toEqual([{description:'Pilot metin A'}]);
      expect((await db.query("UPDATE platform_product_rollouts SET description='Yetkisiz' WHERE account_id=$1 AND branch_id=$2 AND product_key=$3",args)).rowCount).toBe(0);
      await expect(db.query('DELETE FROM platform_product_rollouts WHERE account_id=$1 AND branch_id=$2 AND product_key=$3',args)).rejects.toMatchObject({code:'42501'});
      await db.query('ROLLBACK');
    } finally { await db.end(); }

    const second = await publish(key,'Pilot metin B');
    expect((await actual()).descriptions).toContainEqual({key,revision:first,description:'Pilot metin A'});
    await post(path,target(user,first,1)).expect(409);
    await post(path,target(user,second,0)).expect(409);
    await post(path,target(user,second,1)).expect(200);
    expect((await actual()).descriptions).toContainEqual({key,revision:second,description:'Pilot metin B'});
    const rollback = {...target(user,second,2),action:'rollback'};
    await post(path,rollback).expect(200);
    await post(path,rollback).expect(409);
    expect((await actual()).descriptions).toContainEqual({key,revision:first,description:'Pilot metin A'});
    await post(path,{...target(user,second,3),action:'reset'}).expect(200);
    expect((await actual()).descriptions ?? []).toEqual([]);
    const final = (await read(key,user).expect(200)).body;
    expect(final.items).toContainEqual(expect.objectContaining({branchId:user.branchId,activeRevision:null,revision:4}));
    expect(final.items).toContainEqual(expect.objectContaining({branchId:sibling,activeRevision:null,revision:0}));
    expect(final.history.map((h:{action:string})=>h.action)).toEqual(['reset','rollback','activate','activate']);
    expect((await read(key,other).expect(200)).body.history).toEqual([]);
  });
});
