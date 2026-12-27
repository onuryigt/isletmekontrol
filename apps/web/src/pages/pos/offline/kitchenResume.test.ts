import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { OfflineRuntime } from './runtime';

function fixture() {
  const idbFactory = new IDBFactory();
  const ticket = { id: 'tk', version: 3, number: 8, status: 'OPEN', payments: [], lines: [{ id: 'l', sent: false, quantity: 1 }] } as unknown as Ticket;
  const sends: string[] = [];
  const keys: string[] = [];
  const open = (who = 'a', businessId = 'restaurant', control?: { token: string; onRead?: () => void }) => {
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory, getDeviceToken: () => 'd', getSessionToken: () => control?.token ?? who,
      fetchImpl: async (input, init) => {
        if (String(input).endsWith('/tickets/tk/commands')) {
          keys.push(JSON.parse(String(init?.body)).clientOpId);
          sends.push(control?.token ?? who);
          return Response.json({ ticket: { ...ticket, version: 4 } });
        }
        if (String(input).endsWith('/tickets/tk')) {
          control?.onRead?.();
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
  return { open, sync, closeAfterSync, ticket, sends, keys };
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

it('kilit sonrası yeni görevli bekleyen ürünü gönderemez, ilk görevli tekrar görür', async () => {
  const f = fixture();
  await f.closeAfterSync();
  const rt = f.open();
  try {
    await vi.waitFor(() => expect(rt.kitchenPending()).toEqual(['tk']));
    rt.onLock();
    rt.setStaff({ membershipId: 'b', name: 'B' });
    await rt['afterDrain']();
    await rt.sendKitchen('tk');
    expect(rt.kitchenPending()).toEqual([]);
    expect(f.sends).toEqual([]);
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
