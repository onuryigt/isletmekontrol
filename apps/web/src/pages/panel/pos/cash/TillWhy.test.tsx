import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';

import type { AttentionItem, MyAccess } from '../../../../api/types';
import { attentionText } from '../../../../lib/attention';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../../../test/fakeApi';
import { renderApp } from '../../../../test/render';

const from = '2026-01-02T02:00:00Z';
const pulse = { timezone: 'Europe/Istanbul', branchId: BRANCH_ID, name: 'Merkez', day: '2026-01-02', open: [], total: 0, unpaid: 0, channels: [], issues: [], alerts: [], missing: 0,
  ratio: 0, past: 0, noSale: 0, staleMinutes: 60, openTooLong: 0, tills: [], drawer: { noSaleLimit: 3, treatPoints: 5, deviation: 50, resetStock: false } };
const stats = { from, to: '2026-01-03T02:00:00Z', timezone: 'Europe/Istanbul', day: '2026-01-02', currency: 'TRY', average: 0, open: [], cards: [],
  categories: [], staff: [], staffDetail: [], operations: [], payments: [], hours: [], methods: [] };
const zero = { cash: 0, card: 0, mobile: 0, banks: [], foreign: [] };
const till = (id: string, cash: number, card = 0) => ({ id, businessDate: '2026-01-02', openedBy: 'Ayşe', closedBy: 'Ayşe', openedAt: from, closedAt: '2026-01-02T20:00:00Z', opening: 0,
  snapshot: { ...zero, cash: 100_000 + cash, card, system: { ...zero, cash: 100_000 }, diff: { cash, card, mobile: 0 } } });
const why = {
  sessionId: 's1', cashier: 'Ayşe', openedAt: from, closedAt: '2026-01-02T20:00:00Z', note: 'Saydım, eksik', expected: 100_000, counted: 88_000, diff: { cash: -12_000, card: 12_000, mobile: 0 },
  parts: [{ key: 'OPENING', amount: 50_000, records: 0 }, { key: 'SALES', amount: 60_000, records: 4 }, { key: 'OUT', amount: -10_000, records: 1 }],
  late: { amount: 2_000, items: [{ id: 'e', amount: 2_000, description: 'Su', createdByName: 'Veli', createdAt: '2026-01-02T21:00:00Z' }] }, unassigned: { amount: 0, items: [] }, unexplained: -10_000,
  hints: { swap: { recorded: 'CASH', actual: 'CARD', amount: 12_000 }, payments: [{ id: 'p', kind: 'CASH', name: 'Nakit', amount: 12_000, takenByName: 'Ayşe', createdAt: '2026-01-02T15:00:00Z', ticketNumber: 41 }],
    moves: [], window: { from: '2026-01-02T12:00:00Z', to: '2026-01-02T16:00:00Z', diff: -12_000 }, opening: { left: 50_000, opening: 55_000, diff: 5_000, explains: 4_000 }, kept: { amount: 0, items: [] } },
  history: [{ sessionId: 's0', closedAt: '2026-01-01T20:00:00Z', cashier: 'Veli', diff: 0 }],
};

async function open(sessions: object[], body: object = why, query = '') {
  const access = { ...ownerAccess(), modules: { POS: true } } as MyAccess;
  access.permissions = { ...access.permissions, POS_MANAGE: 'ACCOUNT', POS_REPORTS_VIEW: 'ACCOUNT' };
  renderApp('/panel/satis-ekrani/kasa' + query, { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /pos-admin/drawers': () => [pulse],
    ['GET /pos-admin/drawers/' + BRANCH_ID]: { stats, issues: [], manage: true, timeline: [], sessions },
    [`GET /pos-admin/drawers/${BRANCH_ID}/sessions/s1/why`]: body } });
  await screen.findByText('Kuralları kaydet', {}, { timeout: 30_000 });
}

