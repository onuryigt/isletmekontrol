import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { LanguageScope } from '../terminalLanguage';
import { Result, Timeline } from './Report';
import { localTime, type Count, type Entry } from './types';

const day = '2026-12-31';
const operation = { staff: 'Ayşe', reason: 'Sadık müşteri', quantity: 1, total: 900, cost: null };
const stats = { from: '2026-12-31T02:00:00Z', to: '2027-01-01T02:00:00Z', timezone: 'Europe/Istanbul', day, currency: 'TRY', average: 0, open: [], cards: [],
  categories: [], staff: [], staffDetail: [], payments: [],
  operations: [{ ...operation, type: 'DISCOUNT', name: '' }, { ...operation, type: 'DISCOUNT', name: 'Tost', quantity: 2 }, { ...operation, type: 'CANCEL_TICKET', name: '', reason: 'Yanlış masa' }] };
const branch = { timezone: 'Europe/Istanbul', branchId: BRANCH_ID, name: 'Merkez', day, open: [], total: 0, unpaid: 0, channels: [], issues: [], alerts: [], missing: 0,
  ratio: 0, past: 0, noSale: 0, staleMinutes: 60, openTooLong: 0, tills: [], drawer: { noSaleLimit: 3, treatPoints: 5, deviation: 50, resetStock: false } };
const count = { cash: 26_600, card: 25_000, mobile: 0, diff: { cash: 0, card: 0, mobile: 0 }, totalDiff: 0, denominations: [], receipts: 3,
  system: { cash: 26_600, card: 25_000, mobile: 0, collections: 0, courier: 0, cashPayout: 0, expenses: 0, refund: 0, flow: 0 } };
const counted = (banks: Count['banks']) => ({ ...count, banks } as unknown as Count);

async function page(manage = true) {
  const access = { ...ownerAccess(), modules: { POS: true } } as MyAccess;
  access.permissions = { ...access.permissions, POS_MANAGE: 'ACCOUNT', POS_REPORTS_VIEW: 'ACCOUNT', CASH_CLOSE_SUBMIT: 'ACCOUNT' } as MyAccess['permissions'];
  renderApp('/panel/satis-ekrani/kasa', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /pos-admin/drawers': () => [branch],
    ['GET /pos-admin/drawers/' + BRANCH_ID]: { stats, issues: [], manage, sessions: [{ id: 's1', businessDate: day, openedAt: '2026-12-31T06:05:00Z', openedBy: 'Ayşe', closedBy: 'Ayşe', opening: 50_000, snapshot: counted([]) }],
      timeline: [{ id: 't1', actor: 'Ayşe', kind: 'OUT', amount: 3_000, reason: 'Su', createdAt: '2026-12-31T21:30:00Z' }] } } });
  await screen.findByText('Kasa açılışları ve Z kayıtları', {}, { timeout: 30_000 });
}

describe('Kasa ve gün sonu sayfası okunur', () => {
  it('adisyon indirimi neye yapıldığını yazar; adı olmayan işlemde boş "1 ×" kalmaz', async () => {
    await page();
    const rows = screen.getAllByText(/^İndirim$/, { selector: '.MuiChip-label' }).map((x) => x.closest('.MuiBox-root')!.textContent);
    expect(rows).toEqual([expect.stringContaining('Ayşe Adisyonun tamamı · Sadık müşteri · ₺9,00'), expect.stringContaining('Ayşe 2 × Tost · Sadık müşteri · ₺9,00')]);
    expect(screen.getByText('Adisyon iptali', { selector: '.MuiChip-label' }).closest('.MuiBox-root')).toHaveTextContent('Ayşe Yanlış masa');
    expect(document.body.textContent).not.toContain('× ·');
  });

  it('tarihler okunur biçimde ve şubenin saatiyledir', async () => {
    await page();
    expect(screen.getByRole('heading', { name: 'Merkez · 31 Ara 2026' })).toBeVisible();
    expect(screen.getByText(/^31 Ara 2026 09:05 · Ayşe/)).toBeVisible();
    expect(screen.getByText('1 Oca 2027 00:30')).toBeVisible();
    expect(screen.getByText('Gün sonu beyanını aç · 31 Ara 2026')).toHaveAttribute('href', expect.stringContaining('gun=2026-12-31'));
    expect(document.querySelector('main')?.textContent ?? document.body.textContent).not.toMatch(/2026-12-31/);
    expect(localTime('2026-12-31T21:00:00Z', 'Europe/Istanbul')).toBe('1 Oca 2027 00:00');
  });

  it('uyarı sınırları üstteki düğmeyle yerinde açılıp kapanır, kayıtlardan önce durur', async () => {
    await page();
    const button = screen.getByRole('button', { name: 'Uyarı sınırları' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Satışsız açılış sınırı')).toBeNull();
    fireEvent.click(button);
    const box = screen.getByRole('region', { name: 'Uyarı sınırları' });
    expect(within(box).getByLabelText('Satışsız açılış sınırı')).toHaveValue(3);
    expect(box.compareDocumentPosition(screen.getByText('Kasa açılışları ve Z kayıtları')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    expect(screen.queryByRole('region', { name: 'Uyarı sınırları' })).toBeNull();
  });

  it('değiştirme yetkisi yoksa uyarı sınırları düğmesi çıkmaz', async () => {
    await page(false);
    expect(screen.queryByRole('button', { name: 'Uyarı sınırları' })).toBeNull();
  });
});

it.each([
  [[{ name: 'Kart', amount: 25_000 }], 0],
  [[{ name: 'Garanti', amount: 25_000 }], 1],
  [[{ name: 'Kart', amount: 5_000 }, { name: 'Garanti', amount: 20_000 }], 2],
])('sayım özetinde banka adı yazılmamış kart tutarı bir kez yazar: %j', (banks, lines) => {
  const view = render(<Result data={counted(banks)} currency="TRY"/>);
  expect(view.container.textContent).toContain('Kart · Sayılan ₺250,00');
  expect(screen.queryAllByText(/^(Kart|Garanti) · ₺/)).toHaveLength(lines);
});

it('kasada tarih kasanın dilindedir', () => {
  const row = { id: 't1', actor: 'Ayşe', kind: 'OUT', amount: 3_000, reason: 'Su', createdAt: '2026-12-31T21:30:00Z' } as Entry;
  render(<LanguageScope.Provider value={{ id: 'k1', languages: ['de'] }}><Timeline rows={[row]} tz="Europe/Istanbul" currency="TRY"/></LanguageScope.Provider>);
  expect(screen.getByText('1. Jan. 2027, 00:30')).toBeVisible();
});
