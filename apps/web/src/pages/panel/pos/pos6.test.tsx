import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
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

it('kuyrukta hata kodunu ve fişi gösterir, seçilen işi yeniden dener', async () => {
  const retry = vi.fn(() => ({ ok: true }));
  panel(POS6_PATHS.printQueue, {
    'GET /pos/print-jobs': { items: [{ id: 'is', kind: 'KITCHEN', printerName: 'Kasa', status: 'FAILED', attempts: 1, maxAttempts: 3, errorCode: 'PAPER_OUT' }] },
    'GET /pos/print-jobs/is': { content: 'Masa 3 · Çorba' },
    'POST /pos/print-jobs/is/retry': retry,
  });
  fireEvent.click(await screen.findByText('Fişi göster'));
  expect(screen.getByText(/PAPER_OUT/)).toBeVisible();
  expect(await screen.findByText('Masa 3 · Çorba')).toBeVisible();
  fireEvent.click(screen.getByText('Yeniden dene'));
  await waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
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
});
