/**
 * Masadaki müşterinin telefonundan mutfağa ve ödemeye: kasa, mutfak ekranı ve
 * misafir telefonu üç ayrı cihaz. Misafirin siparişi garson onaylamadan mutfağa
 * gitmez; onaylanınca kasa, mutfak ve telefon aynı durumu gösterir. Masa
 * taşınınca hesap ve mutfak kartı birlikte taşınır, ödeme bir kez alınır.
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, noPendingLines, openTable, pair, sel, until, visible } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';

const QR_MENU = {
  published: true, orders: true, calls: true, gps: false, showRequestPrice: true, validateProductRequest: true, start: '00:00', end: '00:00',
  color: '#167461', theme: 'LIGHT', wifi: '', social: '', reviews: '', logo: '', cover: '', products: [],
};

/** İstasyon, mutfak ekranı ve QR menü; mutfak terminalini ve Masa 1'in menü bağlantısını döner. */
async function prepare(api, { businessId, branchId, ...owner }) {
  const station = await api.post('/pos/stations', { businessId, name: 'Mutfak' });
  await api.post('/pos/printers', { branchId, name: 'Mutfak ekranı', kind: 'KDS', connection: 'NONE', stationId: station.id });
  const profile = await api.post('/pos/terminal-profiles', { businessId, name: 'Mutfak', role: 'KDS' });
  const kitchen = await newTerminal({ ...owner, businessId, branchId }, 'Mutfak');
  await api.patch(`/pos/terminals/${kitchen.id}`, { profileId: profile.id });
  // Çağrılar yalnız bu ayarı açık terminallere düşer; varsayılanı kapalıdır.
  await api.put('/pos/settings', { businessId, settings: { askGuestCount: false, waiterCalls: true } });
  // QR menü ek modüldür, yeni hesapta kapalı gelir.
  await api.put('/modules/QR', { enabled: true });
  await api.post(`/pos/delivery/${branchId}/menu`, QR_MENU);
  const { links } = await api.get(`/pos/delivery/${branchId}`);
  return { kitchen, menuPath: `/menu#${links.find((l) => l.name === 'Masa 1').url.split('#')[1]}` };
}

export default {
  name: 'k',
  title: 'Müşteri telefonundan sipariş → garson onayı → mutfak → hazır → hesap iste → masa taşı → tek ödeme',
  timeoutMs: 200_000,
  async run(t) {
    const { owner, staff, terminals: [till] } = await seed();
    const { kitchen, menuPath } = await prepare(ownerApi(owner), owner);
    const ticket = async () => (await sql(
      `SELECT k.id, k.total, k.status, b.name AS "table" FROM pos_tickets k LEFT JOIN pos_tables b ON b.id = k.table_id WHERE k.branch_id = $1`, [owner.branchId]))[0];

    const { page: pos } = await t.newDevice('Kasa');
    await pair(pos, till.code);
    await enterPin(pos, staff.lead.name, staff.lead.pin);
    const { page: kds } = await t.newDevice('Mutfak');
    await pair(kds, kitchen.code);
    await kds.getByText('Mutfak ekranını aç').click();
    await visible(kds.getByText('Bekleyen sipariş yok.'), 10_000);
    const { page: guest } = await t.newDevice('Telefon', { contextOptions: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } });
    guest.on('dialog', (d) => void d.accept());
    const active = (n) => visible(kds.getByRole('button', { name: `Aktif (${n})` }), 20_000, `mutfakta ${n} bekleyen kart`);

    await openTable(pos, 'Masa 1');
    await addItem(pos, 'Tost');
    await until(() => noPendingLines(pos), { message: 'kalem gönderilmedi' });
    await pos.getByRole('button', { name: 'Adisyona ekle' }).click();
    await visible(kds.getByText('1 × Tost'), 20_000);
    await active(1);
    t.log('garsonun tostu mutfakta');

    await guest.goto(menuPath);
    await guest.getByRole('button', { name: 'Kahve · Sepete ekle' }).click();
    await visible(guest.getByText('Sepet toplamı · ₺60,00'), 10_000);
    await guest.getByRole('button', { name: 'Garson onayına gönder' }).click();
    await visible(guest.getByText('Siparişiniz garson onayı bekliyor.'), 10_000);
    const approve = pos.getByRole('button', { name: 'Onayla ve gönder' });
    await visible(approve, 20_000, 'kasada müşteri siparişi');
    assert.equal((await ticket()).total, 9_000, 'onaysız sipariş hesaba girmez');
    assert.equal(await kds.getByText('1 × Kahve').count(), 0, 'onaysız sipariş mutfağa gitmez');
    await approve.click();
    await visible(kds.getByText('1 × Kahve'), 20_000);
    await active(2);
    assert.equal((await ticket()).total, 15_000);
    t.log('müşterinin kahvesi onaydan sonra hesapta ve mutfakta: ₺150');

    // Yalnız kahvenin kartı hazır: müşteri görür, tost beklemede kalır.
    await kds.locator('.MuiPaper-root', { hasText: '1 × Kahve' }).last().getByRole('button', { name: 'Tümü hazır' }).click();
    await active(1);
    await visible(guest.getByText('Hazır', { exact: true }), 20_000, 'telefonda Hazır');
    t.log('kahve hazır, müşteri telefonunda görüyor');

    await guest.getByRole('button', { name: 'Hesap iste' }).click();
    await visible(guest.getByText('İsteğiniz iletildi.'), 10_000);
    const calls = pos.getByRole('complementary', { name: 'Servis çağrıları' });
    await visible(calls.getByText(/Masa 1/), 20_000, 'kasada hesap çağrısı');
    await calls.getByRole('button', { name: 'Yanıtla' }).click();
    await calls.waitFor({ state: 'hidden' });
    t.log('hesap çağrısı kasada görüldü ve yanıtlandı');

    await pos.getByRole('button', { name: 'Masa taşı' }).click();
    await pos.getByRole('dialog').getByRole('button', { name: /^Masa 1/ }).click();
    await pos.getByRole('dialog').getByRole('button', { name: /^Masa 7/ }).click();
    await pos.getByRole('dialog').getByRole('button', { name: 'Taşı', exact: true }).click();
    await until(async () => (await ticket()).table === 'Masa 7', { message: 'hesap Masa 7’ye taşınmadı' });
    await visible(kds.getByText(/Masa 7/).first(), 20_000, 'mutfak kartında yeni masa');
    t.log('hesap ve mutfak kartı Masa 7’de');

    await openTable(pos, 'Masa 7');
    await pos.getByRole('button', { name: /^Kredi kartı ile öde/ }).click();
    await visible(sel.paidDialog(pos), 20_000, 'Ödeme alındı');
    await visible(sel.paidDialog(pos).getByText(/₺150,00/), 5_000);
    const last = await ticket();
    assert.deepEqual([last.status, last.total], ['PAID', 15_000]);
    const payments = await sql(`SELECT amount FROM pos_ticket_payments WHERE ticket_id = $1 AND status = 'SUCCESS'`, [last.id]);
    assert.deepEqual(payments.map((p) => p.amount), [15_000], 'tek ödeme');
    t.log('₺150 tek ödemeyle kapandı');
  },
};
