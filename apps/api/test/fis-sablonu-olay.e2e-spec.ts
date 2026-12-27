/** Fiş şablonu ya da logo değişince kasalar haber alır: kesinti fişinin paketi eski kalmaz. */
import sharp from 'sharp';

import { PosEventsService } from '../src/pos/events.service';
import { receiptWorld, ReceiptWorld } from './pos6-receipt-kit';

jest.setTimeout(120_000);

describe('fiş şablonu değişince kasaya haber', () => {
  let w: ReceiptWorld;
  let second: string, closed: string;
  const seen: string[] = [];
  const offs: (() => void)[] = [];
  const api = () => w.kit.api(w.A);
  const T = (path = '') => `/pos/receipt-templates${path}`;
  const create = async (body: object) => (await api().post(T()).send({ businessId: w.A.businessId, kind: 'BILL', ...body }).expect(201)).body;
  /** İşin duyurduğu şubeler: her şubeye en çok bir kez. */
  const told = async <R>(work: () => Promise<R>): Promise<string[]> => {
    seen.length = 0;
    await work();
    return [...seen].sort();
  };
  const branches = (...ids: string[]) => [...ids].sort();

  beforeAll(async () => {
    w = await receiptWorld();
    second = (await api().post('/branches').send({ businessId: w.A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    closed = (await api().post('/branches').send({ businessId: w.A.businessId, name: 'Kapanan' }).expect(201)).body.id;
    await api().post(`/branches/${closed}/archive`).expect((r) => expect(r.status).toBeLessThan(300));
    const events = w.app.get(PosEventsService);
    for (const id of [w.A.branchId, second, closed, w.B.branchId]) offs.push(events.subscribe(id, (e) => { if (e.type === 'settings') seen.push(id); }));
  });
  afterAll(async () => {
    offs.forEach((off) => off());
    await w?.app.close();
  });

  it('işletmenin etkin şablonu her açık şubeye, şubenin şablonu yalnız o şubeye duyurulur', async () => {
    const all = branches(w.A.branchId, second);
    let main: any, spare: any, local: any;
    expect(await told(async () => { main = await create({ name: 'Ana' }); })).toEqual(all);
    expect(await told(async () => { spare = await create({ name: 'Yedek' }); })).toEqual([]);
    expect(await told(async () => { local = await create({ name: 'Kadıköy', branchId: second }); })).toEqual([second]);

    expect(await told(async () => { main = (await api().put(T(`/${main.id}`)).send({ version: main.version, blocks: main.blocks }).expect(200)).body; })).toEqual(all);
    expect(await told(async () => { local = (await api().put(T(`/${local.id}`)).send({ version: local.version, blocks: local.blocks }).expect(200)).body; })).toEqual([second]);
    expect(await told(async () => { spare = (await api().put(T(`/${spare.id}`)).send({ version: spare.version, blocks: spare.blocks }).expect(200)).body; })).toEqual([]);
    // Eski sürümle kaydetme reddedilir; değişen bir şey yoktur.
    expect(await told(() => api().put(T(`/${main.id}`)).send({ version: 1, blocks: main.blocks }).expect(409))).toEqual([]);
    // Yalnız adı değişen şablon fişte bir şey değiştirmez.
    expect(await told(async () => { main = (await api().put(T(`/${main.id}`)).send({ version: main.version, name: 'Ana fiş' }).expect(200)).body; })).toEqual([]);

    expect(await told(async () => { main = (await api().post(T(`/${main.id}/reset`)).send({ version: main.version }).expect(200)).body; })).toEqual(all);
    expect(await told(() => api().post(T(`/${main.id}/versions/1/restore`)).send({ version: main.version }).expect(200))).toEqual(all);

    expect(await told(() => api().post(T(`/${spare.id}/activate`)).expect(200))).toEqual(all);
    expect(await told(() => api().post(T(`/${spare.id}/activate`)).expect(200))).toEqual([]);
    expect(await told(() => api().post(T(`/${main.id}/copy`)).send({}).expect(201))).toEqual([]);
    expect(await told(() => api().delete(T(`/${main.id}`)).expect(200))).toEqual([]);
    expect(await told(() => api().delete(T(`/${local.id}`)).expect(200))).toEqual([second]);
    expect(await told(() => api().delete(T(`/${spare.id}`)).expect(409))).toEqual([]);
  });

  it('logo değişince ve kalkınca bütün açık şubelere duyurulur', async () => {
    const all = branches(w.A.branchId, second);
    const logo = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#112233' } }).png().toBuffer();
    const url = `/businesses/${w.A.businessId}/logo`;
    expect(await told(() => api().post(url).attach('file', logo, 'logo.png').expect((r) => expect(r.status).toBeLessThan(300)))).toEqual(all);
    expect(await told(() => api().post(url).attach('file', Buffer.from('bozuk'), 'logo.png').expect(400))).toEqual([]);
    expect(await told(() => api().delete(url).expect((r) => expect(r.status).toBeLessThan(300)))).toEqual(all);
    expect(await told(() => api().delete(url).expect((r) => expect(r.status).toBeLessThan(300)))).toEqual([]);
  });
});
