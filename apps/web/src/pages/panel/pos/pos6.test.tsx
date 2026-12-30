import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { templateSchema } from '../../../lib/printRender/receipt-blocks';
import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { POS6_PATHS } from '../../pos/pos6Routes';

function panel(path: string, routes: Record<string, unknown>) {
  const owner = ownerAccess();
  const access = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
  return renderApp(path, {
    accountId: ACCOUNT_ID, token: 'deneme', routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Deneme' }],
      'GET /pos/printers': [{ id: 'p', name: 'Kasa', kind: 'PRINTER', columns: 42 }],
      'GET /pos/stations': { stations: [] },
      ...routes,
    }
  });
}

function receiptOptions(kind: 'KITCHEN' | 'BILL', type: 'ITEMS' | 'TOTALS', initial: Record<string, string | boolean> = {}) {
  const schema = templateSchema(kind);
  const blocks = schema.defaults.filter(b => b.type === type).map(b => ({ ...b, options: { ...b.options, ...initial } }));
  const saved = vi.fn(() => ({ ok: true }));
  const preview = vi.fn(() => ({ text: 'Örnek çıktı' }));
  panel(POS6_PATHS.templates + '/t', {
    'GET /pos/receipt-templates/t': { id: 't', businessId: BUSINESS_ID, version: 7, name: 'Adisyon', kind, blocks, stationIds: [] },
    'GET /pos/receipt-templates/t/versions': { versions: [] },
    'GET /pos/receipt-templates/schema': schema,
    'POST /pos/receipt-templates/preview': preview,
    'PUT /pos/receipt-templates/t': saved,
  });
  return async (options: Record<string, string | boolean>) => {
    const expected = [{ ...blocks[0], options: { ...blocks[0].options, ...options } }];
    await waitFor(() => expect(preview).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ kind, blocks: expected }) })));
    fireEvent.click(screen.getByText('Kaydet'));
    await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ version: 7, blocks: expected }) })));
  };
}

it('mutfak fişi ikinci dili listeden seçer ve aynı ürünleri toplama seçimiyle kaydeder', async () => {
  const check = receiptOptions('KITCHEN', 'ITEMS');
  fireEvent.click(await screen.findByText('Biçim ve alanlar'));
  const language = () => screen.getByRole('combobox', { name: 'Ürün adının ikinci dili' });
  expect(language()).toHaveTextContent('Kapalı');
  fireEvent.mouseDown(language());
  fireEvent.click(await screen.findByRole('option', { name: 'Almanca' }));
  await waitFor(() => expect(language()).toHaveTextContent('Almanca'));
  fireEvent.click(screen.getByLabelText('Aynı ürünleri topla'));
  await check({ secondLanguage: 'de', mergeSame: true });
});

it('mutfak fişi kayıtlı ikinci dili kapatırken diğer seçimi korur', async () => {
  const check = receiptOptions('KITCHEN', 'ITEMS', { secondLanguage: 'fr', mergeSame: true });
  fireEvent.click(await screen.findByText('Biçim ve alanlar'));
  const language = screen.getByRole('combobox', { name: 'Ürün adının ikinci dili' });
  expect(language).toHaveTextContent('Fransızca');
  fireEvent.mouseDown(language);
  fireEvent.click(await screen.findByRole('option', { name: 'Kapalı' }));
  expect(language).toHaveTextContent('Kapalı');
  await check({ secondLanguage: '', mergeSame: true });
});

it('hesap fişi bahşiş ve kişi başı tutar koşullarını açıklar ve iki seçimi birlikte saklar', async () => {
  const check = receiptOptions('BILL', 'TOTALS');
  fireEvent.click(await screen.findByText('Biçim ve alanlar'));
  expect(screen.getByLabelText('Bahşiş önerisi yaz')).toHaveAccessibleDescription(/Yalnız ödeme alınmadan/);
  expect(screen.getByLabelText('Kişi başı tutarı yaz')).toHaveAccessibleDescription(/Kişi sayısı 2 ve üstü/);
  fireEvent.click(screen.getByLabelText('Bahşiş önerisi yaz'));
  fireEvent.click(screen.getByLabelText('Kişi başı tutarı yaz'));
  await check({ tipSuggestions: true, perPerson: true });
});

it('şablon bloğu kapatılınca ön izleme aynı taslağı alır, kaydet sürümle gider', async () => {
  const block = { type: 'TITLE', enabled: true, options: {}, align: 'left', font: 'A', size: 12, spaceAfter: 'NONE' };
  const saved = vi.fn(() => ({ ok: true }));
  panel(POS6_PATHS.templates + '/t', {
    'GET /pos/receipt-templates/t': { id: 't', businessId: BUSINESS_ID, version: 7, name: 'Adisyon', kind: 'BILL', blocks: [block] },
    'GET /pos/receipt-templates/t/versions': { versions: [] },
    'GET /pos/receipt-templates/schema': { blocks: [{ type: 'TITLE', label: 'Başlık', options: [] }], defaults: [block] },
    'POST /pos/receipt-templates/preview': ({ body }: FakeRequest) => ({ text: (body as { blocks: typeof block[] }).blocks[0].enabled ? 'Başlıklı fiş' : 'Başlıksız fiş' }),
    'PUT /pos/receipt-templates/t': saved,
  });
  expect(await screen.findByText('Başlıklı fiş')).toBeVisible();
  fireEvent.click(screen.getByLabelText('Başlık'));
  expect(screen.getByText('Kaydedilmemiş değişiklikler')).toBeVisible();
  expect(await screen.findByText('Başlıksız fiş')).toBeVisible();
  fireEvent.click(screen.getByText('Kaydet'));
  await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ version: 7, blocks: [{ ...block, enabled: false }] }) })));
});

