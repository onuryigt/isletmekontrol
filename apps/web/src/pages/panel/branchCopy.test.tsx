import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, branch, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, type FakeRequest, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const path = `/branches/${BRANCH_ID}/copy`;
const row = { ...branch, city: 'İzmir', district: 'Bornova' };
const preview = {
  source: { id: BRANCH_ID, name: branch.name, businessId: BUSINESS_ID },
  copies: { areas: 2, tables: 24, stations: 1, prices: 18, channelPrices: 6 },
  shared: { stations: 3, profiles: 2 },
  scheduledPrices: 4,
  canCopy: { FLOOR: true, STATIONS: true, PRICES: true },
  capacity: { active: 1, limit: 5, full: false },
  members: [
    { membershipId: 'm1', name: 'Ayşe Yılmaz', roleName: 'Garson', canCopy: true, reason: null, message: null },
    { membershipId: 'm2', name: 'Can Demir', roleName: 'Muhasebe', canCopy: false, reason: 'ROLE_EXCEEDS', message: 'Kişinin yetkisi sizinkini aşıyor.' },
  ],
};
const result = {
  branch: { id: 'yeni', name: 'Moda' },
  copied: { areas: 2, tables: 24, stations: 1, routes: 9, prices: 18, channelPrices: 6 },
  shared: preview.shared,
  scheduledPrices: 0,
  stations: [{ from: 'Bar', id: 's', name: 'Bar (Moda)' }],
  members: { added: [{ membershipId: 'm1', name: 'Ayşe Yılmaz', roleName: 'Garson', pinRemoved: true }], skipped: [{ membershipId: 'm3', name: 'Efe', reason: 'INACTIVE', message: 'Kişi pasif.' }] },
};

function mount(extra: Record<string, Route> = {}) {
  return renderApp('/panel/subeler', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(ownerAccess()),
      'GET /branches': ({ query }: FakeRequest) => [query.has('summary') ? { ...row, lastSaleAt: null, nextPaymentAt: '2027-01-12T09:00:00Z' } : row],
      ['GET ' + path]: preview,
      ...extra,
    },
  }).api;
}
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: `${branch.name} şubesini kopyala` }));
  return screen.findByRole('dialog');
};

