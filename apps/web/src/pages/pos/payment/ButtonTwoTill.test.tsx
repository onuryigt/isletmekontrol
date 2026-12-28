import { fireEvent, within, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { HubLink } from '../offline/hub/link';
import { createPosDb } from '../offline/idb';
import { PrintReviews } from '../offline/printReview';
import { ITEM_TOST } from '../offlineTestKit';
import { ANA, IKINCI, KART, bekle, bekleyeniAc, kes, nakitAl, odemeler, sahne, uyarilar } from '../twoTillTestKit';

it.each([false, true])('özel kart düğmesi, çift dokunuş ve yanıt kaybı iki kasada ikinci tahsilat oluşturmaz (sunucu kaydetti: %s)', async saved => {
  const status = vi.spyOn(HubLink.prototype, 'snapshot');
  const s = await sahne({ ikinci: true, payButtons: [{ name: 'Banka kartı', steps: [{ type: 'PAY', paymentMethodId: KART }] }] });
  const db = createPosDb(s.ana.depo);
  try {
    const id = crypto.randomUUID();
    await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
    s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
    const second = s.ikinci!;
    await bekleyeniAc(second, '₺60,00');
    // Bu senaryoda iki kasa bağlı. İlk yayın gelmeden bağlantıyı hazır varsayma.
    await waitFor(() => {
      const client = status.mock.contexts.find((h): h is HubLink => h instanceof HubLink && h.role === 'client');
      expect(client?.onlineHoldReady).toBe(true);
    }, { timeout: 20_000 });
    fireEvent.click(await second.q.findByRole('button', { name: 'Ödeme ekranı' }));
    const key = await second.q.findByRole('button', { name: 'Banka kartı' });
    await waitFor(() => expect(key).toBeEnabled());
    fireEvent.click(key);
    const dialog = await second.q.findByRole('dialog', { name: 'Kredi kartı ile ödeme' }, { timeout: 15000 });
    const rows = new PrintReviews(db, v => v);
    // Onay penceresi açıldığı anda ayırma zaten kalıcı olmalı.
    const [hold] = await rows.interrupted(ANA);
    expect(hold).toMatchObject({ ticketId: id, originTerminalId: IKINCI, amount: 6000 });
    const original = s.srv.fetchImpl;
    const keys = new Set<string>();
    s.srv.fetchImpl = async (url, init) => {
      if (String(init?.body).includes('"PAY"')) {
        keys.add(JSON.parse(String(init!.body)).clientOpId);
        if (saved) await original(url, init);
        throw new TypeError('Yanıt kayboldu');
      }
      return original(url, init);
    };
    const confirm = within(dialog).getByRole('button', { name: /Cihazda onaylandı/ });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect([...keys]).toEqual([hold.opId]), { timeout: 30000 });
    if (saved) {
      await waitFor(async () => expect(await rows.interrupted(ANA)).toEqual([]), { timeout: 30000 });
      expect([...keys]).toEqual([hold.opId]);
      expect([...s.srv.paymentsByOp.keys()]).toEqual([hold.opId]);
      expect(s.srv.tickets.get(id)?.paidTotal).toBe(6000);
      expect(s.srv.tickets.get(id)?.payments).toHaveLength(1);
      expect(s.kabuk.fisler).toHaveLength(0);
      return;
    }
    await waitFor(async () => expect(await rows.interrupted(ANA)).toMatchObject([
      { opId: hold.opId, external: 'CHARGED' },
    ]), { timeout: 15000 });
    await bekleyeniAc(s.ana, '₺60,00');
    await kes(s);
    await nakitAl(s.ana);
    await waitFor(() => expect(uyarilar(s.ana).join(' ')).toMatch(/kontrol|belirsiz|doğrula/i));
    await bekle(500);
    expect(await odemeler(s.ana, id)).toEqual([]);
    expect(s.srv.paymentsByOp.size).toBe(0);
    expect([...keys]).toEqual([hold.opId]);
  } finally {
    status.mockRestore();
    db.close();
    s.bitir();
  }
}, 120000);