it('şablonda serbest adres ve yerel yazı tipi canlı ön izlemeye yansır', async () => {
  const block = { type: 'BUSINESS_INFO', enabled: true, options: { addressText: '' }, align: 'left', font: 'A', size: 12, spaceAfter: 'NONE' };
  panel(POS6_PATHS.templates + '/t', {
    'GET /pos/receipt-templates/t': { id: 't', businessId: BUSINESS_ID, name: 'Adisyon', kind: 'BILL', blocks: [block] },
    'GET /pos/receipt-templates/t/versions': { versions: [] },
    'GET /pos/receipt-templates/schema': { blocks: [{ type: block.type, label: 'İşletme', options: [{ key: 'addressText', label: 'Adres metni', type: 'text' }] }] },
    'POST /pos/receipt-templates/preview': ({ body }: FakeRequest) => {
      const draft = (body as { blocks: typeof block[] }).blocks[0];
      return { text: draft.options.addressText, document: { lines: [{ family: draft.font }] } };
    },
  });
  fireEvent.click(await screen.findByText('Biçim ve alanlar'));
  fireEvent.change(screen.getByLabelText('Adres metni'), { target: { value: 'Örnek sokak' } });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Yazı tipi' }));
  for (const name of ['Roboto', 'Roboto Mono', 'Open Sans', 'Merriweather']) expect(screen.getByRole('option', { name })).toBeVisible();
  fireEvent.click(screen.getByRole('option', { name: 'Open Sans' }));
  await waitFor(() => expect(screen.getByText('Örnek sokak').style.fontFamily).toContain('Open Sans'));
  expect(screen.getByText(/Termal baskı/)).toBeVisible();
});

it('kuyrukta hata kodunu ve fişi gösterir, seçilen işi yeniden dener', async () => {
  const retry = vi.fn(() => ({ ok: true }));
  const job = { id: 'is', revision: 'r1', kind: 'KITCHEN', printerName: 'Kasa', printerId: 'p',
    status: 'FAILED', attempts: 1, maxAttempts: 3, errorCode: 'PAPER_OUT' };
  panel(POS6_PATHS.printQueue, {
    'GET /pos/print-jobs': { items: [job] },
    'GET /pos/print-jobs/is': { ...job, content: 'Masa 3 · Çorba' },
    'POST /pos/print-jobs/is/retry': retry,
  });
  fireEvent.click(await screen.findByText('Fişi göster'));
  expect(screen.getByText(/PAPER_OUT/)).toBeVisible();
  expect(await screen.findByText('Masa 3 · Çorba')).toBeVisible();
  fireEvent.click(screen.getByText('Yeniden dene'));
  const confirm = await screen.findByRole('button', { name: 'Yeniden kuyruğa al' });
  expect(confirm).toBeDisabled();
  expect(retry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Mutfakla doğruladım/ }));
  fireEvent.click(confirm);
  await waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
  expect(retry).toHaveBeenCalledWith(expect.objectContaining({ body: { expectedRevision: 'r1' } }));
});

it('numaratör KDS gereksinimini ve hızlı satış uyarısını ayar bağlantısıyla gösterir', async () => {
  panel(POS6_PATHS.boards, {
    'GET /pos/order-boards': { boards: [], hasKds: false, warnings: [{ message: 'Hızlı satış kapalı.' }] },
  });
  expect(await screen.findByText('bir mutfak ekranı ekleyin')).toHaveAttribute('href', POS6_PATHS.printers);
  fireEvent.change(screen.getByLabelText('Ekran adı'), { target: { value: 'TV' } });
  expect(screen.getByText('Kaydet')).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Yazdırma ayarları' })).toHaveAttribute('href', POS6_PATHS.printSettings);
});

it('cihaz adı boşken kaydetmez, adı girilince seçili şubeye deneme yazıcısı ekler', async () => {
  const create = vi.fn(() => ({ id: 'p' }));
  panel(POS6_PATHS.printers, { 'GET /pos/terminals': [], 'GET /pos/printers': [], 'POST /pos/printers': create });
  const save = await screen.findByText('Oluştur');
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Cihaz adı/), { target: { value: 'Deneme yazıcısı' } });
  fireEvent.click(save);
  expect(await screen.findByText('Yazıcı oluşturuldu.')).toBeVisible();
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ branchId: BRANCH_ID, columns: 42, name: 'Deneme yazıcısı' }) }));
});

