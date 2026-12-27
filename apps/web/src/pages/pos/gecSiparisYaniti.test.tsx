/** Sipariş kaydının yanıtı, ekran kapandıktan sonra gelirse yeni ekrana dokunmaz. */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { fakeApi, reply } from '../../test/fakeApi';
import { makeTheme } from '../../theme';
import { PosScreen } from './PosScreenPage';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

async function begin(hidden = false, released = true) {
  const now = new Date().toISOString();
  const later = new Date(Date.now() + 3_600_000).toISOString();
  const terminal = { id: 'd', name: 'Kasa', branchName: 'Deneme Şube', businessName: 'Deneme', timezone: 'Europe/Istanbul', currency: 'TRY' };
  const staff = { membershipId: 's', name: 'Görevli Bir', initials: 'GB', pinLength: 4 };
  const cfg = { role: 'CASHIER', version: '1', settings: { ...DEFAULT_SETTINGS, askGuestCount: false, selfServiceTable: 'Salon / A', afterOrder: hidden ? 'STAY' : 'PIN' }, can: {} };
  const table = { id: 'm', name: 'A', shape: 'RECT', seats: 2, x: 0, y: 0, w: 1, h: 1, tickets: [], state: 'EMPTY' };
  const line = { id: 'l', kind: 'ITEM', menuItemId: 'a', name: 'Ürün bir', unitPrice: 1500, total: 3000, quantity: 2, taxRateBp: 1000, sent: false, createdAt: now, addedByMembershipId: 's', children: [] };
  const ticket = { id: 'tk', number: 8, version: 2, orderType: 'DINE_IN', tableId: 'm', tableName: 'A', status: 'OPEN', openedAt: now, openedByName: staff.name,
    total: 3000, lines: [line], payments: [], itemCount: 2, taxTotal: 0, paidTotal: 0, changeGiven: 0, lock: { membershipId: 's', terminalId: 'd', since: now, expiresAt: later } };
  let oturumBitti = false;
  let bitir!: () => void;
  const yanit = new Promise((resolve) => { bitir = () => resolve({ ticket: { ...ticket, version: 3 }, released: true }); });
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_deneme');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ staff, sessionToken: 'pss_bir', expiresAt: later }));
  const api = fakeApi({
    'GET /pos/terminal': { terminal, staff: [staff], settings: cfg },
    'POST /pos/session': { staff, sessionToken: 'pss_iki', expiresAt: later },
    'DELETE /pos/session': { ok: true },
    'GET /pos/terminal/settings': cfg,
    'GET /pos/terminal/approvals': () => oturumBitti ? reply(401, { statusCode: 401, code: 'POS_SESSION_REQUIRED', message: 'Oturum kapandı.' }) : { rows: [] },
    'GET /pos/terminal/ops': { can: {}, reasons: { VOID: [] }, discounts: [], rules: [], limit: null, policy: {} },
    'GET /pos/menu/terminal': { version: 'v', terminal, items: [], categories: [], paymentMethods: [{ id: 'p', kind: 'CASH', name: 'Nakit' }] },
    'GET /pos/tickets': [],
    'GET /pos/floor': { serverNow: now, quickTickets: [], areas: [{ id: 'a', name: 'Salon', gridCols: 4, gridRows: 3, fixtures: [], showPlan: false, colorRules: [], tables: [table] }] },
    'POST /pos/tickets': { ticket },
    'POST /pos/tickets/tk/lock': { ticket },
    'POST /pos/tickets/tk/unlock': () => hidden ? { ticket: null, hidden: true, released } : yanit,
  });
  render(<CacheProvider value={freshEmotionCache()}><ThemeProvider theme={makeTheme('light')}>
    <PosScreen fetchImpl={(url, init) => String(url).endsWith('/pos/stream') ? Promise.resolve(new Response('{}', { status: 404 })) : api.fetchImpl(url, init)} />
  </ThemeProvider></CacheProvider>);
  const uzun = { timeout: 20_000 };
  await userEvent.click(await screen.findByRole('button', { name: 'Self Servis' }, uzun));
  await userEvent.click(await screen.findByRole('button', { name: 'Adisyona ekle' }, uzun));
  await waitFor(() => expect(api.find('POST', '/pos/tickets/tk/unlock')).toHaveLength(1), uzun);
  return { bitir, yanit, uzun, end: () => { oturumBitti = true; }, resume: () => { oturumBitti = false; }, api };
}

it.each([true, false])('gönderimde devredilen hesap kapanır, tekrar kilit alınmaz (bırakıldı %s)', async released => {
  const { api, uzun } = await begin(true, released);
  await screen.findByText('Adisyon başka bir görevliye geçti.', {}, uzun);
  expect(screen.queryByText('Sipariş kayda geçti.')).toBeNull();
  expect(screen.queryByText('Ürün bir')).toBeNull();
  expect(api.find('POST', '/pos/tickets/tk/lock')).toHaveLength(1);
  expect(api.find('POST', '/pos/tickets/tk/unlock')).toHaveLength(1);
}, 60_000);

it('kayıt beklerken oturum düşer ve yeni personel girerse geç yanıt onun oturumunu kapatmaz', async () => {
  const { bitir, yanit, uzun, end, resume } = await begin();
  // Oturum başka yerden kapatılır: sıradaki yoklama 401 alır, ekran PIN'e döner.
  end();
  await screen.findByRole('group', { name: 'PIN tuş takımı' }, uzun);
  resume();
  await userEvent.keyboard('2846');
  await screen.findByRole('button', { name: 'Self Servis' }, uzun);
  await act(async () => { bitir(); await yanit; await new Promise((r) => setTimeout(r, 300)); });
  expect(sessionStorage.getItem(POS_SESSION_KEY)).toContain('pss_iki');
  expect(screen.queryByRole('group', { name: 'PIN tuş takımı' })).toBeNull();
}, 60_000);
