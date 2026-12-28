import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { OfflineRuntime } from './runtime';

function fixture() {
  const idbFactory = new IDBFactory();
  const ticket = { id: 'tk', version: 3, number: 8, status: 'OPEN', payments: [], lines: [{ id: 'l', sent: false, quantity: 1 }] } as unknown as Ticket;
  const sends: string[] = [];
  const keys: string[] = [];
  const reads: string[] = [];
  const allowed = new Set(['a']);
  const open = (who = 'a', businessId = 'restaurant', control?: { token: string; onRead?: () => void }) => {
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory, getDeviceToken: () => 'd', getSessionToken: () => control?.token ?? who,
      fetchImpl: async (input, init) => {
        if (String(input).endsWith('/tickets/tk/commands')) {
          keys.push(JSON.parse(String(init?.body)).clientOpId);
          sends.push(control?.token ?? who);
          return Response.json({ ticket: { ...ticket, version: 4 } });
        }
        if (String(input).endsWith('/tickets/tk')) {
          const token = new Headers(init?.headers).get('x-pos-session') ?? '';
          reads.push(token);
          control?.onRead?.();
          if (!allowed.has(token)) return Response.json({ message: 'Yetki yok' }, { status: 403 });
          return Response.json(ticket);
        }
        return Response.json({});
      } });
    rt['started'] = true;
    rt.setPolicy({ ...rt.policy, kitchenOnSync: 'AUTO' });
    rt.setTerminal('term', { accountId: 'account', businessId });
    rt.setStaff({ membershipId: who, name: who });
    return rt;
  };
  const sync = async (rt: OfflineRuntime) => {
    await rt.outbox.ready;
    const entry = await rt.outbox.add({ opId: crypto.randomUUID(), terminalId: 'term', ticketId: 'tk', membershipId: 'a',
      staffName: 'Ali', offline: true, createdAt: new Date().toISOString(), kind: 'COMMAND', state: 'queued',
      cmd: { type: 'ADD_ITEM', menuItemId: 'm', quantity: 1 } });
    await rt.engine['applyOk'](entry, ticket, false, ['l']);
  };
  const closeAfterSync = async () => {
    const rt = open();
    await sync(rt);
    rt.stop();
  };
  return { open, sync, closeAfterSync, ticket, sends, keys, allowed, reads };
}

it('son ekleme eşitlenince kapanan kasa yeniden açıldığında gönderim onayı ister', async () => {
  const f = fixture();
  await f.closeAfterSync();
  const rt = f.open();
  try {
    await vi.waitFor(() => expect(rt.kitchenPending()).toEqual(['tk']));
    expect(f.sends).toEqual([]);
    await rt.sendKitchen('tk');
    expect(f.sends).toEqual(['a']);
    expect(rt.kitchenPending()).toEqual([]);
  } finally { rt.stop(); }
});

it.each(['başka görevli', 'başka işletme', 'önceden basılmış', 'kapalı', 'değişen sürüm'])('bekleyen iş yanlış kapsamda görünmez (%s)', async mode => {
  const f = fixture();
  await f.closeAfterSync();
  if (mode === 'önceden basılmış') f.ticket.lines[0].sent = true;
  if (mode === 'kapalı') f.ticket.status = 'PAID';
  if (mode === 'değişen sürüm') f.ticket.version++;
  const rt = f.open(mode === 'başka görevli' ? 'b' : 'a', mode === 'başka işletme' ? 'other' : 'restaurant');
  try {
    await rt['restoreKitchen'](rt['kitchenStore']!, rt.staff!.membershipId, rt['kitchenSession']());
    expect(rt.kitchenPending()).toEqual([]);
    expect(f.sends).toEqual([]);
  } finally { rt.stop(); }
});