it('yazdırma kuralı kaydedilmeden şube, kanal ve kopya bilgileriyle denenir', async () => {
  const rule = { id: 'r', event: 'NEW_COVER', channels: [], target: 'STATIONS', copies: 2, enabled: true };
  const preview = vi.fn(() => ({ summary: 'Kuver · 2 kopya' }));
  panel(POS6_PATHS.printSettings, {
    'GET /pos/print-settings': { values: { callNumberMode: 'TICKET', courseNames: ['Çorba'] }, warnings: [], presets: [], events: [{ key: 'NEW_COVER', label: 'Kuver' }], targets: [{ key: 'STATIONS', label: 'İstasyonlar' }], rules: [rule] },
    ['GET /pos/branch-info/' + BRANCH_ID]: { wifi: [] },
    'POST /pos/print-settings/preview-rule': preview,
  });
  fireEvent.click(await screen.findByText('Bu kural ne basar?'));
  expect(await screen.findByText('Kuver · 2 kopya')).toBeVisible();
  expect(preview).toHaveBeenCalledWith(expect.objectContaining({ body: { businessId: BUSINESS_ID, branchId: BRANCH_ID, channel: 'DINE_IN', event: 'NEW_COVER', rules: [rule] } }));
});

it.each([
  ['stations', 'Hazır istasyonlar'],
  ['callButtons', 'Kablosuz düğme'],
  ['kitchenReport', 'Ort. hazırlama (sn)'],
  ['drawerLog', 'Satışsız açılış · 3'],
  ['labels', 'Barkod ve fiyat etiketleri'],
  ['displays', 'Satış terminaline bağla'],
  ['templates', 'Yeni şablon'],
] as const)('%s sayfası şube verilerini yükler', async (key, title) => {
  panel(POS6_PATHS[key], {
    'GET /pos/receipt-templates': { kinds: [{ kind: 'REPORT', label: 'Rapor', templates: [] }] },
    'GET /pos/customer-displays': { displays: [], sources: [] },
    'GET /pos/slides': { slides: [] },
    'GET /pos/labels/changed': { size: 'A4', items: [] },
    'GET /pos/menu': { items: [], categories: [] },
    'GET /pos/routes': { items: [], categories: [] },
    'GET /pos/stations/suggestions': { categories: [] },
    'GET /pos/floor-plan': { areas: [] },
    'GET /pos/call-buttons': { buttons: [] },
    'GET /pos/kitchen/report': { products: [], stations: [] },
    'GET /pos/waiter-calls/report': { total: { count: 0, answered: 0, avgResponseMs: null }, byKind: [] },
    'GET /pos/drawer/log': { items: [], summary: { noSaleOpened: 3 } },
  });
  expect((await screen.findAllByText(title))[0]).toBeVisible();
  if (key === 'displays') {
    expect(screen.getByText('Slayt için dosya veya ürün kartı seçin.')).toBeVisible();
    expect(screen.getByText('Eski kiosk görselleri')).toHaveAttribute('href', '/panel/satis-ekrani/paket/menu#kiosk');
  }
});

