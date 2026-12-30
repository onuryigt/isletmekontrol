import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SaleItem, SaleOptionGroup } from '../../lib/pos';
import { GuestCountDialog } from './GuestCountDialog';
import { OptionDialog } from './OptionDialog';
import { SetMenuDialog } from './SetMenuDialog';
import { LanguageScope } from './terminalLanguage';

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