it.each(['gönder', 'vazgeç'])('iki sekme aynı işi gösterirse ikinci sekme kararı yinelemez (%s)', async mode => {
  const f = fixture();
  await f.closeAfterSync();
  const a = f.open();
  const b = f.open();
  try {
    await vi.waitFor(() => {
      expect(a.kitchenPending()).toEqual(['tk']);
      expect(b.kitchenPending()).toEqual(['tk']);
    });
    if (mode === 'gönder') await a.sendKitchen('tk');
    else a.skipKitchen('tk');
    await b.sendKitchen('tk');
    expect(f.sends).toEqual(mode === 'gönder' ? ['a'] : []);
    expect(b.kitchenPending()).toEqual([]);
  } finally { a.stop(); b.stop(); }
});

it('kurtarılan ürün daha sonra kuyruk boşalsa da otomatik gitmez', async () => {
  const f = fixture();
  await f.closeAfterSync();
  const rt = f.open();
  try {
    await vi.waitFor(() => expect(rt.kitchenPending()).toEqual(['tk']));
    await rt['afterDrain']();
    expect(rt.kitchenPending()).toEqual(['tk']);
    expect(f.sends).toEqual([]);
    f.ticket.version++;
    await rt.sendKitchen('tk');
    expect(f.sends).toEqual([]);
  } finally { rt.stop(); }
});

it('kilit sonrası yetkisiz görevli bekleyen ürünü gönderemez, ilk görevli tekrar görür', async () => {
  const f = fixture();
  await f.closeAfterSync();
  const control = { token: 'a' };
  const rt = f.open('a', 'restaurant', control);
  try {
    await vi.waitFor(() => expect(rt.kitchenPending()).toEqual(['tk']));
    rt.onLock();
    control.token = 'b';
    rt.setStaff({ membershipId: 'b', name: 'B' });
    await rt['afterDrain']();
    await rt.sendKitchen('tk');
    expect(rt.kitchenPending()).toEqual([]);
    expect(f.sends).toEqual([]);
    control.token = 'a';
    rt.setStaff({ membershipId: 'a', name: 'A' });
    await vi.waitFor(() => expect(rt.kitchenPending()).toEqual(['tk']));
    expect(f.sends).toEqual([]);
  } finally { rt.stop(); }
});

it('eşzamanlı iki sekme sunucuya aynı işlem anahtarını yollar', async () => {
  const f = fixture();
  await f.closeAfterSync();
  const a = f.open();
  const b = f.open();
  try {
    await vi.waitFor(() => {
      expect(a.kitchenPending()).toEqual(['tk']);
      expect(b.kitchenPending()).toEqual(['tk']);
    });
    await Promise.all([a.sendKitchen('tk'), b.sendKitchen('tk')]);
    expect(f.keys[0]).toBeTruthy();
    expect(new Set(f.keys).size).toBe(1);
  } finally { a.stop(); b.stop(); }
});

it.each(['a', 'b'])('otomatik gönderim sırasında kilitlenince PIN girişinde onay yalnız ilk görevliye döner (%s)', async who => {
  const f = fixture();
  const control: { token: string; onRead?: () => void } = { token: 'a' };
  const rt = f.open('a', 'restaurant', control);
  const login = (id: string) => {
    control.token = id;
    const staff = { membershipId: id, name: id, initials: id };
    rt.registerSession({ sessionToken: id, expiresAt: new Date(Date.now() + 3600000).toISOString(), staff });
    rt.setStaff(staff);
  };
  try {
    await f.sync(rt);
    control.onRead = () => {
      delete control.onRead;
      control.token = '';
      rt.onLock();
    };
    await rt['afterDrain']();
    expect(rt.staff).toBeNull();
    expect(f.sends).toEqual([]);
    login(who);
    if (who !== 'a') {
      await rt['restoreKitchen'](rt['kitchenStore']!, who, rt['kitchenSession']());
      expect(rt.kitchenPending()).toEqual([]);
      rt.onLock();
      login('a');
    }
    await vi.waitFor(() => expect(rt.kitchenPending()).toEqual(['tk']));
    expect(f.sends).toEqual([]);
    await rt.sendKitchen('tk');
    expect(f.sends).toEqual(['a']);
    expect(rt.kitchenPending()).toEqual([]);
  } finally { rt.stop(); }
});

