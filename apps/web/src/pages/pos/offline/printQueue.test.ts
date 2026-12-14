import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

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

  it('sunucu durumları: uygulanmadı → bekliyor; iş yok → yazdırma yok; FAILED → hata; hepsi PRINTED → basıldı', () => {
    expect(statusFromServer(false, null)).toBe('waiting');
    expect(statusFromServer(true, [])).toBe('none');
    expect(statusFromServer(true, [{ status: 'CANCELLED' }])).toBe('none');
    expect(statusFromServer(true, [{ status: 'PRINTED' }, { status: 'FAILED' }])).toBe('failed');
    expect(statusFromServer(true, [{ status: 'PRINTED' }, { status: 'CANCELLED' }])).toBe('printed');
    expect(statusFromServer(true, [{ status: 'PRINTED' }, { status: 'DISPATCHED' }])).toBe('sent');
  });
});
