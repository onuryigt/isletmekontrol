import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { accountSummary, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { marketPath, parsePrice, type MarketPricing } from './marketPricing';
import { PLATFORM_SESSION_KEY, type PlatformRole } from './platformApi';

const catalog: MarketPricing = {
  revision: 4, updatedAt: null, yearlyFreeMonths: 2, multiBranchUpTo: 9, vatPercent: 20,
  singleBranchMonthlyKurus: 99000, multiBranchMonthlyKurus: 79000, extraBranchMonthlyKurus: 59000,
  items: [
    { key: 'POS', label: 'Kasa', kind: 'module', category: 'Satış', description: 'Adisyon açın.', version: '1.0',
      status: 'available', requires: [], monthlyKurus: 29000, open: true },
    { key: 'QR', label: 'QR menü', kind: 'integration', category: 'Dijital', description: 'Ürünleri gösterin.', version: '1.0',
      status: 'pilot', requires: ['POS'], monthlyKurus: null, open: true },
    { key: 'DELIVERY', label: 'Paket', kind: 'integration', category: 'Sipariş', description: 'Sipariş alın.', version: '1.0',
      status: 'unverified', requires: ['POS'], monthlyKurus: null, open: true },
  ],
};

const billing = {
  revision: 3, updatedAt: null, source: 'missing', seller: null, checkoutOpen: true,
  payments: { provider: 'mock', enabled: true, testMode: true },
  invoices: { provider: 'mock', enabled: true, testMode: true },
  readiness: { legalDraft:true, terminal:'none', fiscal:'fake' },
  renewalMinutes: 5, jobsMinutes: 15,
};

function mount(role: PlatformRole, result: Route = { ...catalog, revision: 5 }) {
  return renderApp('/yonetim/market', { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    ['GET ' + marketPath]: catalog,
    'GET /platform/product-studio': { items:catalog.items.map(i=>({key:i.key,revision:0,publishedRevision:null,lastRun:null})) },
    ['GET ' + marketPath + '/billing']: billing,
    ['PUT ' + marketPath + '/billing']: { ...billing, checkoutOpen: false, revision: 4 },
    ['PUT ' + marketPath]: result,
  } }).api;
}
beforeEach(() => sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({
  token: 'test-session', expiresAt: new Date(Date.now() + 60000).toISOString(),
})));
afterEach(() => sessionStorage.clear());

it('teknik destek market verisini okuyamaz', async () => {
  const api = mount('SUPPORT');
  await screen.findByText('Bu sayfa için yetkiniz yok.');
  expect(api.find('GET', marketPath)).toHaveLength(0);
});

it('operasyon ekibi fiyatları görür ama değiştiremez', async () => {
  const api = mount('OPERATIONS');
  await screen.findByText('₺290,00');
  expect(api.find('GET', marketPath + '/billing')).toHaveLength(0);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.getByRole('combobox')).toBeDisabled();
});

it('fiyatı kuruşa çevirirken binlik ayırıcıları ve hatalı tutarları reddeder', () => {
  expect(parsePrice('100000,00')).toBe(10_000_000);
  expect(parsePrice('0.01')).toBe(1);
  for (const text of ['1.000', '1.234,50', '2,345', '0', '100000.01', '-1', '1e2', '']) expect(parsePrice(text)).toBeNull();
});

async function reviewPrice() {
  const input = await screen.findByLabelText('Kasa fiyatı');
  fireEvent.change(input, { target: { value: '354,8' } });
  fireEvent.click(screen.getByText('Değişiklikleri incele'));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText('₺290,00 → ₺354,80')).toBeVisible();
  const publish = dialog.getByText('Tarifeyi yayımla');
  expect(publish).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Değişiklik gerekçesi'), { target: { value: '  Yıllık tarife düzenlemesi  ' } });
  return publish;
}

