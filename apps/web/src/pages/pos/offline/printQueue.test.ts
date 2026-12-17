import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import { createPosDb } from './idb';
import { FakePrinter, PrintQueue, printJobId, statusFromServer } from './printQueue';

const job = (opId: string, kind: 'RECEIPT' | 'KITCHEN' = 'RECEIPT') => ({ id: printJobId(opId, kind), opId, kind, ticketId: 'tmp-1', label: 'Ç-1 · Nakit ₺15,00' });

describe('yazdırma kuyruğu (POS-10b)', () => {
  it('iş kimliği clientOpId kökünden: aynı iş iki kez eklenmez; kuyruk sayfa yenilense de kalır', async () => {
    const factory = new IDBFactory();
    const q = new PrintQueue(createPosDb(factory));
    await q.add(job('op-1'));
    await q.add(job('op-1'));
    await q.add(job('op-1', 'KITCHEN'));
    expect(q.list().map((j) => j.id)).toEqual(['op-1:RECEIPT', 'op-1:KITCHEN']);
    expect(q.list()[0].status).toBe('waiting');

    const again = new PrintQueue(createPosDb(factory));
    await again.ready;
    expect(again.list().map((j) => j.id)).toEqual(['op-1:RECEIPT', 'op-1:KITCHEN']);
  });

  it('sahte yazıcı: bekliyor → gönderildi → basıldı; hata ve yeniden dene', async () => {
    const q = new PrintQueue(createPosDb(new IDBFactory()));
    const printer = new FakePrinter();
    await q.add(job('op-1'));
    await q.add(job('op-2'));
    await q.refresh(printer);
    expect(q.list().map((j) => j.status)).toEqual(['waiting', 'waiting']);

    printer.apply('op-1');
    printer.apply('op-2');
    printer.fail('op-2');
    await q.refresh(printer);
    expect(q.list().map((j) => j.status)).toEqual(['sent', 'failed']);
    expect(q.list()[1].error).toBe('Yazıcıya ulaşılamadı.');

    printer.print('op-1');
    await q.retry('op-2:RECEIPT', printer);
    expect(q.list()[1]).toMatchObject({ status: 'sent', error: null });
    printer.print('op-2');
    await q.refresh(printer);
    expect(q.list().map((j) => j.status)).toEqual(['printed', 'printed']);
    expect(printer.calls).toContain('retry:op-2:RECEIPT');
    // Bitmiş iş yeniden sorulmaz.
    const before = printer.calls.length;
    await q.refresh(printer);
    expect(printer.calls.length).toBe(before);
  });

  it('bitmiş işler 24 saat sonra düşer; bekleyen iş kaldırılamaz; geçici adisyon kimliği sunucununkine çevrilir', async () => {
    let now = Date.parse('2026-12-13T10:00:00Z');
    const q = new PrintQueue(createPosDb(new IDBFactory()), 'printq', () => now);
    const printer = new FakePrinter();
    await q.add(job('op-1'));
    await q.add(job('op-2'));
    await q.rewriteTicket('tmp-1', 'srv-9');
    expect(q.list().every((j) => j.ticketId === 'srv-9')).toBe(true);
    await q.dismiss('op-2:RECEIPT');
    expect(q.list()).toHaveLength(2);

    printer.apply('op-1');
    printer.print('op-1');
    await q.refresh(printer);
    now += 25 * 3600_000;
    await q.refresh(printer);
    expect(q.list().map((j) => j.id)).toEqual(['op-2:RECEIPT']);
  });

  it('iki sekmede eklenen fişler birbirini ezmez ve eski sekme silinen işi geri getirmez', async () => {
    const factory = new IDBFactory();
    const a = new PrintQueue(createPosDb(factory));
    const b = new PrintQueue(createPosDb(factory));
    await Promise.all([a.ready, b.ready]);
    await Promise.all([a.add(job('a')), b.add(job('b'))]);
    const read = async () => {
      const q = new PrintQueue(createPosDb(factory));
      await q.ready;
      return q.list().map(item => item.id).sort();
    };
    expect(await read()).toEqual(['a:RECEIPT', 'b:RECEIPT']);
    await a.refresh({ check: async () => ({ status: 'printed' }) });
    await a.dismiss('a:RECEIPT');
    await b.add(job('c'));
    expect(await read()).toEqual(['b:RECEIPT', 'c:RECEIPT']);
  });

  it('geçici kayıt hatasında eklenen iş bellekte kalır ve diğer sekmenin işleriyle birlikte saklanır', async () => {
    const factory = new IDBFactory();
    const db = createPosDb(factory);
    const q = new PrintQueue(db);
    const other = new PrintQueue(createPosDb(factory));
    vi.spyOn(db, 'updateMeta').mockRejectedValueOnce(new Error('Depo geçici olarak kullanılamıyor'));
    await q.add(job('a'));
    expect(q.list()).toMatchObject([{ id: 'a:RECEIPT' }]);
    await other.add(job('b'));
    await q.refresh(new FakePrinter());
    const reopened = new PrintQueue(createPosDb(factory));
    await reopened.ready;
    expect(reopened.list().map(j => j.id).sort()).toEqual(['a:RECEIPT', 'b:RECEIPT']);
  });

  it.each([null, new IDBFactory()])('atomik güncelleme başarısızsa önceki kayıt değişmez (%#)', async factory => {
    const db = createPosDb(factory);
    await db.put('meta', ['a'], 'test');
    await expect(db.updateMeta<string[]>('test', rows => {
      rows?.push('b');
      throw new Error('Kesinti');
    })).rejects.toThrow('Kesinti');
    expect(await db.get('meta', 'test')).toEqual(['a']);
  });

  it('geç gelen hata basılmış fişi yeniden denemeye açmaz', async () => {
    const q = new PrintQueue(createPosDb(null));
    await q.add(job('a'));
    let finish!: () => void;
    const first = q.refresh({ check: () => new Promise(resolve => { finish = () => resolve({ status: 'failed' }); }) });
    await Promise.resolve();
    await q.refresh({ check: async () => ({ status: 'printed' }) });
    finish();
    await first;
    const retry = vi.fn();
    await q.retry('a:RECEIPT', { check: vi.fn(), retry });
    expect(retry).not.toHaveBeenCalled();
    expect(q.list()[0].status).toBe('printed');
  });

  it('yeniden deneme sürerken çift dokunuş tek çağrı yapar ve iş listeden silinmez', async () => {
    const q = new PrintQueue(createPosDb(null));
    const { id } = await q.add({ ...job('a'), status: 'failed' });
    let finish!: () => void;
    const driver = { check: vi.fn(), retry: vi.fn(() => new Promise<void>(resolve => { finish = resolve; })) };
    const first = q.retry(id, driver);
    await q.retry(id, driver);
    await q.dismiss(id);
    finish();
    await first;
    expect(driver.retry).toHaveBeenCalledOnce();
    expect(q.list()).toMatchObject([{ id, status: 'sent' }]);
  });

  it('sayfa açılışında geçici adisyon kimliği, depo henüz okunmasa da değiştirilir', async () => {
    const factory = new IDBFactory();
    const q = new PrintQueue(createPosDb(factory));
    await q.add(job('a'));
    const reopened = new PrintQueue(createPosDb(factory));
    await reopened.rewriteTicket('tmp-1', 'srv-9');
    await reopened.ready;
    expect(reopened.list()[0].ticketId).toBe('srv-9');
  });

  it('sunucu durumları: uygulanmadı → bekliyor; iş yok → yazdırma yok; FAILED → hata; hepsi PRINTED → basıldı', () => {
    expect(statusFromServer(false, null)).toBe('waiting');
    expect(statusFromServer(true, [])).toBe('none');
    expect(statusFromServer(true, [{ status: 'CANCELLED' }])).toBe('none');
    expect(statusFromServer(true, [{ status: 'PRINTED' }, { status: 'FAILED' }])).toBe('failed');
    expect(statusFromServer(true, [{ status: 'PRINTED' }, { status: 'CANCELLED' }])).toBe('printed');
    expect(statusFromServer(true, [{ status: 'PRINTED' }, { status: 'DISPATCHED' }])).toBe('sent');
  });
});