it('mutfak raporu: seçilen günler iki sorguya ve Excel dosyasına gider, 92 günü aşan dönem sorulmaz', async () => {
  const report = vi.fn(() => ({ products: [{ name: 'Kebap', count: 4, avgPrepSec: 610, maxPrepSec: 900, late: 1 }], stations: [], total: { count: 4, avgPrepSec: 610, late: 1 } }));
  const calls = vi.fn(() => ({ total: { count: 0, answered: 0, avgResponseMs: null }, byKind: [] }));
  const file = vi.fn(() => 'dosya');
  panel(POS6_PATHS.kitchenReport + '?bas=2026-12-01&bit=2026-12-10', { 'GET /pos/kitchen/report': report, 'GET /pos/waiter-calls/report': calls, 'GET /pos/kitchen/report/export': file });
  expect(await screen.findByText('Kebap')).toBeVisible();
  const asked = (fn: typeof report | typeof calls | typeof file) => Object.fromEntries((fn.mock.calls.at(-1) as unknown as [{ query: URLSearchParams }])[0].query);
  const range = { branchId: BRANCH_ID, from: '2026-12-01', to: '2026-12-10' };
  expect(asked(report)).toEqual(range);
  expect(asked(calls)).toEqual(range);
  expect(screen.queryByRole('button', { name: 'CSV' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Excel' }));
  await waitFor(() => expect(asked(file)).toEqual({ ...range, format: 'xlsx' }));
  const before = report.mock.calls.length;
  fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-01-01' } });
  expect(await screen.findByText('En fazla 92 gün seçin.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled();
  expect(report.mock.calls).toHaveLength(before);
});

it('mutfak raporu: gece yarısından sonra kapanan şubede "Bugün" sunucunun bildirdiği iş günüdür', async () => {
  const report = vi.fn(() => ({ products: [], stations: [], today: '2026-11-30' }));
  panel(POS6_PATHS.kitchenReport, { 'GET /pos/kitchen/report': report, 'GET /pos/waiter-calls/report': { total: { count: 0, answered: 0, avgResponseMs: null }, byKind: [] } });
  await waitFor(() => expect(screen.getByLabelText('Bitiş')).toHaveValue('2026-11-30'));
  expect(screen.getByLabelText('Başlangıç')).toHaveValue('2026-11-24');
  fireEvent.click(screen.getByRole('button', { name: 'Bugün' }));
  await waitFor(() => expect((report.mock.calls.at(-1) as unknown as [{ query: URLSearchParams }])[0].query.get('from')).toBe('2026-11-30'));
});

it('E·P-04/16,17,24–32 · numaratörde sıra, tema, ad uyarısı ve yetkili bağlantı', async () => {
  const board = { readyMinutes: 5, channels: [], stationIds: [], active: true, sound: true };
  const link = vi.fn(() => ({ path: '/numarator/deneme', qr: 'data:image/png;base64,AA==' }));
  panel(POS6_PATHS.boards, {
    'GET /pos/order-boards': { hasKds: true, warnings: [], boards: [
      { ...board, id: 'z', name: 'Zemin', theme: 'LIGHT', active: false },
      { ...board, id: 'a', name: 'Asma', theme: 'DARK' },
    ] },
    'POST /pos/order-boards/a/link': link,
  });
  expect(await screen.findByText('Ekran adı zorunludur.')).toBeVisible();
  // Ekran adları listede kalın yazılır; görünüm düzenleyicisindeki "Zemin" renk alanıyla karışmasın.
  await screen.findByText('Zemin', { selector: 'strong' });
  const first = () => screen.getAllByText(/^(Zemin|Asma)$/, { selector: 'strong' })[0].textContent;
  expect(first()).toBe('Asma');
  fireEvent.click(screen.getByRole('button', { name: /Ad ↑/ }));
  expect(first()).toBe('Zemin');
  fireEvent.click(screen.getByRole('button', { name: 'Tema' }));
  expect(first()).toBe('Zemin');
  fireEvent.click(screen.getByRole('button', { name: 'Aktif' }));
  fireEvent.click(screen.getByRole('button', { name: /Aktif ↑/ }));
  expect(first()).toBe('Asma');
  fireEvent.click(screen.getAllByText('Düzenle')[0]);
  for (const theme of ['Koyu', 'Mavi ve turuncu', 'Sıcak']) {
    const choice = screen.getByRole('button', { name: theme });
    expect(choice.querySelectorAll('span.MuiBox-root')).toHaveLength(2);
    fireEvent.click(choice);
    expect(choice).toHaveAttribute('aria-pressed', 'true');
  }
  fireEvent.click(screen.getByText('TV bağlantısını oku'));
  expect(await screen.findByText('Yeni sekmede aç')).toHaveAttribute('href', '/numarator/deneme');
  const copy = vi.fn().mockResolvedValue(undefined);
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  try {
    fireEvent.click(screen.getByText('Bağlantıyı kopyala'));
    expect(copy).toHaveBeenCalledWith(location.origin + '/numarator/deneme');
    await screen.findByText('Bağlantı kopyalandı.');
  } finally {
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('terminal yazıcısı, ayrı baskı köprüsü ve ödeme tetiklemesi şube kimliğiyle kaydedilir', async () => {
  const put = vi.fn(() => ({}));
  panel(POS6_PATHS.printers, {
    'GET /pos/terminals': [],
    'GET /pos/printer-terminals': [
      { id: 't', name: 'Tezgâh', paymentDrawerEnabled: true, bridgeTerminalId: 'pos' },
      { id: 'pos', name: 'Ödeme' }, { id: 'b', name: 'Baskı' },
    ],
    'GET /pos/printers': [{ id: 'p', kind: 'PRINTER', name: 'Termal', copies: 2, connection: 'USB' }],
    'PUT /pos/printer-terminals/t': put,
  });
  fireEvent.blur(await screen.findByLabelText(/Cihaz adı/));
  expect(screen.getByText('Cihaz adı zorunludur.')).toBeVisible();
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Varsayılan fiş yazıcısı' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Termal' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Yazdırma köprüsü' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Baskı' }));
  expect(screen.getByText('Tezgâh → Termal ×2')).toBeVisible();
  fireEvent.click(screen.getByLabelText(/Ödeme yöntemi izin/));
  fireEvent.click(screen.getByText('Terminal tercihlerini kaydet'));
  await waitFor(() => expect(put).toHaveBeenCalledWith(expect.objectContaining({ body: {
    branchId: BRANCH_ID, printBridgeId: 'b', billPrinterId: 'p', paymentDrawerEnabled: false,
  } })));
});

it('cihazın etiket yazıcısı ve mutfak cihazının açılış ekranı seçilir; eski sunucuda alanlar çıkmaz', async () => {
  const put = vi.fn(() => ({}));
  const printers = [
    { id: 'p', kind: 'PRINTER', name: 'Termal', copies: 1, connection: 'USB' },
    { id: 'e', kind: 'PRINTER', deviceType: 'LABEL', name: 'Reyon etiketi', copies: 1, connection: 'USB' },
    { id: 'k', kind: 'KDS', name: 'Sıcak ekranı', copies: 1, connection: 'NONE' },
  ];
  const t = { id: 't', paymentDrawerEnabled: true, billPrinterId: null, printBridgeId: null };
  const open = (rows: object[]) => panel(POS6_PATHS.printers, {
    'GET /pos/terminals': [], 'GET /pos/printer-terminals': rows, 'GET /pos/printers': printers, 'PUT /pos/printer-terminals/t': put,
  });
  const pick = async (label: string, option: string) => {
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: label }));
    fireEvent.click(await screen.findByRole('option', { name: option }));
  };
  const last = () => (put.mock.lastCall as unknown as [{ body: object }])[0].body;
  let view = open([{ ...t, name: 'Tezgâh', labelPrinterId: null, kitchenScreenId: null, kitchen: false }]);
  await pick('Etiket yazıcısı', 'Reyon etiketi');
  expect(screen.queryByRole('combobox', { name: 'Açılış ekranı' })).toBeNull();
  fireEvent.click(screen.getByText('Terminal tercihlerini kaydet'));
  await waitFor(() => expect(last()).toMatchObject({ labelPrinterId: 'e', kitchenScreenId: null }));
  view.unmount();
  view = open([{ ...t, name: 'Mutfak', labelPrinterId: null, kitchenScreenId: null, kitchen: true }]);
  await pick('Açılış ekranı', 'Sıcak ekranı');
  expect(screen.queryByRole('combobox', { name: 'Etiket yazıcısı' })).toBeNull();
  fireEvent.click(screen.getByText('Terminal tercihlerini kaydet'));
  await waitFor(() => expect(last()).toMatchObject({ kitchenScreenId: 'k' }));
  view.unmount();
  open([{ ...t, name: 'Tezgâh' }]);
  await pick('Varsayılan fiş yazıcısı', 'Termal');
  expect(screen.queryByRole('combobox', { name: 'Etiket yazıcısı' })).toBeNull();
  fireEvent.click(screen.getByText('Terminal tercihlerini kaydet'));
  await waitFor(() => expect(last()).toEqual({ branchId: BRANCH_ID, billPrinterId: 'p', printBridgeId: null, paymentDrawerEnabled: true }));
});

it('X-16 barkod yapıştırmada ayırıcı, baştaki sıfır, ek barkod, adet ve çakışma korunur', async () => {
  panel(POS6_PATHS.labels, {
    'GET /pos/labels/changed': { items: [] },
    'GET /pos/menu': { categories: [], items: [
      { id: 'a', name: 'Çorba', barcode: '001', barcodes: ['002', '004'] },
      { id: 'b', name: 'Çay', barcode: '003', barcodes: ['004'] },
      { id: 'c', name: 'Arşiv', barcode: '005', archived: true },
    ] },
  });
  expect(await screen.findByText('Henüz ürün seçilmedi.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Ürün ara'), { target: { value: 'olmayan' } });
  expect(await screen.findByText('Ürün bulunamadı.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Ürün ara'), { target: { value: '002' } });
  expect(screen.getByText('Çorba')).toBeVisible();
  expect(screen.queryByText('Çay')).toBeNull();
  fireEvent.click(screen.getByText('Barkod listesi yapıştır'));
  fireEvent.change(screen.getByLabelText('Barkodlar'), { target: { value: '001\n002,003;004 | 005 001' } });
  expect(screen.getByText('6 barkod · 2 ürün')).toBeVisible();
  fireEvent.click(screen.getByText('Seçime ekle'));
  expect(screen.getByText('2 ürün · 4 etiket')).toBeVisible();
  expect(screen.getByText(/004 \(çakışıyor\)/)).toHaveTextContent('005 (bulunamadı)');
  expect(screen.getAllByLabelText('Adet')[0]).toHaveValue(3);
  fireEvent.change(screen.getByLabelText('Barkodlar'), { target: { value: '001 '.repeat(98) } });
  fireEvent.click(screen.getByText('Seçime ekle'));
  expect(screen.getAllByLabelText('Adet')[0]).toHaveValue(100);
  expect(screen.getByText(/001 \(sınır aşıldı\)/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Barkodlar'), { target: { value: '003 '.repeat(101) } });
  expect(screen.getByText('Seçimi değiştir')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Barkodlar'), { target: { value: '003' } });
  fireEvent.click(screen.getByText('Seçimi değiştir'));
  expect(screen.getByText('1 ürün · 1 etiket')).toBeVisible();
  expect(screen.getByLabelText('Çorba')).not.toBeChecked();
  expect(screen.getByLabelText('Çay')).toBeChecked();
});

it('teslim belirsizse tekrar ve aktarım sunmaz, gönderim ve yeniden baskıyı ayırır', async () => {
  panel(POS6_PATHS.printQueue, {
    'GET /pos/print-jobs': { items: [
      { id: 'a', status: 'FAILED', errorCode: 'DELIVERY_UNKNOWN' },
      { id: 'b', status: 'DISPATCHED' }, { id: 'c', status: 'PRINTED', reprint: true },
      { id: 'd', status: 'CANCELLED', errorCode: 'DELIVERY_UNKNOWN' },
    ] },
    'GET /pos/print-jobs/a': { content: 'Örnek' },
  });
  expect(await screen.findByText('Teslim belirsiz')).toBeVisible();
  expect(screen.getByText('Baskı onayı bekleniyor')).toBeVisible();
  expect(screen.getByText('Yeniden basıldı')).toBeVisible();
  expect(screen.getByText('İptal')).toBeVisible();
  fireEvent.click(screen.getAllByText('Fişi göster')[0]);
  expect(await screen.findByText(/Otomatik tekrar durdu/)).toBeVisible();
  expect(screen.queryByText('Yeniden dene')).toBeNull();
  expect(screen.queryByText('Aktar')).toBeNull();
});

it.each(['Ürün', 'Kategori'])('%s yönlendirmesinde toplu seçim yalnız görünen yazıcıları ekler', async source => {
  const put = vi.fn(() => ({}));
  panel(POS6_PATHS.stations, {
    'GET /pos/stations/suggestions': { categories: [] },
    'GET /pos/printers': [{ id: 'a', name: 'Bar' }, { id: 'b', name: 'Sıcak' }, { id: 'c', name: 'Bar 2' }],
    'GET /pos/menu': { items: [{ id: 'i', name: 'Çay' }], categories: [{ id: 'k', name: 'İçecek' }] },
    'GET /pos/routes': { items: [], categories: [] },
    'PUT /pos/routes': put,
  });
  if (source === 'Kategori') {
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Kaynak' }));
    fireEvent.click(await screen.findByRole('option', { name: source }));
  }
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: source }));
  fireEvent.click(await screen.findByRole('option', { name: source === 'Ürün' ? 'Çay' : 'İçecek' }));
  fireEvent.change(screen.getByLabelText('Yazıcı ara'), { target: { value: 'bar' } });
  fireEvent.click(screen.getByText('Tümünü seç (2)'));
  fireEvent.click(screen.getByText('Yazıcı seçimini kapat'));
  expect(screen.getByText('Bar · Bar 2')).toBeVisible();
  fireEvent.click(screen.getByText('Yönlendirmeyi kaydet'));
  await waitFor(() => expect(put).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({
    [source === 'Ürün' ? 'items' : 'categories']: [expect.objectContaining({ printerIds: ['a', 'c'] })],
  }) })));
});

