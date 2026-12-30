import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import { createPosDb, memoryDb } from './idb';
import { type NewOutboxEntry, Outbox, OUTBOX_LIMIT, OutboxFullError, tmpOwner } from './outbox';
import { Snapshots } from './snapshots';
import { SyncLog, SYNC_LOG_LIMIT } from './syncLog';

const OP = '11111111-1111-4111-8111-111111111111';

const entry = (over: Partial<NewOutboxEntry> = {}): NewOutboxEntry => ({
  opId: crypto.randomUUID(),
  terminalId: 'term-1',
  ticketId: 't1',
  kind: 'COMMAND',
  cmd: { type: 'ADD_ITEM', menuItemId: 'i1' },
  membershipId: 'm-ayse',
  staffName: 'Ayşe',
  createdAt: '2026-12-13T10:00:00.000Z',
  offline: true,
  ...over,
});

describe('kalıcı kuyruk (outbox, IndexedDB)', () => {
  it('kayıtlar sırayla yazılır ve depo yeniden açılınca (sayfa yenilendi) aynı sırayla döner', async () => {
    const factory = new IDBFactory();
    const a = new Outbox(createPosDb(factory));
    const e1 = await a.add(entry({ cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    const e2 = await a.add(entry({ cmd: { type: 'ADD_ITEM', menuItemId: 'tost' } }));
    const e3 = await a.add(entry({ ticketId: 't2', cmd: { type: 'SET_CUSTOMER', customer: 'Ali' } }));
    expect(e1.seq).toBeLessThan(e2.seq);
    expect(e2.seq).toBeLessThan(e3.seq);
    expect(e1.state).toBe('queued');
    a.markSending([e2.seq], true);
    expect(a.entries().find((e) => e.seq === e2.seq)!.state).toBe('sending');

    const b = new Outbox(createPosDb(factory));
    await b.ready;
    expect(b.entries().map((e) => e.opId)).toEqual([e1.opId, e2.opId, e3.opId]);
    // Gönderilirken kapandıysa yeniden kuyrukta (aynı clientOpId).
    expect(b.entries().every((e) => e.state === 'queued')).toBe(true);
    expect(b.forTicket('t1')).toHaveLength(2);
  });

  it('güncelleme, silme, geçici kalem ve adisyon kimliği yeniden yazımı kalıcıdır', async () => {
    const factory = new IDBFactory();
    const a = new Outbox(createPosDb(factory));
    const add = await a.add(entry({ opId: OP }));
    const qty = await a.add(entry({ cmd: { type: 'SET_QUANTITY', lineId: `tmp-${OP}`, quantity: 3 }, base: { lineId: `tmp-${OP}`, quantity: 1, fromTmp: true } }));
    const other = await a.add(entry({ ticketId: 'local-1', cmd: { type: 'SET_NOTE', lineId: `tmp-${OP}`, note: 'x' } }));
    expect(tmpOwner(`tmp-${OP}`)).toBe(OP);
    expect(tmpOwner(`tmp-${OP}-2`)).toBe(OP);
    await a.rewriteLineIds('t1', { [`tmp-${OP}`]: 'line-9' });
    await a.rewriteTicketId('local-1', 't7');
    await a.update(add.seq, { attempts: 2, nextAt: 123 });
    await a.remove(add.seq);
    const b = new Outbox(createPosDb(factory));
    await b.ready;
    expect(b.entries()).toHaveLength(2);
    expect(b.find(qty.seq)!.cmd).toMatchObject({ lineId: 'line-9', quantity: 3 });
    expect(b.find(qty.seq)!.base!.lineId).toBe('line-9');
    // Başka adisyonun kaydı eşlenmez; kimliği yeniden yazılır.
    expect(b.find(other.seq)!.cmd).toMatchObject({ lineId: `tmp-${OP}` });
    expect(b.find(other.seq)!.ticketId).toBe('t7');
  });

  it('en çok 500 kayıt: doluyken yeni komut açık bir hatayla reddedilir, eski kayıtlar atılmaz', async () => {
    const box = new Outbox(memoryDb());
    for (let i = 0; i < OUTBOX_LIMIT; i++) await box.add(entry());
    await expect(box.add(entry())).rejects.toBeInstanceOf(OutboxFullError);
    await expect(box.add(entry())).rejects.toThrow(/Kuyruk dolu/);
    expect(box.size).toBe(OUTBOX_LIMIT);
  });

  it('IndexedDB yoksa bellekte çalışır ve kalıcı olmadığını söyler', async () => {
    const db = createPosDb(null);
    expect(db.persistent).toBe(false);
    const box = new Outbox(db);
    await box.add(entry());
    expect(box.size).toBe(1);
  });
});

describe('anlık görüntüler ve eşitleme günlüğü', () => {
  it('son bilinen haller yeniden açılışta okunur; kapanan adisyon düşer, eski sürüm yenisini ezmez', async () => {
    const factory = new IDBFactory();
    const a = new Snapshots(createPosDb(factory));
    const t = (id: string, version: number, status = 'OPEN') => ({ id, version, status, number: 1, lines: [] }) as never;
    await a.save('home', { terminal: { id: 'term-1' }, staff: [] } as never);
    await a.saveTicket(t('a', 3));
    await a.saveTicket(t('a', 2));
    await a.saveTicket(t('b', 1));
    await a.saveTicket(t('b', 2, 'PAID'));
    const b = new Snapshots(createPosDb(factory));
    expect((await b.load('home'))!.terminal.id).toBe('term-1');
    expect(await b.savedAt('home')).toMatch(/^\d{4}-/);
    expect((await b.openTickets()).map((x) => [x.id, x.version])).toEqual([['a', 3]]);
    await b.saveOpenTickets([]);
    expect(await b.openTickets()).toEqual([]);
    expect(await b.load('floor')).toBeNull();
  });

  it.each(['tek adisyon', 'açık liste'])('geç gelen kapanış yeniden açılan hesabı kesintide gizlemez (%s)', async source => {
    const factory = new IDBFactory();
    const reload = () => new Snapshots(createPosDb(factory));
    const ticket = { id: 'a', number: 1, lines: [], total: 7500 };
    const paid = { ...ticket, version: 2, status: 'PAID', paidTotal: 7500 };
    const reopened = { ...ticket, version: 3, status: 'OPEN', paidTotal: 3500 };
    const s = reload();
    await s.saveTicket(paid as never);
    if (source === 'tek adisyon') await s.saveTicket(reopened as never);
    else await s.saveOpenTickets([reopened as never]);
    await s.saveTicket(paid as never);
    expect(await reload().openTickets()).toEqual([reopened]);
    expect(await reload().closedTickets()).toEqual([]);
    const closed = { ...paid, version: 4 };
    await s.saveTicket(closed as never);
    expect(await reload().openTickets()).toEqual([]);
    expect(await reload().closedTickets()).toEqual([closed]);
  });

  it('başka sekmenin gecikmiş kapanışı güncel hesabı ve diğer masaları silmez', async () => {
    const factory = new IDBFactory();
    const reload = () => new Snapshots(createPosDb(factory));
    const a = reload(), b = reload();
    const ticket = { id: 'a', number: 1, version: 1, status: 'OPEN', lines: [] };
    await a.saveTicket(ticket as never);
    await b.openTickets();
    await a.saveTicket({ ...ticket, version: 3 } as never);
    await a.saveTicket({ ...ticket, id: 'b' } as never);
    await b.saveTicket({ ...ticket, status: 'PAID', version: 2 } as never);
    expect(await reload().closedTickets()).toEqual([]);
    expect(await reload().ticket('a')).toMatchObject({ version: 3 });
    expect(await reload().ticket('b')).toMatchObject({ version: 1 });
  });

  it('kapalı liste kaydedilemezse açık liste de yarım yazılmaz', async () => {
    const db = createPosDb(new IDBFactory());
    await db.put('snapshots', ['a'], 'tickets');
    await db.put('snapshots', ['b'], 'closedTickets');
    // İşlev IndexedDB'de saklanamaz. İlk yazı sıraya girdikten sonra ikincisi reddedilir.
    await expect(db.updateSnapshotPair('tickets', 'closedTickets', () => [[], [() => {}]])).rejects.toThrow();
    expect(await db.get('snapshots', 'tickets')).toEqual(['a']);
    expect(await db.get('snapshots', 'closedTickets')).toEqual(['b']);
  });

  it('aynı anda yazan sekmeler iki masayı da korur ve kapanışı birbirinden okur', async () => {
    const factory = new IDBFactory();
    const a = new Snapshots(createPosDb(factory));
    const b = new Snapshots(createPosDb(factory));
    const ticket = { id: 'a', number: 1, version: 1, status: 'OPEN', lines: [] };
    await Promise.all([a.saveTicket(ticket as never), b.saveTicket({ ...ticket, id: 'b' } as never)]);
    expect((await a.openTickets()).map(t => t.id).sort()).toEqual(['a', 'b']);
    await a.saveTicket({ ...ticket, status: 'PAID', version: 2 } as never);
    expect(await b.ticket('a')).toBeNull();
    expect(await b.closedTickets()).toMatchObject([{ id: 'a', status: 'PAID' }]);
  });

  it('yazma hatası sonrası başka masayı kaydederken ödenmiş hesabı yeniden açmaz', async () => {
    const db = createPosDb(new IDBFactory());
    const s = new Snapshots(db);
    const ticket = { id: 'a', number: 1, version: 1, status: 'OPEN', lines: [] };
    await s.saveTicket(ticket as never);
    vi.spyOn(db, 'updateSnapshotPair').mockRejectedValueOnce(new Error('yazılamadı'));
    await s.saveTicket({ ...ticket, status: 'PAID', version: 2 } as never);
    expect(await s.ticket('a')).toBeNull();
    await s.saveTicket({ ...ticket, id: 'b' } as never);
    expect(await s.ticket('a')).toBeNull();
    expect(await new Snapshots(db).closedTickets()).toMatchObject([{ id: 'a', status: 'PAID' }]);
  });

  it.each(['OPEN', 'PAID'])('yazılamayan sürüm 8 başka sekmenin açık 7 kaydından yenidir (%s)', async status => {
    const factory = new IDBFactory();
    const db = createPosDb(factory);
    const a = new Snapshots(db), b = new Snapshots(createPosDb(factory));
    const ticket = { id: 'a', number: 1, version: 6, status: 'OPEN', lines: [] };
    await a.saveTicket(ticket as never);
    vi.spyOn(db, 'updateSnapshotPair').mockRejectedValueOnce(new Error('yazılamadı'));
    await a.saveTicket({ ...ticket, version: 8, status } as never);
    await b.saveTicket({ ...ticket, version: 7 } as never);
    await a.saveTicket({ ...ticket, id: 'b' } as never);
    if (status === 'OPEN') expect(await b.ticket('a')).toMatchObject({ version: 8 });
    else {
      expect(await b.ticket('a')).toBeNull();
      expect(await b.closedTickets()).toMatchObject([{ id: 'a', version: 8 }]);
    }
  });

  it.each([
    ['ortak', { ownerMembershipId: null }],
    ['paket', { ownerMembershipId: null, waiterMembershipId: 'ayse' }],
    ['eski ortak', { waiterMembershipId: null }],
  ] as const)('başka kasada kapanan %s adisyon kesintide yeniden tahsilata açılmaz', async (_, owner) => {
    const factory = new IDBFactory();
    const s = new Snapshots(createPosDb(factory));
    const ticket = { version: 1, status: 'OPEN', lines: [], ...owner };
    await s.saveOpenTickets([{ ...ticket, id: 'kapandi' }, { ...ticket, id: 'acik' }] as never[], 'ali');
    await s.saveOpenTickets([{ ...ticket, id: 'acik' }] as never[], 'ali');
    const next = new Snapshots(createPosDb(factory));
    expect(await next.ticket('kapandi')).toBeNull();
    expect(await next.ticket('acik')).toMatchObject({ id: 'acik' });
  });

  it.each(['ali', undefined])('geciken liste yalnız istek öncesi değişmeyen hesabı düşürür (%s)', async scope => {
    const factory = new IDBFactory();
    const reader = new Snapshots(createPosDb(factory));
    const writer = new Snapshots(createPosDb(factory));
    const save = (id: string, version: number) => writer.saveTicket({ id, version, ownerMembershipId: 'ali', status: 'OPEN', lines: [] } as never);
    await save('kapandi', 1);
    await save('degisti', 1);
    const before = await reader.openVersions();
    await save('yeni', 1);
    await save('degisti', 2);
    await reader.saveOpenTickets([], scope, before);
    expect(await reader.ticket('kapandi')).toBeNull();
    expect(await reader.ticket('yeni')).toMatchObject({ version: 1 });
    expect(await reader.ticket('degisti')).toMatchObject({ version: 2 });
    await reader.saveOpenTickets([], scope, await reader.openVersions());
    expect(await reader.openTickets()).toEqual([]);
  });

  it('süzülmüş liste yalnız görevlinin artık açık olmayan hesaplarını düşürür', async () => {
    const s = new Snapshots(memoryDb());
    for (const id of ['ali', 'ayse']) {
      await s.saveTicket({ id, ownerMembershipId: id, version: 1, status: 'OPEN', lines: [] } as never);
    }
    await s.saveOpenTickets([], 'ali');
    expect(await s.ticket('ali')).toBeNull();
    expect(await s.ticket('ayse')).toMatchObject({ id: 'ayse' });
  });

  it.each([1, 3])('geçici yazma hatasından sonra diğer sekmenin kapanışını geri almaz (sürüm %i)', async version => {
    const factory = new IDBFactory();
    const db = createPosDb(factory);
    const a = new Snapshots(db), b = new Snapshots(createPosDb(factory));
    const ticket = { id: 'a', number: 1, version: 1, status: 'OPEN', lines: [] };
    await a.saveTicket(ticket as never);
    vi.spyOn(db, 'updateSnapshotPair').mockRejectedValueOnce(new Error('yazılamadı'));
    await a.saveTicket({ ...ticket, version: 2 } as never);
    await b.saveTicket({ ...ticket, status: 'PAID', version } as never);
    await a.saveTicket({ ...ticket, id: 'b' } as never);
    expect(await a.ticket('a')).toBeNull();
    expect(await b.closedTickets()).toMatchObject([{ id: 'a', status: 'PAID', version }]);
  });

  it('liste aynı sürümde gelen "mutfağa gönderildi" bilgisini alır; geç gelen eski liste onu geri almaz', async () => {
    const s = new Snapshots(memoryDb());
    const t = (sent: boolean, lines = [{ id: 'l1', sent }]) => ({ id: 'a', version: 2, status: 'OPEN', number: 1, lines }) as never;
    const sent = async () => (await s.openTickets()).map((x) => x.lines.map((l) => l.sent));
    await s.saveTicket(t(false));
    await s.saveOpenTickets([t(true)]);
    expect(await sent()).toEqual([[true]]);
    await s.saveOpenTickets([t(false)]);
    await s.saveTicket(t(false));
    expect(await sent()).toEqual([[true]]);
    // Kalemsiz özet, eldeki zengin hali silmez.
    await s.saveOpenTickets([t(true, [])]);
    expect(await sent()).toEqual([[true]]);
  });

  it('kapanan adisyon yeniden açılışta kapalı bilinir; yeniden açılan listeye döner, eski kayıtlar düşer', async () => {
    const factory = new IDBFactory();
    let now = Date.parse('2026-12-13T10:00:00Z');
    const ac = () => new Snapshots(createPosDb(factory), () => now);
    const t = (id: string, version: number, status: string) => ({ id, version, status, number: 1, lines: [] }) as never;
    const a = ac();
    await a.saveTicket(t('a', 1, 'OPEN'));
    await a.saveTicket(t('a', 2, 'PAID'));
    await a.saveTicket(t('b', 5, 'CANCELLED'));
    // Yolda geciken eski hal ve açık listesi kapanmış adisyonu geri getirmez.
    await a.saveTicket(t('a', 1, 'OPEN'));
    await a.saveOpenTickets([t('a', 1, 'OPEN')]);
    const bilinen = async (s: Snapshots) => (await s.closedTickets()).map((x) => [x.id, x.status, x.version]);
    expect(await ac().openTickets()).toEqual([]);
    expect(await bilinen(ac())).toEqual([['a', 'PAID', 2], ['b', 'CANCELLED', 5]]);
    const b = ac();
    await b.saveTicket(t('a', 3, 'OPEN'));
    expect(await bilinen(ac())).toEqual([['b', 'CANCELLED', 5]]);
    expect((await ac().openTickets()).map((x) => x.id)).toEqual(['a']);
    now += 25 * 3600_000;
    expect(await bilinen(ac())).toEqual([]);
  });

  it('günlük son 500 kaydı tutar; kesinti sayaçları kalıcıdır ve rapor üretir', async () => {
    const factory = new IDBFactory();
    let now = Date.parse('2026-12-13T10:00:00Z');
    const log = new SyncLog(createPosDb(factory), () => now);
    await log.ready;
    log.beginOutage(false);
    await log.add('offline', 'Bağlantı koptu.');
    await log.add('queued', 'Çay kuyruğa alındı.');
    await log.add('queued', 'Tost kuyruğa alındı.');
    await log.add('conflict', 'Çakışma.');

    // Sayfa yenilendi: sayaçlar sürer.
    const again = new SyncLog(createPosDb(factory), () => now);
    await again.ready;
    expect(again.currentOutage()).toMatchObject({ queued: 2, conflicts: 1, test: false });
    now += 60_000;
    await again.add('sent', 'Çay gönderildi.');
    await again.add('discarded', 'Vazgeçildi: Tost.');
    const report = again.endOutage()!;
    expect(report).toMatchObject({ startedAt: '2026-12-13T10:00:00.000Z', endedAt: '2026-12-13T10:01:00.000Z', queued: 2, sent: 1, conflicts: 1, discarded: 1, test: false });
    expect(report.detail.map((d) => d.type)).toEqual(['offline', 'queued', 'queued', 'conflict', 'sent', 'discarded']);
    expect(again.currentOutage()).toBeNull();

    for (let i = 0; i < SYNC_LOG_LIMIT + 20; i++) void again.add('sent', `#${i}`);
    await again.add('sent', 'son');
    expect(again.entries()).toHaveLength(SYNC_LOG_LIMIT);
    expect(await createPosDb(factory).count('synclog')).toBe(SYNC_LOG_LIMIT);
  });
});

describe('eski kuyrukta basılı ürün artışı', () => {
  it.each(['aynı', 'başka ürün', 'belirsiz', 'ikinci yazıcı', 'sonraki düzenleme', 'iletildi'])('%s', async durum => {
    const db = createPosDb(new IDBFactory());
    const q = new Outbox(db);
    const lineId = 'tmp-' + OP;
    const original = { type: 'ADD_ITEM' as const, menuItemId: 'i1', note: 'Acısız', quantity: 1 };
    await q.add(entry({ opId: OP, cmd: original }));
    await q.add(entry({
      cmd: { type: 'SEND', localPrinted: ['bar:KITCHEN:1000'] },
      hubPrint: {
        label: 'Bar', at: 1, state: durum === 'belirsiz' ? 'unsure' : 'done',
        marks: ['bar:KITCHEN:1000'], lines: [{ id: lineId, quantity: 1 }, { id: 'diger', quantity: 1 }],
        routes: { bar: [durum === 'başka ürün' ? 'diger' : lineId] },
      },
    }));
    const change = { type: 'SET_QUANTITY' as const, quantity: 3, lineId };
    const edit = await q.add(entry({ cmd: change, maybeSent: durum === 'iletildi' }));
    await q.add(entry({ cmd: { type: 'SEND', localPrinted: [(durum === 'ikinci yazıcı' ? 'firin' : 'bar') + ':KITCHEN:2000'] } }));
    if (durum === 'sonraki düzenleme') await q.add(entry({ cmd: { ...change, quantity: 4 } }));
    const reopened = new Outbox(db);
    await reopened.ready;
    expect(reopened.byOp(edit.opId)?.cmd).toEqual(durum === 'aynı' ? { ...original, quantity: 2 } : change);
    db.close();
  });
});

describe('Kayıtlı adisyonların görünürlüğü', () => {
  const mine = { waiterMembershipId: 'me' };
  const other = { waiterMembershipId: 'other' };
  const rows = [mine, other, { waiterMembershipId: null }];
  const visible = (s: Snapshots) => s.visibleCached('desk', 'me', rows);

  it('işlem ayarı hiç alınamamışsa başka görevlinin tutarını göstermez', async () => {
    const s = new Snapshots(memoryDb());
    expect(await visible(s)).toEqual([mine]);
    expect(await s.visibleCached('desk', 'me', [{}, { ownerMembershipId: 'other' }, { ownerMembershipId: null }]))
      .toEqual([{ ownerMembershipId: null }]);
  });

  it('sunucu erişimi reddedince eski izin diskten tekrar gelmez', async () => {
    const factory = new IDBFactory();
    const s = new Snapshots(createPosDb(factory));
    await s.saveOps('desk', 'me', { can: { viewAllTickets: true } } as never);
    expect(await visible(s)).toEqual(rows);
    await s.saveOps('desk', 'me', null, true);
    expect(await visible(new Snapshots(createPosDb(factory)))).toEqual([]);
    expect(await s.loadOps('desk', 'me')).toBeNull();
  });

  it('süresi dolan geniş izin başka görevlinin hesabını göstermez', async () => {
    let now = Date.now();
    const s = new Snapshots(memoryDb(), () => now);
    await s.saveOps('desk', 'me', { can: { viewAllTickets: true } } as never);
    now += 25 * 3600_000;
    expect(await visible(s)).toEqual([mine]);
  });

  it('eski sürümün eksik alanını ve başka terminalin kısıtını erişim reddi saymaz', async () => {
    const s = new Snapshots(memoryDb());
    await s.saveOps('other', 'me', { can: { viewAllTickets: false } } as never);
    await s.saveOps('desk', 'me', { can: {} } as never);
    expect(await visible(s)).toEqual(rows);
    await s.saveOps('desk', 'me', null);
    expect(await visible(s)).toEqual([mine]);
  });
});

it('garson, açan kişi, sahipsiz hesap ve eski cihaz ayrımında kişi iznini korur', async () => {
  const s = new Snapshots(memoryDb());
  await s.saveOps('desk', 'ali', { can: { viewAllTickets: false } } as never);
  const rows = [
    { ownerMembershipId: 'ali', waiterMembershipId: null },
    { ownerMembershipId: 'ayse', waiterMembershipId: null },
    { ownerMembershipId: null, waiterMembershipId: 'ayse' },
    { waiterMembershipId: null },
    { waiterMembershipId: 'ayse' },
    { waiterMembershipId: null, fromHub: true },
    { ownerMembershipId: 'ali', fromHub: true },
  ];
  expect(await s.visibleCached('desk', 'ali', rows)).toEqual([rows[0], rows[2], rows[3], rows[6]]);
  await s.saveOps('desk', 'other', { can: { viewAllTickets: true } } as never);
  expect(await s.visibleCached('desk', 'other', rows)).toEqual(rows);
});

it.each(['ali', undefined])('başka sekmede devredilen hesabı geç liste kesinti kopyasına geri eklemez (%s)', async scope => {
  const factory = new IDBFactory();
  const a = new Snapshots(createPosDb(factory));
  const b = new Snapshots(createPosDb(factory));
  const old = { id: 'devir', version: 3, status: 'OPEN', ownerMembershipId: 'ali', lines: [] };
  const other = { ...old, id: 'diger' };
  await a.saveOpenTickets([old, other] as never[]);
  const before = await a.openVersions();
  await b.removeTicket(old.id);
  await a.saveOpenTickets([old, other] as never[], scope, before);
  const reopened = new Snapshots(createPosDb(factory));
  expect(await reopened.ticket(old.id)).toBeNull();
  expect(await reopened.ticket(other.id)).toMatchObject(other);
  await a.saveOpenTickets([{ ...old, version: 5 }, other] as never[], scope, await a.openVersions());
  expect(await reopened.ticket(old.id)).toMatchObject({ version: 5 });
});

it('çakışan kapanış yeniden açılıştan sonra da yeni tahsilata kapalı kalır', async () => {
  const factory = new IDBFactory();
  const box = new Outbox(createPosDb(factory));
  const pay = await box.add(entry({ cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 2000 }, closes: true }));
  await box.update(pay.seq, { state: 'conflict' });
  const reopened = new Outbox(createPosDb(factory));
  await reopened.ready;
  expect(reopened.forTicket('t1')[0].state).toBe('conflict');
  expect(reopened.closedTickets().has('t1')).toBe(true);
});

describe('kesintide yönetici onayı kalıcı kuyruğa girmez', () => {
  const approved = () => entry({ cmd: {
    type: 'TREAT', lineId: 'line', approval: { membershipId: 'manager', pin: crypto.randomUUID() },
  } });
  const rejected = { code: 'POS_OFFLINE_APPROVAL' };

  it('onay bilgisi taşıyan komut saklanmaz', async () => {
    const db = createPosDb(new IDBFactory());
    const box = new Outbox(db);
    await expect(box.add(approved())).rejects.toMatchObject(rejected);
    expect(box.entries()).toHaveLength(0);
    expect(await db.getAll('outbox')).toHaveLength(0);
  });

  it('ana kasaya ait dış onay alanı da saklanmaz', async () => {
    const db = createPosDb(new IDBFactory());
    const box = new Outbox(db);
    const row = { ...entry(), approval: { membershipId: 'manager', pin: crypto.randomUUID() } };
    await expect(box.add(row)).rejects.toMatchObject(rejected);
    expect(await db.getAll('outbox')).toHaveLength(0);
  });

  it('kasa farkı geçişinde onay eklenirse eldeki ödeme korunur', async () => {
    const db = createPosDb(new IDBFactory());
    const box = new Outbox(db);
    const original = await box.add(entry({
      cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 2000 }, state: 'conflict',
      conflict: { kind: 'payment', status: 409, message: 'Tutar değişti', options: ['pay_apply'], at: new Date().toISOString() },
    }));
    await expect(box.transitionPayment(original, {
      cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 2000, approval: { membershipId: 'manager', pin: crypto.randomUUID() } },
    })).rejects.toMatchObject(rejected);
    expect(box.entries()).toEqual([original]);
    expect(await db.getAll('outbox')).toEqual([original]);
  });

  it('toplu güncellemede önceki satırlar da değişmeden kalır', async () => {
    const db = createPosDb(new IDBFactory());
    const box = new Outbox(db);
    const first = await box.add(entry());
    const second = await box.add(entry());
    await expect(box.updateMany([first.seq, second.seq], row => row.seq === first.seq
      ? { attempts: 1 } : { cmd: approved().cmd })).rejects.toMatchObject(rejected);
    expect(box.entries()).toEqual([first, second]);
    expect(await db.getAll('outbox')).toEqual([first, second]);
  });

  it('onaylı kayıtla değiştirme asıl kaydı düşürmez', async () => {
    const db = createPosDb(new IDBFactory());
    const box = new Outbox(db);
    const original = await box.add(entry());
    await expect(box.replace([original.seq], [entry(), approved()])).rejects.toMatchObject(rejected);
    expect(box.entries()).toEqual([original]);
    expect(await db.getAll('outbox')).toEqual([original]);
  });
});