it.each([['ASK', 'a'], ['AUTO', 'a'], ['ASK', 'b'], ['AUTO', 'b']] as const)('ortak kasada eşitleme anındaki yetkili görevli için ayar korunur (%s, %s)', async (mode, member) => {
  const f = fixture();
  f.allowed.add('b');
  const rt = f.open(member);
  rt.setPolicy({ ...rt.policy, kitchenOnSync: mode });
  try {
    await f.sync(rt);
    await rt['afterDrain']();
    if (member === 'b') expect(f.reads).toContain(member);
    expect(f.reads).not.toContain(member === 'a' ? 'b' : 'a');
    if (mode === 'ASK') {
      expect(rt.kitchenPending()).toEqual(['tk']);
      expect(f.sends).toEqual([]);
      await rt.sendKitchen('tk');
    }
    await rt['afterDrain']();
    expect(f.reads).toContain(member);
    expect(f.sends).toEqual([member]);
    expect(rt.kitchenPending()).toEqual([]);
  } finally { rt.stop(); }
});

it('ortak kasada erişim reddinde tek genel uyarı çıkar ve iş ilk görevliye kalır', async () => {
  const f = fixture();
  const rt = f.open('b');
  const alerts: string[] = [];
  rt.onUi(e => { if (e.type === 'toast') alerts.push(e.text); });
  try {
    await f.sync(rt);
    await rt['afterDrain']();
    await rt['afterDrain']();
    expect(alerts).toEqual(['Mutfağa gönderilmeyen sipariş var. Adisyona erişebilen bir görevliyle giriş yapın.']);
    expect(f.sends).toEqual([]);
    expect(rt.kitchenPending()).toEqual([]);
  } finally { rt.stop(); }
  const owner = f.open();
  try {
    await vi.waitFor(() => expect(owner.kitchenPending()).toEqual(['tk']));
    expect(f.sends).toEqual([]);
  } finally { owner.stop(); }
});

it('yetkili başka görevli yeniden açılışta otomatik göndermez, onay ister', async () => {
  const f = fixture();
  await f.closeAfterSync();
  f.allowed.add('b');
  const rt = f.open('b');
  try {
    await vi.waitFor(() => expect(rt.kitchenPending()).toEqual(['tk']));
    await rt['afterDrain']();
    expect(f.sends).toEqual([]);
    await rt.sendKitchen('tk');
    expect(f.sends).toEqual(['b']);
  } finally { rt.stop(); }
});

it('ortak kasada okuma sürerken görevli değişirse önceki izinle göndermez', async () => {
  const f = fixture();
  f.allowed.add('b');
  const control: { token: string; onRead?: () => void } = { token: 'b' };
  const rt = f.open('b', 'restaurant', control);
  try {
    await f.sync(rt);
    control.onRead = () => {
      delete control.onRead;
      rt.onLock();
      control.token = 'c';
      rt.setStaff({ membershipId: 'c', name: 'C' });
    };
    await rt['afterDrain']();
    await vi.waitFor(() => expect(f.reads).toContain('c'));
    expect(f.sends).toEqual([]);
    expect(rt.kitchenPending()).toEqual([]);
  } finally { rt.stop(); }
});

it('onay sırasında yetki kalktıysa adisyonu ekrandan kaldırır ama kalıcı kaydı korur', async () => {
  const f = fixture();
  f.allowed.add('b');
  const rt = f.open('b');
  rt.setPolicy({ ...rt.policy, kitchenOnSync: 'ASK' });
  try {
    await f.sync(rt);
    await rt['afterDrain']();
    expect(rt.kitchenPending()).toEqual(['tk']);
    f.allowed.delete('b');
    await rt.sendKitchen('tk');
    expect(rt.kitchenPending()).toEqual([]);
    expect(f.sends).toEqual([]);
    expect(await rt['kitchenStore']!.list('a')).toHaveLength(1);
  } finally { rt.stop(); }
});