const design = { layout: 'SLIDES', showLogo: true, welcome: '', background: '#101918', fit: 'contain' };
const displayRoutes = {
  'GET /pos/customer-displays': { displays: [], sources: [], design, hasLogo: false },
  'GET /pos/slides': { slides: [
    { id: 'elsewhere', branchId: 'other', kind: 'VIDEO', url: '/pos/slides/files/other.mp4', live: true },
    { id: 'current', branchId: BRANCH_ID, kind: 'VIDEO', url: '/pos/slides/files/here.mp4', live: true },
  ] },
  'GET /pos/menu': { items: [], categories: [], business: { name: 'Karaali' } },
};

it('müşteri ekranı taslağını seçili şubenin videosuyla gösterir, tasarımı işletmeye kaydeder', async () => {
  const put = vi.fn(() => ({ design }));
  panel(POS6_PATHS.displays, { ...displayRoutes, 'PUT /pos/customer-displays/design': put });
  const preview = await screen.findByRole('region', { name: 'Müşteri ekranı ön izlemesi' });
  await waitFor(() => expect(preview.querySelector('video')?.src).toContain('/pos/slides/files/here.mp4'));
  expect(screen.getByText('Logo yükle')).toHaveAttribute('href', '/panel/isletmeler?logo=' + BUSINESS_ID);
  fireEvent.click(screen.getByText('Logo ve mesaj'));
  expect(preview.querySelector('video')).toBeNull();
  fireEvent.click(screen.getByText('Bölünmüş ekran'));
  fireEvent.change(screen.getByLabelText('Karşılama mesajı'), { target: { value: 'Hoş geldiniz!' } });
  expect(preview).toHaveTextContent('Hoş geldiniz!');
  fireEvent.click(screen.getByLabelText('İşletme logosunu göster'));
  expect(put).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Tasarımı kaydet'));
  await waitFor(() => expect(put).toHaveBeenCalledWith(expect.objectContaining({ body: {
    businessId: BUSINESS_ID, design: { ...design, layout: 'SPLIT', welcome: 'Hoş geldiniz!', showLogo: false },
  } })));
  expect(await screen.findByText('Karşılama ekranı kaydedildi.')).toBeVisible();
});

