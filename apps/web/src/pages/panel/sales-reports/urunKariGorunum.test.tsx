/**
 * Ürün kârı raporunun görünümü: A4 baskıda kalan sütunlar ve büyük tutarların
 * özet kartına sığması.
 * Buradaki sınıf ve kurallar gerçek tarayıcıda PDF ve ekranla denendi.
 */
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { ProductCostInfo } from '../../../lib/salesReports';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const entry = { slug: 'sell-counts', title: 'Satış sayıları', group: 'Ürün', description: '', filters: ['cost'] };
const col = (key: string, kind = 'money') => ({ key, label: key, kind });
const PRINTED = ['label', 'quantity', 'revenue', 'cost', 'grossProfit', 'margin', 'coverage', 'costStatus'];
const plain = [col('label', 'text'), col('code', 'text'), col('category', 'text'), col('quantity', 'number'), col('discount'), col('revenue'), col('base')];
const costed = [...plain, col('unitCost'), col('cost'), col('treatCost'), col('costBase'), col('grossProfit'), col('margin', 'percent'), col('coverage', 'text'), col('costStatus', 'text')];
const row = { label: 'Latte', code: 'L1', category: 'Kahve', quantity: 3, discount: 0, revenue: 2_999_670_003, base: 2_726_972_730, unitCost: 1, cost: 637_707_045, treatCost: 0, costBase: 2_726_972_730, grossProfit: 2_089_261_140, margin: 76.6, coverage: '3/3', costStatus: 'Tam', _costState: 'FULL' };
const ok: ProductCostInfo = { state: 'OK', text: 'Sunucudan gelen Türkçe açıklama', coveredLines: 6, totalLines: 9, uncoveredRevenue: 89_200, missingCount: 0, missing: [] };

const open = (cost: boolean, report: object) => renderApp(`/panel/satis-raporlari/sell-counts${cost ? '?cost=yes' : ''}`, {
  token: 'oturum', accountId: ACCOUNT_ID,
  routes: {
    ...signedInRoutes(ownerAccess()), 'GET /sales-reports': [entry],
    'GET /sales-reports/sell-counts': { ...entry, currency: 'TRY', cards: [], columns: cost ? costed : plain, rows: [row], totals: { quantity: 3, revenue: row.revenue, ...(cost ? { cost: row.cost, grossProfit: row.grossProfit } : {}) }, ...report },
  },
});
// Yoğun makinede sayfanın ilk açılışı uzun sürebilir.
const WAIT = { timeout: 25_000 };
const css = () => [...document.styleSheets].flatMap((s) => [...s.cssRules]).map((r) => r.cssText).join('\n');

describe('ürün kârı baskısı', () => {
  it('başlık, satır ve toplamda yalnız temel satış ve kâr sütunları kâğıda kalır; ekranda hepsi durur', async () => {
    open(true, { costInfo: ok });
    const table = await screen.findByRole('table', { name: entry.title }, WAIT);
    expect(table).toHaveClass('profit-print');
    expect(screen.getByText('Brüt kâr, maliyeti bilinen satışların KDV hariç tutarından hesaplanır.')).toBeInTheDocument();
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    for (const line of rows) {
      expect(line.children).toHaveLength(costed.length);
      const kept = [...line.children].flatMap((cell, i) => (cell.classList.contains('no-print') ? [] : [costed[i].key]));
      expect(kept).toEqual(PRINTED);
    }
    const rules = css();
    const print = rules.slice(rules.indexOf('@media print'));
    expect(print).toMatch(/\.profit-print\s*{[^}]*table-layout:\s*fixed/);
    // Sütun payları kâğıdı aşmaz.
    const widths = PRINTED.map((key) => Number(new RegExp(`data-column="${key}"\\]\\s*{\\s*width:\\s*(\\d+)%`).exec(print)?.[1]));
    expect(widths.every((w) => w > 0)).toBe(true);
    expect(widths.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(100);
  });

  it('maliyet kapalıyken hiçbir sütun kâğıttan çıkarılmaz', async () => {
    open(false, {});
    const table = await screen.findByRole('table', { name: entry.title }, WAIT);
    expect(table).not.toHaveClass('profit-print');
    expect(screen.queryByText(/Brüt kâr, maliyeti bilinen/)).toBeNull();
    expect(table.querySelectorAll('.no-print')).toHaveLength(0);
  });
});

it('özet kartında uzun tutar küçülür ve gerekirse bölünür, kısa tutar aynı kalır', async () => {
  open(true, { costInfo: ok, cards: [{ key: 'grossProfit', label: 'Brüt kâr', value: 2_089_261_140, kind: 'money' }, { key: 'quantity', label: 'Adet', value: 3, kind: 'number' }] });
  const group = await screen.findByRole('group', { name: 'Özet' }, WAIT);
  const long = within(group).getByText('₺20.892.611,40');
  // Blok yönü, Arapça etiketlerin hizasını değiştirmemeli.
  expect(long.tagName).toBe('BDI');
  expect(getComputedStyle(long).display).not.toBe('block');
  expect(css()).toMatch(/minmax\(min\(100%,\s*150px\)/);
  const size = (el: Element) => {
    const rule = [...document.styleSheets].flatMap((s) => [...s.cssRules]).find((r) => r instanceof CSSStyleRule && /cqi/.test(r.cssText) && el.matches(r.selectorText));
    return Number(/([\d.]+)cqi/.exec(rule?.cssText ?? '')?.[1]);
  };
  // 14 karakter: en dar kartın (yaklaşık 170 px) içine 24 px yazıyla sığmıyordu.
  expect(size(long)).toBeLessThan(12);
  expect(size(within(group).getByText('3'))).toBeGreaterThan(24);
  const card = getComputedStyle(long.closest('section')!);
  expect(card.getPropertyValue('overflow-wrap')).toBe('anywhere');
  expect(css()).toMatch(/section\s*{[^}]*container-type:\s*inline-size/);
});
