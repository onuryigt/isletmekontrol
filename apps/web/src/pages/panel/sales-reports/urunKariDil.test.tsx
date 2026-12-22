/** Ürün kârı açıklaması panelin dilinde yazılır; sunucunun Türkçe cümlesi başka dile sızmaz. */
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { type PanelLanguage, setLanguage } from '../../../i18n';
import type { ProductCostInfo } from '../../../lib/salesReports';
import { ProductCostSummary } from './ProductCostSummary';

vi.mock('../../../lib/queries', () => ({ useBusinesses: () => ({ data: [] }) }));

const ok: ProductCostInfo = { state: 'OK', text: 'Sunucudan gelen açıklama', coveredLines: 6, totalLines: 9, uncoveredRevenue: 0, missingCount: 0, missing: [] };
const TEXTS: [PanelLanguage, string, string, string, string][] = [
  ['en', "Estimated cost: last purchase price on the day of sale and today's recipe.", 'Cost columns are not shown', 'The stock module must be on', 'The branches use different currencies.'],
  ['de', 'Geschätzte Kosten: letzter Einkaufspreis', 'Kostenspalten werden nicht angezeigt', 'Lagermodul', 'unterschiedliche Währungen'],
  ['fr', "Coût estimé : dernier prix d'achat", 'Les colonnes de coût ne sont pas affichées', 'module de stock', 'devises différentes'],
  ['es', 'Coste estimado: último precio de compra', 'No se muestran las columnas de coste', 'módulo de existencias', 'monedas distintas'],
  ['ru', 'Оценочная себестоимость: последняя закупочная цена', 'Столбцы себестоимости не показаны', 'модуль склада', 'разные валюты'],
  ['ar', 'تكلفة تقديرية: آخر سعر شراء', 'لم تُعرض أعمدة التكلفة', 'وحدة المخزون', 'عملات الفروع مختلفة'],
];

it.each(TEXTS)('%s: açıklama ve maliyetin gösterilmeme nedenleri çevrilir', async (language, text, noPermission, stockOff, mixed) => {
  await setLanguage(language, { remember: false });
  const view = render(<ProductCostSummary info={ok} currency="TRY" />);
  expect(screen.getByRole('status')).toHaveTextContent(text);
  expect(screen.getByRole('status')).toHaveTextContent('6/9');
  for (const [state, expected] of [['NO_PERMISSION', noPermission], ['STOCK_OFF', stockOff], ['MIXED_CURRENCY', mixed]] as const) {
    view.rerender(<ProductCostSummary info={{ ...ok, state }} currency="TRY" />);
    expect(screen.getByRole('status')).toHaveTextContent(expected);
    expect(screen.getByRole('status')).not.toHaveTextContent('Sunucudan gelen');
  }
});

it('Türkçede sunucunun açıklaması aynen yazılır', () => {
  render(<ProductCostSummary info={ok} currency="TRY" />);
  expect(screen.getByRole('status')).toHaveTextContent('Sunucudan gelen açıklama');
});
