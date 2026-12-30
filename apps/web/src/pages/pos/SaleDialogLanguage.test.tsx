import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SaleItem, SaleOptionGroup } from '../../lib/pos';
import { defaultFilter, type ReceiptDetail, type ReceiptPage } from '../../lib/posD1a';
import { GuestCountDialog } from './GuestCountDialog';
import { HistoryScreen } from './HistoryScreen';
import { OptionDialog } from './OptionDialog';
import { SetMenuDialog } from './SetMenuDialog';
import { AccountPicker } from './payment/AccountPicker';
import { AccountsScreen } from './payment/AccountsScreen';
import type { PosApi } from './posApi';
import { ErrorScreen } from './StatusScreens';
import { LanguageScope } from './terminalLanguage';

vi.mock('./FiscalTools', () => ({ FiscalTools: () => null }));

const scope = { id: '', languages: ['tr' as const, 'de' as const] };
const milk: SaleOptionGroup = {
  id: 'milk', name: 'Milch', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
  options: [{ id: 'cow', name: 'Kuhmilch', priceDelta: 0, isDefault: false }, { id: 'oat', name: 'Hafermilch', priceDelta: 1200, isDefault: false }],
};
const latte: SaleItem = { id: 'latte', categoryId: null, name: 'Latte', code: null, barcode: null, price: 9000, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: ['milk'], slots: [] };
const lunch: SaleItem = {
  ...latte, id: 'lunch', name: 'Lunch', kind: 'SET', groupIds: [],
  slots: [{ id: 'main', name: 'Hauptgang', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null, components: [
    { menuItemId: 'burger', name: 'Burger', listPrice: 25_000, priceDelta: 0, isDefault: false, taxRateBp: 1000, groupIds: [] },
  ] }],
};
const show = (node: React.ReactNode) => render(<LanguageScope.Provider value={scope}>{node}</LanguageScope.Provider>);
/** Pencerede yazan ve ekran okuyucuya söylenen her şey. */
const words = () => {
  const dialog = screen.getByRole('dialog');
  return [dialog.textContent, ...[...dialog.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label'))].join(' | ');
};
const turkish = /[ğışİ]|seçin|Zorunlu|Ekle|Kapat|adet|Kişi/i;

beforeEach(() => localStorage.setItem('ik.pos.language', 'de'));
afterEach(() => localStorage.removeItem('ik.pos.language'));

it('ürün seçenekleri penceresi, kuralı ve eksik seçim uyarısıyla terminalin dilinde açılır', () => {
  show(<OptionDialog item={latte} groups={new Map([['milk', milk]])} notePresets={[]} mode="add" onClose={vi.fn()} onSubmit={vi.fn()} />);
  expect(screen.getByText('Pflicht · 1 wählen')).toBeVisible();
  expect(words()).toContain('Milch muss gewählt werden');
  expect(words()).not.toMatch(turkish);
});

it('menü ürünü penceresi adımları ve özetiyle terminalin dilinde açılır', () => {
  show(<SetMenuDialog item={lunch} groups={new Map()} notePresets={[]} mode="add" onClose={vi.fn()} onSubmit={vi.fn()} />);
  expect(words()).toContain('1. Hauptgang, vollständig');
  expect(words()).toContain('Menüübersicht');
  expect(words()).not.toMatch(turkish);
});

it('kişi sayısı penceresi terminalin dilinde açılır', () => {
  show(<GuestCountDialog title="Tisch 4" onSubmit={async () => {}} onClose={vi.fn()} />);
  expect(screen.getByLabelText('Tastenfeld Gästezahl')).toBeVisible();
  expect(words()).not.toMatch(turkish);
});

it('önceki adisyonlar, süzgeçleri ve adisyon ayrıntısı terminalin dilinde açılır', async () => {
  const receipt = {
    id: 'r', number: 12, status: 'PAID', offline: true, tableName: null, currency: 'TRY', closedAt: '2026-01-01T12:00:00Z', closedByName: 'Ada', openedByName: 'Ada', openedAt: '2026-01-01T11:00:00Z',
    items: [{ name: 'Tee', quantity: 2 }], productTotal: 5000, total: 5000, paymentTotal: 4000, paymentDiff: -1000, paymentNames: ['Bar'], guestCount: 2,
  };
  const detail = {
    ...receipt, ticket: { status: 'PAID', currency: 'TRY', lines: [], taxTotal: 0, discountTotal: 500, payments: [{ id: 'p', name: 'Bar', status: 'SUCCESS', takenByName: 'Ada', createdAt: '2026-01-01T12:00:00Z', amount: 4000, tendered: 5000, change: 1000 }] },
    priceChanges: [], removedLines: [], events: [], changeGiven: 0, can: { reprint: true, refund: true, reopen: true },
  } as unknown as ReceiptDetail;
  show(<HistoryScreen open filter={defaultFilter(new Date())} detailId="r" options={{ tables: [], staff: [], methods: [] }} onAction={vi.fn()} onReprint={async () => ''} onFilter={vi.fn()} onDetail={vi.fn()} onClose={vi.fn()}
    load={async () => ({ rows: [receipt], total: 30, pages: 2, summary: { paidCount: 30, total: 5000, currency: 'TRY' } } as unknown as ReceiptPage)} loadDetail={async () => detail} />);
  expect(await screen.findByText('Zahlungen gesamt', { selector: 'p' })).toBeVisible();
  expect(screen.getByText(/30 Bons · 30 bezahlt/)).toBeInTheDocument();
  expect(screen.getAllByText(/Unterzahlt/).length).toBeGreaterThan(1);
  const all = [document.body.textContent, ...[...document.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label'))].join(' | ');
  expect(all).not.toMatch(/adisyon|ödeme|kapat|süzgeç|tümü|yazdır|sayfa|eksik|masa/i);
});

it('açılış hatası, eşlemenin neden kaldırılamadığını terminalin dilinde söyler', () => {
  show(<ErrorScreen error={new Error('x')} onRetry={vi.fn()} queued={3} />);
  expect(screen.getByRole('main', { name: 'Verkaufsbildschirm konnte nicht geöffnet werden' })).toBeVisible();
  expect(screen.getByText(/^3 Vorgänge warten auf das Senden/)).toBeVisible();
});

it('cari hesap listesi, tahsilat formu ve hareketleri terminalin dilinde açılır', async () => {
  const account = { id: 'a', name: 'Kunde A', phone: '555', balance: -10000, canDiscount: true, creditLimit: 50000, qrTopUp: true };
  const entry = (id: string, kind: string, amount: number, extra = {}) => ({ id, kind, kindLabel: 'Harcama', amount, createdAt: '2026-01-01T12:00:00Z', byName: 'Ada', ...extra });
  const api = {
    accounts: async () => ({ items: [account] }),
    account: async () => ({ account, entries: [entry('e1', 'CHARGE', -10000, { ticketNumber: 7 }), entry('e2', 'COLLECTION', 4000, { method: 'EFT', methodLabel: 'EFT / havale', reversed: true })], acceptsSessionId: true, drawerSessionId: 'd1' }),
  } as unknown as PosApi;
  show(<AccountsScreen open api={api} onClose={vi.fn()} />);
  fireEvent.click(await screen.findByText('Kunde A'));
  expect(await screen.findByText('Belastung · Rechnung #7')).toBeVisible();
  expect(screen.getByText('Einzug · Überweisung · storniert')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Einziehen' })).toBeVisible();
  expect(words()).toContain('Limit ₺500,00 · ₺400,00 frei');
  expect(words()).not.toMatch(/cari|tahsil|harcama|bakiye|hareket|indirim|ödeme|yükle/i);
});

it('cariye yazma penceresi borç uyarısıyla terminalin dilinde açılır', async () => {
  const api = { pickAccounts: async () => ({ items: [{ id: 'a', name: 'Kunde A', balance: 0, allowNegative: false }] }) } as unknown as PosApi;
  show(<AccountPicker api={api} amount={2500} onPick={async () => {}} onCorporate={async () => {}} onClose={vi.fn()} />);
  (await screen.findByRole('button', { name: /Kunde A, Saldo .*Kein Kredit/ })).click();
  expect(await screen.findByText('Auf das Kundenkonto schreiben?')).toBeVisible();
  expect(document.body.textContent).not.toMatch(/cari|şirket|yazılacak|veresiye/i);
});