it('ortak kasada otomatik gönderimin ikinci okumasında adisyon değişirse başka ürünleri göndermez', async () => {
  const f = fixture();
  f.allowed.add('b');
  const control = { token: 'b', onRead: () => { if (f.reads.length === 2) f.ticket.version++; } };
  const rt = f.open('b', 'restaurant', control);
  const alerts: string[] = [];
  rt.onUi(e => { if (e.type === 'toast') alerts.push(e.text); });
  try {
    await f.sync(rt);
    await rt['afterDrain']();
    expect(alerts).toEqual(['Adisyon değişti. Mutfağa gönderilmemiş ürünleri adisyondan kontrol edin.']);
    expect(f.reads).toHaveLength(2);
    expect(f.sends).toEqual([]);
  } finally { rt.stop(); }
});

it.each([
  ['ASK', 'SET_QUANTITY'], ['AUTO', 'SET_QUANTITY'],
  ['ASK', 'SET_NOTE'], ['AUTO', 'SET_NOTE'],
] as const)('ortak kasada eklemeden sonra aynı görevlinin düzeltmesi korunur (%s, %s)', async (mode, type) => {
  const f = fixture();
  f.allowed.add('b');
  const rt = f.open('b');
  rt.setPolicy({ ...rt.policy, kitchenOnSync: mode });
  try {
    await f.sync(rt);
    const entry = await rt.outbox.add({ opId: crypto.randomUUID(), terminalId: 'term', ticketId: 'tk', membershipId: 'a',
      staffName: 'Ali', offline: true, createdAt: new Date().toISOString(), kind: 'COMMAND', state: 'queued',
      cmd: type === 'SET_NOTE' ? { type, lineId: 'l', note: 'Az tuzlu' } : { type, lineId: 'l', quantity: 2 } });
    f.ticket.version++;
    Object.assign(f.ticket.lines[0], type === 'SET_NOTE' ? { note: 'Az tuzlu' } : { quantity: 2 });
    await rt.engine['applyOk'](entry, f.ticket, false);
    await rt['afterDrain']();
    if (mode === 'ASK') {
      expect(rt.kitchenPending()).toEqual(['tk']);
      expect(f.sends).toEqual([]);
      await rt.sendKitchen('tk');
    }
    expect(f.sends).toEqual(['b']);
    expect(rt.kitchenPending()).toEqual([]);
    expect(await rt['kitchenStore']!.list()).toEqual([]);
  } finally { rt.stop(); }
});

it.each(['ekleme yok', 'farklı görevli', 'ara sürüm'])('düzeltme yeni mutfak gönderimi başlatmaz (%s)', async mode => {
  const f = fixture();
  f.allowed.add('b');
  const rt = f.open('b');
  try {
    await rt.outbox.ready;
    if (mode !== 'ekleme yok') await f.sync(rt);
    const entry = await rt.outbox.add({ opId: crypto.randomUUID(), terminalId: 'term', ticketId: 'tk',
      membershipId: mode === 'farklı görevli' ? 'b' : 'a', staffName: 'Test', offline: true,
      createdAt: new Date().toISOString(), kind: 'COMMAND', state: 'queued',
      cmd: { type: 'SET_NOTE', lineId: 'l', note: 'Az tuzlu' } });
    f.ticket.version += mode === 'ara sürüm' ? 2 : 1;
    await rt.engine['applyOk'](entry, f.ticket, false);
    await rt['afterDrain']();
    expect(rt.kitchenPending()).toEqual([]);
    expect(f.sends).toEqual([]);
    expect(await rt['kitchenStore']!.list()).toEqual([]);
  } finally { rt.stop(); }
});

