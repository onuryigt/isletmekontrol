import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { expect, it, vi } from 'vitest';
import { ALLERGEN_CODES } from '../../lib/allergens';
import type { SaleItem } from '../../lib/pos';
import { POS_LANGUAGES } from '../../lib/posFloor';
import { ALL, CatalogPane } from './CatalogPane';
import { DetailAddDialog } from './DetailAddDialog';
import { productFood } from './productFood';
import { translate } from './terminalWords';

const tr = (text: string) => text;
const item = { id: 'i', name: 'Latte', price: 9000, allergens: ['MILK', 'MILK'], calories: 110 } as SaleItem;
const label = 'Alerjenler · Süt (laktoz dahil) · 110 kcal';

it('eski pakette olmayan veriyi sıfıra çevirmez, bilinmeyen kodu saklamaz', () => {
  expect(productFood({}, tr)).toBe('');
  expect(productFood({ allergens: [], calories: null }, tr)).toBe('');
  expect(productFood({ calories: 0 }, tr)).toBe('0 kcal');
  expect(productFood({ allergens: ['NEW_CODE'], calories: -1 }, tr)).toBe('Alerjenler · NEW_CODE');
});

it.each(POS_LANGUAGES)('%s dilinde on dört kayıtlı alerjenin tamamı görünür', lang => {
  const value = productFood({ allergens: [...ALLERGEN_CODES] }, (a,b) => translate(lang,a,b));
  expect(value.split(' · ')[1].split(', ').length).toBeGreaterThanOrEqual(14);
  if (lang !== 'tr') expect(value).not.toContain('Süt (laktoz dahil)');
});

it('kartta, ekran okuyucuda ve ayrıntıda görünür, ürünü eklemek tek dokunuş', () => {
  const onAdd = vi.fn();
  const view = render(<CatalogPane items={[item]} allItems={[item]} colors={new Map()} categoryNames={new Map()}
    onQuery={vi.fn()} onAdd={onAdd} onSearchEnter={vi.fn()} searchRef={createRef<HTMLInputElement>()}
    inTicket={new Map()} loading={false} error={null} showImages={false} category={ALL} query="" />);
  expect(screen.getByText(label)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Latte.*Süt.*110 kcal/ }));
  expect(onAdd).toHaveBeenCalledWith(item);
  expect(onAdd).toHaveBeenCalledTimes(1);
  view.unmount();
  render(<DetailAddDialog item={item} presets={[]} busy={false} error={null} onClose={vi.fn()} onSubmit={vi.fn()} />);
  expect(screen.getByText(label)).toBeVisible();
});
