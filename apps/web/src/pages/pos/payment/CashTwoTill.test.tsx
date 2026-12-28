import { fireEvent, within, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ITEM_TOST } from '../offlineTestKit';
import { HUB_KEYS } from '../offline/hub/channel';
import { NAKIT, UCUNCU, ayir, bekleyeniAc, kartSahnesi, kes, kesinKayit, sahne, uyarilar } from '../twoTillTestKit';

it.each([false, true])('ikinci kasa çift dokunuşta bir kez tahsil eder ve para üstünü doğrulamadan fiş ile çekmeceye geçmez (bozuk yanıt: %s)', async wrongChange => {
  const s = await sahne({ ikinci: true, payButtons: [{ name: 'Hızlı nakit', steps: [
    { type: 'PAY', paymentMethodId: NAKIT }, { type: 'PRINT' }, { type: 'DRAWER' }, { type: 'GO', to: 'QUICK' },
  ] }] });
  try {
    const id = crypto.randomUUID();
    await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
    s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
    const second = s.ikinci!;
    const original = s.srv.fetchImpl;
    const devices: unknown[] = [];
    s.srv.fetchImpl = async (url, init) => {
      const path = new URL(String(url), 'http://test.local').pathname;
      if (path.endsWith('/pos/print/requests') || path.endsWith('/pos/drawer/payment')) {
        const body = JSON.parse(String(init?.body));
        devices.push({ type: body.kind ?? 'DRAWER', paymentId: body.paymentId, ticketId: body.ticketId });
        return Response.json(body.kind ? { status: 'PRINTED', clientRequestId: body.clientRequestId } : { type: 'DRAWER_OPEN', status: 'OK', ok: true });
      }
      const reply = await original(url, init);
      if (wrongChange && path.endsWith('/commands') && JSON.parse(String(init?.body)).type === 'PAY' && reply.ok) {
        const result = await reply.json();
        result.ticket.payments[0].change = 0;
        return Response.json(result);
      }
      return reply;
    };
    await bekleyeniAc(second, '₺60,00');
    fireEvent.click(await second.q.findByRole('button', { name: 'Ödeme ekranı' }));
    const key = await second.q.findByRole('button', { name: 'Hızlı nakit' });
    await waitFor(() => expect(key).toBeEnabled());
    fireEvent.click(key);
    const dialog = within(await second.q.findByRole('dialog', { name: 'Nakit ile ödeme' }, { timeout: 15000 }));
    fireEvent.change(dialog.getByLabelText('Alınan nakit'), { target: { value: '100' } });
    const confirm = dialog.getByRole('button', { name: /^Ödemeyi al/ });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    if (wrongChange) {
      await waitFor(() => expect(uyarilar(second).join(' ')).toMatch(/ödeme geçmişini kontrol edin/), { timeout: 8000 });
    } else {
      await waitFor(() => expect(devices).toHaveLength(2), { timeout: 8000 });
      expect(await second.q.findByLabelText('Verilecek para üstü', {}, { timeout: 3000 })).toHaveTextContent('40,00');
      fireEvent.click(second.q.getByRole('button', { name: /Yeni satış/ }));
      await waitFor(() => expect(second.q.queryByLabelText('Verilecek para üstü')).toBeNull());
    }
    expect(s.srv.paymentsByOp.size).toBe(1);
    const [payment] = [...s.srv.paymentsByOp.values()];
    expect(payment).toMatchObject({ amount: 6000, tendered: 10000, change: 4000 });
    expect(devices).toEqual(wrongChange ? [] : ['PAYMENT_RECEIPT', 'DRAWER'].map(type => ({ type, ticketId: id, paymentId: payment.id })));
    expect(s.kabuk.fisler).toHaveLength(0);
  } finally {
    s.bitir();
  }
}, 120000);

it.each([false, true])('ana kasada bekleyen işlem varsa ikinci kasa internet dönünce aynı hesaptan nakit almaz (özel: %s)', async custom => {
  const s = await kartSahnesi(custom ? [{ name: 'Hızlı nakit', steps: [{ type: 'PAY', paymentMethodId: NAKIT }] }] : undefined);
  const timeout = { timeout: 20000 };
  try {
    const id = crypto.randomUUID();
    await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
    s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
    const k = s.ikinci!;
    await bekleyeniAc(k, '₺60,00');
    await kes(s);
    await waitFor(() => expect(s.client.route).toBe('hub'), timeout);
    // Ana kasada hiç açılmayan hesap için üçüncü kasadan 20 TL alındı.
    expect(await ayir(s, id, UCUNCU, 2000, 6000)).toMatchObject({ result: 'accepted' });
    expect(await kesinKayit(s, id, UCUNCU, 2000, 6000)).toMatchObject({ result: 'accepted' });
    await waitFor(() => expect(s.client.mirror.hub?.unsettled?.some(op => op.ticketId === id)).toBe(true), timeout);
    expect(s.client.mirror.get(id)).toBeUndefined();
    s.ana.kapat();
    localStorage.removeItem(HUB_KEYS.state);
    s.srv.net.down = false;
    s.ileri(120_000);
    await waitFor(() => expect(s.client.snapshot().directCard).toBe(true), timeout);
    if (custom) fireEvent.click(await k.q.findByRole('button', { name: 'Ödeme ekranı' }));
    const key = await k.q.findByRole('button', { name: custom ? 'Hızlı nakit' : 'Nakit ile öde' });
    await waitFor(() => expect(key).toBeEnabled(), timeout);
    fireEvent.click(key);
    const dialog = await k.q.findByRole('dialog', { name: 'Nakit ile ödeme' }, timeout);
    fireEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
    await waitFor(() => expect(s.srv.paymentsByOp.size || uyarilar(k).join(' ').includes('ödeme geçmişini kontrol edin')).toBeTruthy(), timeout);
    expect(s.srv.paymentsByOp.size).toBe(0);
    expect(s.srv.tickets.get(id)?.paidTotal).toBe(0);
    expect(s.kabuk.fisler).toHaveLength(0);
  } finally { s.bitir(); }
}, 120000);