describe('şube kopyalama', () => {
  it('eski sunucuda düğme ve özet isteği çıkmaz', async () => {
    const api = mount({ 'GET /branches': [branch] });
    await screen.findByRole('button', { name: `${branch.name} düzenle` });
    expect(screen.queryByRole('button', { name: /kopyala/ })).toBeNull();
    expect(api.find('GET', '/branches').every((r) => !r.query.has('summary'))).toBe(true);
  });

  it('kartta son satışı, şehri ve bir kez sonraki ödemeyi gösterir', async () => {
    mount();
    expect(await screen.findByText('Son satış: Henüz satış yok')).toBeVisible();
    expect(screen.getByText(/Bornova, İzmir/)).toBeVisible();
    expect(screen.getAllByText(/Sonraki abonelik ödemesi/)).toHaveLength(1);
  });

  it('satış ya da abonelik görme yetkisi olmayana o satırlar çıkmaz', async () => {
    const api = mount({ 'GET /branches': [row] });
    await screen.findByText(/Bornova, İzmir/);
    await waitFor(() => expect(api.find('GET', '/branches').some((r) => r.query.has('summary'))).toBe(true));
    expect(screen.queryByText(/Son satış/)).toBeNull();
    expect(screen.queryByText(/Sonraki abonelik/)).toBeNull();
  });

  it('seçilen bölümleri ve kişileri gönderir, sonucu ve atlananları gösterir', async () => {
    const user = userEvent.setup();
    const api = mount({ ['POST ' + path]: reply(201, result) });
    const dialog = await open(user);
    expect(await within(dialog).findByText('Bölüm: 2 · Masa: 24')).toBeVisible();
    expect(within(dialog).getByText('İleri tarihli fiyat değişiklikleri taşınmaz: 4')).toBeVisible();
    expect(within(dialog).getByLabelText('Can Demir · Muhasebe')).toBeDisabled();
    expect(within(dialog).getByText('Kişinin yetkisi sizinkini aşıyor.')).toBeVisible();
    expect(within(dialog).queryByLabelText('Çalışma saatleri ve özel günler')).toBeNull();
    expect(within(dialog).getByText(/çalışma saatleri ve paket servis ayarları taşınmaz/)).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Şubeyi aç' }));
    expect(within(dialog).getByText('Şube adını yazın.')).toBeVisible();
    expect(api.find('POST', path)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText('Şube adı'), 'Moda');
    await user.click(within(dialog).getByLabelText('Şube fiyatları'));
    expect(within(dialog).queryByText(/İleri tarihli/)).toBeNull();
    await user.click(within(dialog).getByLabelText('Ayşe Yılmaz · Garson'));
    await user.click(within(dialog).getByRole('button', { name: 'Şubeyi aç' }));
    expect(await screen.findByText('Moda şubesi açıldı')).toBeVisible();
    expect(api.find('POST', path)[0].body).toEqual({ name: 'Moda', geofenceRadiusM: branch.geofenceRadiusM ?? 100, parts: ['FLOOR', 'STATIONS'], memberIds: ['m1'] });
    expect(screen.getByText('Bar yeni şubede "Bar (Moda)" adını aldı.')).toBeVisible();
    expect(screen.getByText(/Ayşe Yılmaz adlı kişinin satış ekranı PIN'i kaldırıldı/)).toBeVisible();
    expect(screen.getByText('Efe: Kişi pasif.')).toBeVisible();
  });

  it('yeni sunucuda çalışma saati, fiş tasarımı ve paket servis bölümleri de seçilir; atlanan tasarım söylenir', async () => {
    const user = userEvent.setup();
    const extra = { workingDays: 7, specialDays: 2, receipts: 3, deliveryZones: 4, deliverySettings: 1 };
    const api = mount({
      ['GET ' + path]: { ...preview, copies: { ...preview.copies, ...extra }, canCopy: { ...preview.canCopy, HOURS: false, RECEIPTS: true, DELIVERY: true } },
      ['POST ' + path]: reply(201, { ...result, copied: { ...result.copied, receipts: 2, receiptsSkipped: 1, deliveryZones: 4, deliverySettings: 1 } }),
    });
    const dialog = await open(user);
    expect(await within(dialog).findByLabelText('Çalışma saatleri ve özel günler')).toBeDisabled();
    expect(within(dialog).getByText('Bunu taşımak için şubeyi düzenleme yetkisi gerekir.')).toBeVisible();
    expect(within(dialog).getByText('Tasarım: 3')).toBeVisible();
    expect(within(dialog).getByText('Teslimat bölgesi: 4')).toBeVisible();
    expect(within(dialog).getByText(/^Yazıcılar, kasalar, cihazlar, kuryeler, platform bağlantıları ve QR menü taşınmaz/)).toBeVisible();
    await user.type(within(dialog).getByLabelText('Şube adı'), 'Moda');
    await user.click(within(dialog).getByRole('button', { name: 'Şubeyi aç' }));
    expect(await screen.findByText('Moda şubesi açıldı')).toBeVisible();
    expect(api.find('POST', path)[0].body).toMatchObject({ parts: ['FLOOR', 'STATIONS', 'PRICES', 'RECEIPTS', 'DELIVERY'] });
    expect(screen.getByText('Tasarım: 2')).toBeVisible();
    expect(screen.getByText('İstasyonu taşınmadığı için atlanan tasarım: 1')).toBeVisible();
  });

  it('yazıcı ve cihazları da taşır; adresi yazılacak yazıcıyı ve eşleştirmeyi söyler', async () => {
    const user = userEvent.setup();
    const extra = { printers: 3, terminals: 2, drawers: 1 };
    const owner = ownerAccess();
    const api = mount({
      ...signedInRoutes({ ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { ...owner.modules, POS: true } } as typeof owner),
      'GET /branches': [row],
      ['GET ' + path]: { ...preview, copies: { ...preview.copies, ...extra }, canCopy: { ...preview.canCopy, DEVICES: true } },
      ['POST ' + path]: reply(201, { ...result, copied: { ...result.copied, ...extra, printersWithoutAddress: 2 } }),
    });
    const dialog = await open(user);
    expect(await within(dialog).findByText('Yazıcı: 3 · Kasa: 1 · Cihaz: 2')).toBeVisible();
    expect(within(dialog).getByText(/ağ yazıcılarının adresini yazar, cihazları eşleştirirsiniz/)).toBeVisible();
    await user.type(within(dialog).getByLabelText('Şube adı'), 'Moda');
    await user.click(within(dialog).getByRole('button', { name: 'Şubeyi aç' }));
    expect(await screen.findByText(/^Adresi yazılacak ağ yazıcısı: 2/)).toBeVisible();
    expect(api.find('POST', path)[0].body).toMatchObject({ parts: ['FLOOR', 'STATIONS', 'PRICES', 'DEVICES'] });
    expect(screen.getByRole('link', { name: 'Cihazları eşleştir' })).toHaveAttribute('href', '/panel/satis-ekrani/terminaller');
  });

  it('yetkisiz bölümü göndermez; şube sınırı doluysa kaydettirmez', async () => {
    const user = userEvent.setup();
    mount({ ['GET ' + path]: { ...preview, canCopy: { FLOOR: false, STATIONS: true, PRICES: true }, capacity: { active: 5, limit: 5, full: true } } });
    const dialog = await open(user);
    expect(await within(dialog).findByText(/Şube sınırı dolu \(5\/5\)/)).toBeVisible();
    expect(within(dialog).getByLabelText('Salon bölümleri ve masalar')).toBeDisabled();
    expect(within(dialog).getByLabelText('Salon bölümleri ve masalar')).not.toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Şubeyi aç' })).toBeDisabled();
  });

  it('yanıt kaybolup ad dolu dönerse şubenin açılmış olabileceğini söyler', async () => {
    const user = userEvent.setup();
    let n = 0;
    mount({ ['POST ' + path]: () => (n++ ? reply(409, { code: 'BRANCH_NAME_TAKEN', message: 'Bu adla açık şube var.' }) : reply(502, { message: 'Sunucu yanıt vermedi.' })) });
    const dialog = await open(user);
    await user.type(await within(dialog).findByLabelText('Şube adı'), 'Moda');
    await user.click(within(dialog).getByRole('button', { name: 'Şubeyi aç' }));
    expect(await within(dialog).findByText(/Yanıt alınamadı, şube açılmış olabilir/)).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Şubeyi aç' }));
    expect(await within(dialog).findByText(/Önceki denemeniz şubeyi açmış olabilir/)).toBeVisible();
  });

  it('PIN sırası doluysa aynı isteği yeniden gönderir', async () => {
    const user = userEvent.setup();
    let n = 0;
    const api = mount({ ['POST ' + path]: () => (n++ ? reply(201, result) : reply(409, { code: 'POS_PIN_BUSY', message: 'Biraz sonra yeniden deneyin.' })) });
    const dialog = await open(user);
    await user.type(await within(dialog).findByLabelText('Şube adı'), 'Moda');
    await user.click(within(dialog).getByRole('button', { name: 'Şubeyi aç' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Tekrar dene' }));
    expect(await screen.findByText('Moda şubesi açıldı')).toBeVisible();
    expect(api.find('POST', path)[1].body).toEqual(api.find('POST', path)[0].body);
  });
});