it('arama, filtre, taslak, gerekçe ve onaydan sonra tüm tarife tek istekte yayımlanır', async () => {
  const api = mount('ADMIN');
  const search = await screen.findByLabelText('Ürün veya kategori ara');
  fireEvent.change(search, { target: { value: 'menu' } });
  expect(screen.queryByRole('article', { name: 'Kasa' })).toBeNull();
  fireEvent.click(screen.getByLabelText('QR menü yeni kurulum'));
  fireEvent.change(search, { target: { value: '' } });
  expect(within(screen.getByRole('article', { name: 'Paket' })).queryByRole('checkbox')).toBeNull();
  fireEvent.change(screen.getByLabelText('Tek şube'), { target: { value: '0,0' } });
  expect(screen.getByText('Değişiklikleri incele')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Tek şube'), { target: { value: '1050' } });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '0' } });
  const publish = await reviewPrice();
  expect(api.find('PUT', marketPath)).toHaveLength(0);
  fireEvent.click(publish);
  await screen.findByText(/Market güncellendi/);
  const req = api.find('PUT', marketPath)[0];
  expect(req.headers['X-Platform-Session']).toBe('test-session');
  expect(req.headers['X-Account-Id']).toBeUndefined();
  expect(req.body).toEqual({
    revision: 4, reason: 'Yıllık tarife düzenlemesi', yearlyFreeMonths: 0, singleBranchMonthlyKurus: 105000,
    multiBranchMonthlyKurus: 79000, extraBranchMonthlyKurus: 59000,
    items: [{ key: 'POS', open: true, monthlyKurus: 35480 }, { key: 'QR', open: false, monthlyKurus: null },
      { key: 'DELIVERY', open: true, monthlyKurus: null }],
  });
});

it('çakışmada taslağı saklar, üzerine yazmayı önler', async () => {
  const api = mount('ADMIN', reply(409, { message: 'Sürüm değişti.' }));
  fireEvent.click(await reviewPrice());
  await screen.findByText(/Taslak korunuyor/);
  expect(screen.getByLabelText('Kasa fiyatı')).toHaveValue('354,8');
  expect(screen.getByText('Değişiklikleri incele')).toBeDisabled();
  expect(api.find('PUT', marketPath)).toHaveLength(1);
});

it('yeni abonelikleri kapatmak için ayrı gerekçe, önizleme ve sürüm gerekir', async () => {
  const api = mount('ADMIN');
  fireEvent.click(await screen.findByText('Fatura ve satış ayarları'));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByLabelText('Yeni abonelik kabul et'));
  fireEvent.change(dialog.getByLabelText('Ayar değişikliği gerekçesi'), { target: { value: 'Ödeme bakımı başladı' } });
  fireEvent.click(dialog.getByText('Ayarları incele'));
  expect(dialog.getByText('Yeni abonelikler kapatılacak.')).toBeVisible();
  expect(api.find('PUT', marketPath + '/billing')).toHaveLength(0);
  fireEvent.click(dialog.getByText('Ayarları yayımla'));
  await screen.findByText('Fatura ve satış ayarları kaydedildi.');
  expect(api.find('PUT', marketPath + '/billing')[0].body).toEqual({
    revision: 3, checkoutOpen: false, reason: 'Ödeme bakımı başladı', seller: null,
  });
  expect(api.find('PUT', marketPath)).toHaveLength(0);
});

it('satıcı bilgileri eksik olduğunda yayımlamaz, tam bilgileri önizlemeden sonra gönderir', async () => {
  const api = mount('ADMIN');
  fireEvent.click(await screen.findByText('Fatura ve satış ayarları'));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByLabelText('Satıcı bilgilerini bu panelden yönet'));
  fireEvent.change(dialog.getByLabelText('Ayar değişikliği gerekçesi'), { target: { value: 'İlk fatura kurulumu' } });
  expect(dialog.getByText('Ayarları incele')).toBeDisabled();
  const fields = [
    [/Ticari unvan/, 'Deneme Ltd.'], [/VKN veya TCKN/, '1234567890'], [/Vergi dairesi/, 'Merkez'],
    [/Açık adres/, 'Örnek Sokak'], [/^İl\s/, 'Ankara'], [/İlçe/, 'Çankaya'], [/Fatura e-postası/, 'test@example.com'],
    [/Web sitesi/, 'https://example.com'],
  ] as const;
  for (const [pattern, value] of fields) fireEvent.change(dialog.getByLabelText(pattern), { target: { value } });
  fireEvent.click(dialog.getByText('Ayarları incele'));
  expect(dialog.getByText('Ticari unvan • Deneme Ltd.')).toBeVisible();
  fireEvent.click(dialog.getByText('Ayarları yayımla'));
  await screen.findByText('Fatura ve satış ayarları kaydedildi.');
  expect(api.find('PUT', marketPath + '/billing')[0].body.seller).toEqual({
    name: 'Deneme Ltd.', taxId: '1234567890', taxOffice: 'Merkez', city: 'Ankara', district: 'Çankaya',
    address: 'Örnek Sokak', website: 'https://example.com', email: 'test@example.com',
    phone: null, postalCode: null, mersisNo: null, tradeRegistryNo: null,
  });
});

it('abonelik satış iznini canlı doğrulamadan ve şube donanımından ayırır', async () => {
  mount('ADMIN');
  fireEvent.click(await screen.findByText(/Satış öncesi kontroller/));
  expect(screen.getByText(/KVKK aydınlatma metni taslak/)).toBeVisible();
  expect(screen.getByText(/Gerçek abonelik tahsilatı bağlı değil/)).toBeVisible();
  expect(screen.getByText(/Kart terminali · Entegre sürücü yok/)).toHaveTextContent('ÖKC · Simülasyon');
});

it('dosyalar her ürün için ayrıdır ve denememiş ürün onaylı görünmez', async ()=>{
  mount('ADMIN');
  expect(await screen.findAllByText('Test yapılmadı')).toHaveLength(3);
  for (const item of catalog.items)
    expect(screen.getByRole('button',{name:item.label+' dosyalarını aç'})).toBeEnabled();
});
