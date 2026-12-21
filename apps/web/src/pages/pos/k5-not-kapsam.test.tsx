/**
 * k5-kapanis (9): sunucunun ayıkladığı kapsam dışı hazır not kısa bilgi olarak görünür.
 * - metin: "şu not bu ürün için geçerli değil, çıkarıldı";
 * - paket formu: sipariş açılınca bilgi panoya taşınır, tekrar gönderimde formda görünür;
 * - çevrimdışı kuyruk: eşitlenen işlemde sonucu bekleyen ekran yoksa olayla duyurulur.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Ticket } from '../../lib/pos';
import { droppedNotesText } from './droppedNotes';
import { OrderForm } from './delivery/OrderForm';
import type { Board } from './delivery/types';
import { memoryDb } from './offline/idb';
import { type NewOutboxEntry, Outbox } from './offline/outbox';
import { type ReplayOp, type ReplayResult, SyncEngine, type SyncEvent, type SyncTransport } from './offline/sync';
import type { PosApi } from './posApi';

const DROPPED = [{ lineId: 'L1', menuItemId: 'tea', name: 'Çay', notes: ['Az pişmiş'] }];

describe('ayıklanan not metni', () => {
  it('tek ve çok not; boşsa null', () => {
    expect(droppedNotesText(DROPPED)).toBe('"Az pişmiş" notu Çay için geçerli değil, çıkarıldı.');
    expect(droppedNotesText([{ lineId: 'L2', menuItemId: null, name: 'Köfte', notes: ['Bol buz', 'Az pişmiş'] }])).toBe('"Bol buz · Az pişmiş" notları Köfte için geçerli değil, çıkarıldı.');
    expect(droppedNotesText([])).toBeNull();
    expect(droppedNotesText(undefined)).toBeNull();
  });
});

describe('paket formu', () => {
  const customers = [{ id: 'client1', name: 'Ece', phone: '905000000000', addresses: [{ id: 'home', address: 'Ev adresi' }] }];
  function mount(reply: object, done = vi.fn()) {
    const post = vi.fn(async (path: string) => (path === '/customers' ? customers : reply));
    const menu = { items: [{ id: 'tea', name: 'Çay', price: 3000, groupIds: [], kind: 'ITEM', saleUnit: 'PIECE' }], categories: [], notePresets: [], optionGroups: [] };
    const api = { menu: async () => menu, post, get: async () => [] } as unknown as PosApi['delivery'];
    const b = { platforms: [], branch: { phone: true } } as unknown as Board;
    render(<OrderForm api={api} b={b} phone="" remote={false} done={done} />);
    return done;
  }
  async function order() {
    fireEvent.click(await screen.findByRole('button', { name: 'Bu adrese gönder' }));
    fireEvent.click(await screen.findByRole('button', { name: /Çay/ }));
    fireEvent.click(screen.getByRole('button', { name: /Siparişi aç/ }));
  }

  it('sipariş açılınca ayıklanan not bilgisi panoya gider', async () => {
    const done = mount({ id: 'order', duplicate: false, droppedNotes: DROPPED });
    await order();
    await waitFor(() => expect(done).toHaveBeenCalledWith('order', '"Az pişmiş" notu Çay için geçerli değil, çıkarıldı.'));
  });

  it('ayıklama yoksa bilgi yok', async () => {
    const done = mount({ id: 'order', duplicate: false });
    await order();
    await waitFor(() => expect(done).toHaveBeenCalledWith('order', undefined));
  });

  it('tekrar gönderimde (kayıtlı sipariş) bilgi formda görünür', async () => {
    mount({ id: 'order', duplicate: true, droppedNotes: DROPPED });
    await order();
    expect(await screen.findByRole('status')).toHaveTextContent('"Az pişmiş" notu Çay için geçerli değil, çıkarıldı.');
  });
});

describe('çevrimdışı kuyruk', () => {
  it('eşitlenen ADD_ITEM: bekleyen ekran yoksa `sent` olayı ayıklanan notu taşır', async () => {
    const ticket = { id: 'T1', number: 7, version: 2, status: 'OPEN', lines: [{ id: 'L1', menuItemId: 'tea', name: 'Çay', quantity: 1, note: null }], tableId: null } as unknown as Ticket;
    const transport = {
      async replay(ops: ReplayOp[]) {
        const results: ReplayResult[] = ops.map((op) =>
          op.kind === 'OPEN'
            ? { opId: op.body.clientOpId, status: 'ok', ticket: { ...ticket, version: 1, lines: [] } as Ticket }
            : { opId: op.body.clientOpId, status: 'ok', ticket, addedLineIds: ['L1'], droppedNotes: DROPPED },
        );
        return { results };
      },
      async open() {
        throw new Error('beklenmedi');
      },
      async command() {
        throw new Error('beklenmedi');
      },
    } as unknown as SyncTransport;
    const events: SyncEvent[] = [];
    const flags = { offline: true };
    const engine = new SyncEngine({
      outbox: new Outbox(memoryDb()),
      transport,
      tokenFor: () => 'pss',
      isOffline: () => flags.offline,
      canTakeover: () => true,
      onTicket: () => undefined,
      onEvent: (e) => events.push(e),
      newId: () => crypto.randomUUID(),
      assignTempNumber: async () => 1,
      backoffBaseMs: 1,
    });
    // Kesikte açılan adisyona not yazılı ürün eklenir; bağlantı gelince kuyruk eşitlenir.
    const base = { terminalId: 'term', ticketId: 'T1', membershipId: 'm', staffName: 'Ayşe', createdAt: '2026-12-21T10:00:00.000Z', offline: true } as const;
    await engine.enqueue({ ...base, opId: crypto.randomUUID(), kind: 'OPEN', open: { id: 'T1', tempNumber: 1 } } as NewOutboxEntry);
    await engine.enqueue({ ...base, opId: crypto.randomUUID(), kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'tea', note: 'Az pişmiş' } } as NewOutboxEntry);
    flags.offline = false;
    await engine.drain();
    const sent = events.filter((e) => e.type === 'sent');
    expect(sent).toHaveLength(2);
    expect(sent[0]).not.toHaveProperty('droppedNotes');
    expect(sent[1]).toMatchObject({ type: 'sent', droppedNotes: DROPPED });
  });
});