it.each(['UPDATE_LINE', 'SET_TICKET_NOTE', 'REMOVE_LINE'] as const)('ortak kasada %s sonrası kalan ürünü bir kez gönderir', async type => {
  const f = fixture();
  f.allowed.add('b');
  const rt = f.open('b');
  try {
    if (type === 'REMOVE_LINE') f.ticket.lines.push({ ...f.ticket.lines[0], id: 'other' });
    await f.sync(rt);
    const entry = await rt.outbox.add({ opId: crypto.randomUUID(), terminalId: 'term', ticketId: 'tk',
      membershipId: 'a', staffName: 'Ali', offline: true, createdAt: new Date().toISOString(), kind: 'COMMAND', state: 'queued',
      cmd: type === 'UPDATE_LINE' ? { type, lineId: 'l', note: 'Sade' }
        : type === 'REMOVE_LINE' ? { type, lineId: 'other' } : { type, ticketNote: 'Sade' } });
    f.ticket.version++;
    if (type === 'REMOVE_LINE') f.ticket.lines.pop();
    else Object.assign(type === 'UPDATE_LINE' ? f.ticket.lines[0] : f.ticket,
      type === 'UPDATE_LINE' ? { note: 'Sade' } : { ticketNote: 'Sade' });
    await rt.engine['applyOk'](entry, f.ticket, false);
    await rt['afterDrain']();
    await rt['afterDrain']();
    expect(f.sends).toEqual(['b']);
  } finally { rt.stop(); }
});

it.each(['ASK', 'AUTO'] as const)('aynı görevli açıkken başka kasa ürün eklerse tüm adisyonu göndermez (%s)', async mode => {
  const f = fixture();
  const rt = f.open();
  rt.setPolicy({ ...rt.policy, kitchenOnSync: mode });
  const alerts: string[] = [];
  rt.onUi(e => { if (e.type === 'toast') alerts.push(e.text); });
  try {
    await f.sync(rt);
    if (mode === 'ASK') {
      await rt['afterDrain']();
      expect(rt.kitchenPending()).toEqual(['tk']);
    }
    f.ticket.version++;
    f.ticket.lines.push({ ...f.ticket.lines[0], id: 'other' });
    if (mode === 'ASK') await rt.sendKitchen('tk');
    else await rt['afterDrain']();
    expect(f.sends).toEqual([]);
    expect(alerts).toContain('Adisyon değişti. Mutfağa gönderilmemiş ürünleri adisyondan kontrol edin.');
    expect(rt.kitchenPending()).toEqual([]);
  } finally { rt.stop(); }
});

it.each([
  { type: 'SET_INFO', guestCount: 3 },
  { type: 'SET_CUSTOMER', customer: 'Misafir' },
  { type: 'SET_STAGE', stage: 'BILL' },
] as const)('aynı görevlinin $type değişikliği mutfak devrini kaybettirmez', async cmd => {
  const f = fixture();
  f.allowed.add('b');
  const rt = f.open('b');
  rt.setPolicy({ ...rt.policy, kitchenOnSync: 'ASK' });
  try {
    await f.sync(rt);
    const entry = await rt.outbox.add({ opId: crypto.randomUUID(), terminalId: 'term', ticketId: 'tk',
      membershipId: 'a', staffName: 'Ali', offline: true, createdAt: new Date().toISOString(), kind: 'COMMAND', state: 'queued', cmd });
    f.ticket.version++;
    await rt.engine['applyOk'](entry, f.ticket, false);
    await rt['afterDrain']();
    expect(rt.kitchenPending()).toEqual(['tk']);
    expect(f.sends).toEqual([]);
    await rt.sendKitchen('tk');
    await rt['afterDrain']();
    expect(f.sends).toEqual(['b']);
    expect(rt.kitchenPending()).toEqual([]);
  } finally { rt.stop(); }
});
