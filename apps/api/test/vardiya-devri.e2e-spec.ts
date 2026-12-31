/** Vardiya devir notu: bitmeyen iş sonraki vardiyalara kalır, devralan ve zamanı bellidir. */
import { randomUUID } from 'node:crypto';

import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

describe('vardiya devri', () => {
  let k: MerkezKit;
  let aksam: Kisi;
  let sabah: Kisi;
  let oglen: Kisi;
  let kadikoy: Kisi;
  let mudur: Kisi;

  const oku = async (p: { token: string }, query: object = {}) => (await k.api(p).get('/shift-handovers').query(query).expect(200)).body;
  const yaz = (p: { token: string }, body: object = {}) => k.api(p).post('/shift-handovers').send({ branchId: k.A.branchId, note: 'Sakin geçti', ...body });
  const metinler = (r: any) => r.open.map((i: any) => i.text);

  beforeAll(async () => {
    k = await merkezKit('Devir');
    const kisi = (ad: string, branchId = k.A.branchId, rol = 'Personel') => k.davet(rol, ad, [{ branchId }]);
    aksam = await kisi('Akşam Aylin');
    sabah = await kisi('Sabah Selim');
    oglen = await kisi('Öğlen Ömer');
    kadikoy = await kisi('Kadıköy Kaan', k.sube2);
    mudur = await kisi('Müdür Mine', k.A.branchId, 'Şube Müdürü');
  });
  afterAll(() => k.kapat());

  it('üç iş bırakılır, sabahçı birini bitirir, öğlenci yalnız kalan ikisini ve kimin ne zaman devraldığını görür', async () => {
    const saat = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    for (const [p, a, b] of [[sabah, 1, 9], [oglen, 20, 28]] as const) {
      await k.db.query(
        `INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$1,now())`,
        [randomUUID(), k.A.accountId, k.A.branchId, p.membershipId, saat(a), saat(b)],
      );
    }
    const devir = (await yaz(aksam, { items: [{ text: 'Köfte sipariş edilecek' }, { text: 'Buzdolabı su akıtıyor', urgent: true }, { text: 'Masa 4 sallanıyor' }] }).expect(201)).body;
    expect(devir).toMatchObject({ createdByName: 'Akşam Aylin', mine: true, canReceive: false, canWithdraw: true });
    expect(await k.bildirimler(sabah, 'SHIFT_HANDOVER')).toEqual(['Vardiya devir notu var']);
    expect((await k.db.query("SELECT link FROM notifications WHERE kind = 'SHIFT_HANDOVER' AND membership_id = $1", [sabah.membershipId])).rows).toEqual([{ link: `/m/devir?sube=${k.A.branchId}` }]);
    for (const p of [aksam, oglen, kadikoy]) expect(await k.bildirimler(p, 'SHIFT_HANDOVER')).toEqual([]);
    expect((await k.api(sabah).get('/shift-handovers/summary').expect(200)).body).toEqual({ open: 3, fresh: 1, branchId: k.A.branchId });

    const alinan = (await k.api(sabah).post(`/shift-handovers/${devir.id}/receive`).expect(200)).body;
    expect(alinan.receipts).toEqual([{ name: 'Sabah Selim', at: expect.any(String) }]);
    // İkinci dokunuş ikinci kayıt açmaz.
    expect((await k.api(sabah).post(`/shift-handovers/${devir.id}/receive`).expect(200)).body.receipts).toEqual(alinan.receipts);
    await k.api(sabah).post(`/shift-handovers/items/${devir.items[0].id}/done`).send({ done: true }).expect(200);
    expect((await k.api(sabah).get('/shift-handovers/summary').expect(200)).body).toEqual({ open: 2, fresh: 0, branchId: k.A.branchId });

    const r = await oku(oglen);
    expect(metinler(r)).toEqual(['Buzdolabı su akıtıyor', 'Masa 4 sallanıyor']);
    expect(r.open[0]).toMatchObject({ urgent: true, fromName: 'Akşam Aylin' });
    expect(r.handovers[0].items[0]).toMatchObject({ doneByName: 'Sabah Selim', doneAt: expect.any(String) });
    expect(r.handovers[0].receipts).toEqual(alinan.receipts);

    // İlk bitirenin adı kalır; yanlış işaret geri açılır.
    const ikinci = (await k.api(oglen).post(`/shift-handovers/items/${devir.items[0].id}/done`).send({ done: true }).expect(200)).body;
    expect(ikinci.items[0].doneByName).toBe('Sabah Selim');
    await k.api(oglen).post(`/shift-handovers/items/${devir.items[0].id}/done`).send({ done: false }).expect(200);
    expect(metinler(await oku(oglen))).toHaveLength(3);
    expect(await k.izler('shift_handover.item_done')).toHaveLength(1);
  });

  it('başka şube ve başka hesap göremez, yazamaz, işaretleyemez', async () => {
    const devir = (await yaz(aksam, { items: [{ text: 'Gizli iş' }] }).expect(201)).body;
    expect((await oku(kadikoy)).branches.map((b: any) => b.id)).toEqual([k.sube2]);
    await k.api(kadikoy).get('/shift-handovers').query({ branchId: k.A.branchId }).expect(404);
    await yaz(kadikoy).expect(404);
    const komsu = k.api(k.B, k.B);
    await komsu.get('/shift-handovers').query({ branchId: k.A.branchId }).expect(404);
    for (const x of [k.api(kadikoy), komsu]) {
      await x.post(`/shift-handovers/${devir.id}/receive`).expect(404);
      await x.post(`/shift-handovers/${devir.id}/withdraw`).expect(404);
      await x.post(`/shift-handovers/items/${devir.items[0].id}/done`).send({ done: true }).expect(404);
    }
  });

  it('yazan kişi devralınana kadar geri alır; sonra yalnız yönetici alır ve işler listeden düşer', async () => {
    const ilk = (await yaz(aksam, { items: [{ text: 'Yanlış yazıldı' }] }).expect(201)).body;
    await k.api(sabah).post(`/shift-handovers/${ilk.id}/withdraw`).expect(403);
    await k.api(aksam).post(`/shift-handovers/${ilk.id}/receive`).expect(400);
    expect((await k.api(aksam).post(`/shift-handovers/${ilk.id}/withdraw`).expect(200)).body).toMatchObject({ withdrawnByName: 'Akşam Aylin', canWithdraw: false });
    expect(metinler(await oku(sabah))).not.toContain('Yanlış yazıldı');
    await k.api(sabah).post(`/shift-handovers/${ilk.id}/receive`).expect(409);
    await k.api(sabah).post(`/shift-handovers/items/${ilk.items[0].id}/done`).send({ done: true }).expect(409);

    const son = (await yaz(aksam, { items: [{ text: 'Alındı' }] }).expect(201)).body;
    await k.api(sabah).post(`/shift-handovers/${son.id}/receive`).expect(200);
    await k.api(aksam).post(`/shift-handovers/${son.id}/withdraw`).expect(409);
    await k.api(mudur).post(`/shift-handovers/${son.id}/withdraw`).expect(200);
    expect(metinler(await oku(sabah))).not.toContain('Alındı');
  });

  it('boş not kabul edilmez; yanıtı kaybolan istek ikinci devir açmaz', async () => {
    await yaz(aksam, { note: '  ' }).expect(400);
    await yaz(aksam, { items: [{ text: ' ' }] }).expect(400);
    const clientRequestId = randomUUID();
    const a = (await yaz(aksam, { note: 'Tek', clientRequestId }).expect(201)).body;
    expect((await yaz(aksam, { note: 'Tek', clientRequestId }).expect(201)).body.id).toBe(a.id);
    await yaz(aksam, { note: 'Başka', clientRequestId }).expect(409);
    expect((await oku(aksam)).handovers.filter((h: any) => h.note === 'Tek')).toHaveLength(1);
  });

  it('bir günden eski bitmeyen iş yöneticinin ana sayfasına düşer; yeni, bitmiş ve başka şubenin işi düşmez', async () => {
    const dikkat = async (p: { token: string }) =>
      ((await k.api(p).get('/overview/today').expect(200)).body.attention.items as any[]).filter((i) => i.kind === 'HANDOVER_OPEN');
    await k.db.query('UPDATE shift_handover_items SET done_at = now(), done_by_id = $1 WHERE account_id = $1', [k.A.accountId]);
    const devir = (await yaz(aksam, { items: [{ text: 'Lamba yanmıyor' }, { text: 'Musluk damlıyor', urgent: true }] }).expect(201)).body;
    expect(await dikkat(mudur)).toEqual([]);
    await k.db.query(`UPDATE shift_handovers SET created_at = now() - interval '50 hours' WHERE id = $1`, [devir.id]);
    expect(await dikkat(mudur)).toMatchObject([{ severity: 'critical', branchId: k.A.branchId, link: `/panel/vardiya-devri?sube=${k.A.branchId}`, data: { count: 2, first: 'Musluk damlıyor', days: 2 } }]);
    const kadikoyMuduru = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
    expect(await dikkat(kadikoyMuduru)).toEqual([]);
    for (const i of devir.items) await k.api(sabah).post(`/shift-handovers/items/${i.id}/done`).send({ done: true }).expect(200);
    expect(await dikkat(mudur)).toEqual([]);
  });

  it('eski devirler sayfa sayfa gelir', async () => {
    for (let i = 0; i < 21; i++) await k.db.query(
      `INSERT INTO shift_handovers (id, account_id, branch_id, note, created_by_id, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [randomUUID(), k.A.accountId, k.sube2, `n${i}`, randomUUID(), new Date(Date.UTC(2026, 0, 1, 0, i))],
    );
    const ilk = await oku(kadikoy);
    expect([ilk.handovers.length, ilk.handovers[0].note, ilk.handovers[0].createdByName]).toEqual([20, 'n20', null]);
    const son = await oku(kadikoy, { before: ilk.nextBefore });
    expect([son.handovers.map((h: any) => h.note), son.nextBefore, son.open]).toEqual([['n0'], null, []]);
  });
});