it('geçersiz slaytı engeller, geçerli videoyu doğru şubeye bir defa ekler', async () => {
  const post = vi.fn(() => ({ ok: true }));
  panel(POS6_PATHS.displays, { ...displayRoutes, 'POST /pos/slides/upload': post });
  const input = await screen.findByLabelText(/Görsel \(2 MB\)/);
  const add = screen.getByText('Slayt ekle');
  fireEvent.change(input, { target: { files: [new File(['svg'], 'file.svg', { type: 'image/svg+xml' })] } });
  expect(add).toBeDisabled();
  fireEvent.change(input, { target: { files: [new File(['video'], 'file.webm', { type: 'video/webm' })] } });
  fireEvent.change(screen.getByLabelText('Süre (sn)'), { target: { value: '301' } });
  expect(add).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Süre (sn)'), { target: { value: '30' } });
  fireEvent.click(add);
  expect(await screen.findByText('Slayt eklendi.')).toBeVisible();
  expect(add).toBeDisabled();
  expect(post).toHaveBeenCalledTimes(1);
  const req = (post.mock.calls as unknown as [FakeRequest][])[0][0];
  expect(req.query.get('branchId')).toBe(BRANCH_ID);
  expect(req.query.get('durationSec')).toBe('30');
  expect(req.body.get('file').name).toBe('file.webm');
});