it('farkı olan kasada tek düğmeyle hesabı, farkın çıktığı aralığı ve bakılacak ödemeyi gösterir', async () => {
  await open([till('s1', -12_000, 12_000), till('s2', 0)]);
  const buttons = screen.getAllByRole('button', { name: 'Fark nereden geldi?' });
  expect(buttons).toHaveLength(1);                 // farksız kasada düğme yok
  fireEvent.click(buttons[0]);
  const box = within(await screen.findByRole('dialog', { name: 'Kasa farkı nereden geldi?' }));
  expect(await box.findByText('Nakit: ₺120,00 eksik')).toBeVisible();
  expect(box.getByText('Kart: ₺120,00 fazla')).toBeVisible();
  expect(box.getByText('Yazılan neden: Saydım, eksik')).toBeVisible();
  expect(box.getByRole('region', { name: 'Nakit nasıl oluştu' })).toHaveTextContent('+₺600,00');
  expect(box.getByText('2026-01-02 15:00 sayımında fark yoktu. Fark 2026-01-02 19:00 sayımında görüldü.')).toBeVisible();
  expect(box.getByRole('region', { name: 'Kapanıştan sonra yazılan gider' })).toHaveTextContent('-₺100,00');
  expect(box.getByText('Nakit ₺120,00 eksik, Kart aynı tutarda fazla. Ödeme yanlış türle yazılmış olabilir.')).toBeVisible();
  expect(box.getByText('Bakılacak ödeme: adisyon #41, Nakit, ₺120,00, 2026-01-02 18:00 (Ayşe).')).toBeVisible();
  expect(box.getByText(/Önceki kapanışta ₺500,00 bırakılmış, kasa ₺550,00 ile açılmış.*₺40,00/)).toBeVisible();
  expect(box.getByRole('region', { name: 'Bu kasanın önceki kapanışları' })).toHaveTextContent('Fark yok');
  fireEvent.click(box.getByRole('button', { name: 'Görev ver' }));
  const task = within(await screen.findByRole('dialog', { name: 'Görev ver' }));
  expect(task.getByRole('textbox', { name: /Başlık/ })).toHaveValue('Kasa farkını araştır');
  expect(task.getByRole('textbox', { name: /Açıklama/ })).toHaveValue('2026-01-02 23:00 · Ayşe · Nakit: ₺120,00 eksik · Kart: ₺120,00 fazla');
});

it('kayıtlarda neden bulunamazsa bunu açıkça söyler', async () => {
  await open([till('s1', -12_000)], { ...why, diff: { cash: -12_000, card: 0, mobile: 0 }, late: { amount: 0, items: [] }, unexplained: -12_000, history: [],
    hints: { swap: null, payments: [], moves: [], window: null, opening: null, kept: { amount: 0, items: [] } } });
  fireEvent.click(screen.getByRole('button', { name: 'Fark nereden geldi?' }));
  expect(await screen.findByText(/Kayıtlarda bu farkı açıklayan bir şey bulunamadı/)).toBeVisible();
  expect(screen.queryByText('Fark ne zaman çıktı')).toBeNull();
});

it('ana sayfadan gelince o günün listesinde olmasa da pencere açılır, kapatınca bir daha açılmaz', async () => {
  await open([], why, `?sube=${BRANCH_ID}&fark=s1`);
  const box = within(await screen.findByRole('dialog', { name: 'Kasa farkı nereden geldi?' }));
  expect(await box.findByText('Nakit: ₺120,00 eksik')).toBeVisible();
  fireEvent.click(box.getByRole('button', { name: 'Kapat' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('ana sayfa satırı kimin ne kadar farkla kapattığını yazar; eski sunucuda genel cümle kalır', () => {
  const now = new Date(2026, 0, 3, 9);
  const text = (data: AttentionItem['data']) => attentionText({ kind: 'POS_CASH_DIFF', data } as AttentionItem, now).text;
  const closedAt = new Date(2026, 0, 3, 1, 30).toISOString();
  expect(text({ count: 1, cashier: 'Ayşe', cash: -12_050, closedAt })).toBe('Ayşe kasayı ₺120,50 eksikle kapattı (01:30)');
  expect(text({ count: 3, cashier: 'Ayşe', cash: 500, closedAt })).toBe('Ayşe kasayı ₺5,00 fazlayla kapattı (01:30), farklı kapanan 2 kasa daha var');
  expect(text({ count: 1, cashier: 'Ayşe', cash: -100, other: -50_000, closedAt })).toBe('Ayşe kasayı farkla kapattı: nakit -₺1,00, diğer ödemeler -₺500,00 (01:30)');
  expect(text({ count: 1, cashier: 'Ayşe', cash: 0, closedAt })).toBe('Kapanışta ödeme yöntemi veya tutar farkı var');
  expect(text({ count: 0, minutes: 60, ratio: 0 })).toBe('Kapanışta ödeme yöntemi veya tutar farkı var');
});

it('kasası yazılmamış gideri ayrı gösterir, açıklanamayandan düşmez', async () => {
  await open([till('s1', -12_000)], { ...why, diff: { cash: -12_000, card: 0, mobile: 0 }, late: { amount: 0, items: [] }, unassigned: why.late, unexplained: -12_000, history: [],
    hints: { swap: null, payments: [], moves: [], window: null, opening: null, kept: { amount: 0, items: [] } } });
  fireEvent.click(screen.getByRole('button', { name: 'Fark nereden geldi?' }));
  expect(await screen.findByRole('region', { name: 'Hangi kasadan ödendiği yazılmamış gider' })).toHaveTextContent('Su');
  expect(screen.queryByText('Kapanıştan sonra yazılan gider')).toBeNull();
  expect(screen.queryByText('Açıklanamayan')).toBeNull();
  expect(screen.queryByText(/açıklayan bir şey bulunamadı/)).toBeNull();
});