it('müşteri ekranı videosunda genel ayarlardaki dosya sınırını uygular', async () => {
  panel(POS6_PATHS.displays, { ...displayRoutes, 'GET /pos/slides': { slides: [], limits: { videoBytes: 3 * 1024 ** 2 } } });
  const input = await screen.findByLabelText(/veya video \(3 MB\)/);
  fireEvent.change(input, { target: { files: [{ size: 4 * 1024 ** 2, type: 'video/mp4' }] } });
  expect(screen.getByText('Video en fazla 3 MB olabilir.')).toBeVisible();
  expect(screen.getByText('Slayt ekle')).toBeDisabled();
});

it('görsel QR menüye afiş olarak eklenir, video eklenmez; eski sunucuda seçenek yoktur', async () => {
  const post = vi.fn(() => ({ ok: true }));
  const { unmount } = panel(POS6_PATHS.displays, { ...displayRoutes, 'GET /pos/slides': { slides: [], screens: ['PAY', 'KIOSK', 'BOTH', 'QR'] }, 'POST /pos/slides/upload': post });
  const input = await screen.findByLabelText(/Görsel \(2 MB\)/);
  await screen.findByText(/Henüz slayt yok/);
  fireEvent.mouseDown(screen.getAllByRole('combobox', { name: 'Ekran' }).find((e) => e.textContent === 'Müşteri ekranı')!);
  fireEvent.click(screen.getByRole('option', { name: 'QR menü afişi' }));
  const add = screen.getByText('Slayt ekle');
  fireEvent.change(input, { target: { files: [new File(['v'], 'a.webm', { type: 'video/webm' })] } });
  expect(screen.getByText('QR menü afişi video olamaz; görsel ya da ürün kartı seçin.')).toBeInTheDocument();
  expect(add).toBeDisabled();
  fireEvent.change(input, { target: { files: [new File(['g'], 'a.png', { type: 'image/png' })] } });
  fireEvent.click(add);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect((post.mock.calls as unknown as [FakeRequest][])[0][0].query.get('screen')).toBe('QR');
  unmount();
  panel(POS6_PATHS.displays, displayRoutes);
  await screen.findByLabelText(/Görsel \(2 MB\)/);
  await screen.findByText(/Henüz slayt yok/);
  fireEvent.mouseDown(screen.getAllByRole('combobox', { name: 'Ekran' }).find((e) => e.textContent === 'Müşteri ekranı')!);
  expect(screen.getByRole('option', { name: 'Kiosk' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'QR menü afişi' })).toBeNull();
});

it('etikette serbest ölçü ve yön sınırlar içinde gider; eski sunucuda gönderilmez', async () => {
  const menu = { categories: [], items: [{ id: 'a', name: 'Çorba', barcode: '001' }] };
  const pdf = vi.fn(() => ({ ok: true }));
  const { unmount } = panel(POS6_PATHS.labels, {
    'GET /pos/labels/changed': { items: [{ menuItemId: 'a' }], size: '58x30' }, 'GET /pos/menu': menu,
    'GET /pos/print-settings': { values: { labelSize: '58x30', labelOrientation: 'VERTICAL' }, labelLimits: { min: 20, max: 150, orientations: ['HORIZONTAL', 'VERTICAL'] } },
    'POST /pos/labels/pdf': pdf,
  });
  // Son kullanılan ölçü hazır listede yok: "Özel ölçü" olarak dolu gelir.
  expect(await screen.findByLabelText('En (mm)')).toHaveValue('58');
  expect(screen.getByLabelText('Boy (mm)')).toHaveValue('30');
  expect(screen.getByText(/barkodunu okutup deneyin/)).toBeVisible();
  fireEvent.click(await screen.findByText(/Fiyatı değişenleri seç/));
  fireEvent.change(screen.getByLabelText('En (mm)'), { target: { value: '19' } });
  expect(screen.getByText('En ve boyu 20 ile 150 mm arasında tam sayı yazın.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'PDF indir' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('En (mm)'), { target: { value: '58' } });
  fireEvent.click(screen.getByRole('button', { name: 'PDF indir' }));
  await waitFor(() => expect(pdf).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ size: '58x30', orientation: 'VERTICAL' }) })));
  unmount();

  const sized = vi.fn(() => ({ ok: true }));
  const second = panel(POS6_PATHS.labels, { 'GET /pos/labels/changed': { items: [{ menuItemId: 'a' }], size: '60x40' }, 'GET /pos/menu': menu,
    'GET /pos/print-settings': { values: { labelNameSize: 80 }, labelTextLimits: { min: 50, max: 200 } }, 'POST /pos/labels/pdf': sized });
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Fiyat boyu' }));
  fireEvent.click(screen.getByRole('option', { name: '%150' }));
  expect(screen.getByRole('combobox', { name: 'Ad boyu' })).toHaveTextContent('%80');
  await screen.findByText(/seç \(1/);
  fireEvent.click(screen.getByText(/Fiyatı değişenleri seç/));
  fireEvent.click(screen.getByRole('button', { name: 'PDF indir' }));
  await waitFor(() => expect(sized).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ textSize: { name: 80, price: 150, unitPrice: 100, barcode: 100 } }) })));
  second.unmount();

  const old = vi.fn(() => ({ ok: true }));
  panel(POS6_PATHS.labels, { 'GET /pos/labels/changed': { items: [{ menuItemId: 'a' }], size: '60x40' }, 'GET /pos/menu': menu, 'GET /pos/print-settings': { values: {} }, 'POST /pos/labels/pdf': old });
  await screen.findByText(/\(1\)|seç \(1/);
  fireEvent.click(screen.getByText(/Fiyatı değişenleri seç/));
  expect(screen.queryByLabelText('Yazı yönü')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'PDF indir' }));
  await waitFor(() => expect(old).toHaveBeenCalled());
  expect((old.mock.calls as unknown as { body: object }[][])[0]![0]!.body).not.toHaveProperty('orientation');
  expect((old.mock.calls as unknown as { body: object }[][])[0]![0]!.body).not.toHaveProperty('textSize');
});

describe('köprü bilgisayarına takılı tartı', () => {
  const bridge = {
    terminalId: 'b', terminalName: 'Kasa bilgisayarı', version: '1.0.2', online: true, lastSeenAt: null, scale: null,
    capabilities: { scale: false, scaleSetup: true, scalePorts: ['COM3', 'COM10'], device: { system: 'win32 10', processor: 'N100', memoryMb: 8192 } },
  };
  const routes = (view: () => object, more: Record<string, unknown> = {}) => panel(POS6_PATHS.printers, {
    'GET /pos/terminals': [], 'GET /pos/printer-terminals': [], 'GET /pos/printers': [], 'GET /pos/bridges': () => [view()], ...more,
  });
  const pick = async (label: string, option: string) => {
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: label }));
    fireEvent.click(await screen.findByRole('option', { name: option }));
  };

  it('bağlantı noktası seçilir, köprüye uygulanır ve ağırlık okunarak denenir', async () => {
    let saved: object | null = null;
    const put = vi.fn(({ body }: { body: object }) => { saved = body; return { applied: true }; });
    const reads = [{ ok: true, weightKg: 1.25, stable: true }, { ok: false, errorCode: 'TIMEOUT' }];
    routes(() => ({ ...bridge, scale: saved, capabilities: { ...bridge.capabilities, scale: !!saved } }), {
      'PUT /pos/bridges/b/scale': put, 'POST /pos/bridges/b/scale/read': () => reads.shift(),
    });
    expect(await screen.findByText(/N100 · 8 GB bellek · Köprü sürümü 1.0.2/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tartıyı dene' })).toBeDisabled();
    await pick('Tartının bağlantı noktası', 'COM10');
    await pick('Hız (baud)', '4800');
    fireEvent.click(screen.getByRole('button', { name: 'Diğer ayarlar' }));
    await pick('Eşlik (parity)', 'Çift');
    fireEvent.click(screen.getByRole('button', { name: 'Tartı ayarını kaydet' }));
    expect(await screen.findByText('Tartı ayarı köprüye uygulandı.')).toBeInTheDocument();
    expect(saved).toEqual({ port: 'COM10', baud: 4800, dataBits: 8, parity: 'EVEN', stopBits: 1 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tartıyı dene' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Tartıyı dene' }));
    expect(await screen.findByText(/Okunan ağırlık: 1,250 kg · Dengede/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tartıyı dene' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Tartıyı dene' }));
    expect(await screen.findByText(/Tartıdan veri gelmiyor/)).toBeInTheDocument();
    expect(screen.queryByText(/Okunan ağırlık/)).toBeNull();
  });

  it('çıkan kablo söylenir; eski köprü ve eski sunucuda seçim çıkmaz', async () => {
    let view = routes(() => ({ ...bridge, online: false, scale: { port: 'COM7', baud: 9600, dataBits: 8, parity: 'NONE', stopBits: 1 } }));
    expect(await screen.findByText(/COM7 şu an bilgisayarda görünmüyor/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Listeyi yenile' })).toBeDisabled();
    view.unmount();
    view = routes(() => ({ ...bridge, capabilities: { scale: true } }));
    expect(await screen.findByText(/tartıyı panelden seçmeyi desteklemiyor/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Tartının bağlantı noktası' })).toBeNull();
    view.unmount();
    routes(() => ({ ...bridge, scale: undefined }));
    expect(await screen.findByText('Terminale göre baskı')).toBeInTheDocument();
    expect(screen.queryByText('Kasa bilgisayarı')).toBeNull();
  });
});
