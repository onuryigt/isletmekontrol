/** Satış tutarlarının para birimi: biçimler, tanınmayan kodlar, oran denetimi ve ortak uyarı. */
import { ThemeProvider } from '@mui/material/styles';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import { currentDictionary, COMPLETE_LANGUAGES, setLanguage, t } from '../i18n';
import { fmtMoney, fmtMoneyCompact, fmtMoneyWhole } from '../lib/format';
import { canCompareLabor } from '../lib/pano';
import { cellsForCurrency } from '../lib/salesReports';
import { makeTheme } from '../theme';
import { HourlyChart } from './charts/HourlyChart';
import { ErrorAlert } from './common';
import { CurrencyTotals, isMixedCurrency, MixedCurrencyNotice } from './MixedCurrencyNotice';

/** Intl sayı ile kod arasına bölünmez boşluk koyar; karşılaştırmada düz boşluk kullanılır. */
const plain = (s: string | null | undefined) => (s ?? '').replace(/\u00a0/g, ' ');
const show = (node: ReactElement) => render(<ThemeProvider theme={makeTheme('light')}>{node}</ThemeProvider>);
const conflict = (over: Partial<{ status: number; code: string; details: unknown }> = {}) =>
  new ApiError(over.status ?? 409, 'Seçilen kapsamda birden çok para birimi var.', over.code ?? 'MIXED_CURRENCY', 'details' in over ? over.details : { currencies: ['EUR', 'TRY'] });

describe('tutar biçimi', () => {
  it('kod gelmemişse lira, gelmişse kendi birimi yazılır; tutar çevrilmez', () => {
    expect(fmtMoney(123_456)).toBe('₺1.234,56');
    expect(fmtMoney(123_456, null)).toBe('₺1.234,56');
    expect(fmtMoney(123_456, 'EUR')).toBe('€1.234,56');
    expect(fmtMoneyWhole(123_456, null)).toBe('₺1.235');
    expect(fmtMoneyWhole(123_456, 'EUR')).toBe('€1.235');
    expect(plain(fmtMoneyCompact(1_200_000, 'EUR'))).toMatch(/^€12 B/);
    expect(plain(fmtMoneyCompact(1_200_000))).toMatch(/^₺12 B/);
  });

  it.each(['eur', 'EURO', 'E1R', '₺₺₺'])('biçime uymayan "%s" kodu hata vermez; tutarın yanında kod olduğu gibi durur', (code) => {
    expect(fmtMoney(123_456, code)).toBe(`1.234,56 ${code}`);
    expect(fmtMoneyWhole(123_456, code)).toBe(`1.235 ${code}`);
    expect(fmtMoneyCompact(1_200_000, code)).toBe(`12.000 ${code}`);
  });

  it('boş kodda yalnız sayı, simgesi olmayan üç harfli kodda kodun kendisi görünür; ikisi de lira sayılmaz', () => {
    expect(fmtMoney(123_456, '')).toBe('1.234,56');
    for (const text of [fmtMoney(123_456, 'ZZZ'), fmtMoneyWhole(123_456, 'ZZZ'), fmtMoneyCompact(123_456, 'ZZZ')]) {
      expect(text).toContain('ZZZ');
      expect(text).not.toContain('₺');
    }
  });

  it.each(COMPLETE_LANGUAGES)('%s dilinde dolar birimleri, lira ve avro birbirine benzemez; tam ve kısa yazımda da ayrılır', async (language) => {
    await setLanguage(language, { remember: false });
    const codes = ['USD', 'CAD', 'AUD', 'NZD', 'HKD', 'SGD', 'MXN', 'TRY', 'EUR', 'GBP', 'JPY', 'CNY'];
    for (const write of [fmtMoney, fmtMoneyWhole, fmtMoneyCompact]) {
      expect(new Set(codes.map((code) => write(123_456, code))).size).toBe(codes.length);
      expect(write(123_456, 'TRY')).toContain('₺');
      expect(write(123_456, 'TRY')).toBe(write(123_456));
      expect(write(123_456, '')).not.toMatch(/[₺€$£]|TRY|TL/);
    }
  });

  it('rapor hücresinde yalnız tutarlar raporun birimini alır', () => {
    const cell = cellsForCurrency('EUR');
    expect(cell('money', 123_456)).toBe('€1.234,56');
    expect(cell('rowkind', 123_456, 'money')).toBe('€1.234,56');
    expect(cell('rowkind', 7, 'number')).toBe('7');
    expect(cell('number', 1_500)).toBe('1.500');
    expect(cell('money', null)).toBe('–');
    expect(cellsForCurrency(null)('money', 123_456)).toBe('₺1.234,56');
    expect(cellsForCurrency('E1R')('money', 123_456)).toBe('1.234,56 E1R');
  });

  it('saatlik grafiğin ekseni ve tablosu aynı birimde; tanınmayan kod grafiği bozmaz', async () => {
    const day = new Array<number>(24).fill(0);
    day[9] = 40_000;
    const euro = show(<HourlyChart day={day} lastWeek={day} currentHour={null} currency="EUR" />);
    const axis = [...euro.container.querySelectorAll('svg text')].map((x) => x.textContent ?? '').filter((x) => x.includes('€'));
    expect(axis).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: 'Tabloyu göster' }));
    expect(screen.getAllByText('€400')).toHaveLength(2);
    expect(euro.container).not.toHaveTextContent('₺');
    euro.unmount();

    const odd = show(<HourlyChart day={day} lastWeek={day} currentHour={null} currency="E1R" />);
    expect([...odd.container.querySelectorAll('svg text')].filter((x) => x.textContent?.endsWith(' E1R'))).toHaveLength(3);
    expect(odd.container).not.toHaveTextContent('₺');
  });

  it('saatlik grafiğin ekseni ABD, Kanada ve Avustralya dolarını birbirinden ayırır', () => {
    const day = new Array<number>(24).fill(0);
    day[9] = 40_000;
    const axis = ['USD', 'CAD', 'AUD'].map((currency) => {
      const { container, unmount } = show(<HourlyChart day={day} lastWeek={day} currentHour={null} currency={currency} />);
      const top = [...container.querySelectorAll('svg text')].map((x) => x.textContent ?? '').find((x) => x.includes('500'));
      unmount();
      return top;
    });
    expect(axis[0]).toBe('$500');
    expect(new Set(axis).size).toBe(3);
  });
});

describe('personel/ciro oranı', () => {
  it('yalnız satış ve ücret aynı birimdeyse hesaplanır', () => {
    expect(canCompareLabor({})).toBe(true); // eski sunucu: ikisi de lira
    expect(canCompareLabor({ currency: 'EUR', laborCurrency: 'EUR' })).toBe(true);
    expect(canCompareLabor({ currency: 'EUR', laborCurrency: 'TRY' })).toBe(false);
    expect(canCompareLabor({ currency: 'EUR' })).toBe(false);
    expect(canCompareLabor({ currency: null, laborCurrency: 'TRY' })).toBe(false);
    expect(canCompareLabor({ currency: 'TRY', laborCurrency: null })).toBe(false);
  });
});

describe('karma para birimi uyarısı', () => {
  it('yalnız 409 ve MIXED_CURRENCY birlikteyse karma sayılır', () => {
    expect(isMixedCurrency(conflict())).toBe(true);
    expect(isMixedCurrency(conflict({ code: 'BASKA' }))).toBe(false);
    expect(isMixedCurrency(conflict({ status: 400 }))).toBe(false);
    expect(isMixedCurrency(new Error('MIXED_CURRENCY'))).toBe(false);
    expect(isMixedCurrency(null)).toBe(false);
  });

  it('kodları bir kez ve sırayla yazar, kod olmayan değerleri göstermez', () => {
    show(<MixedCurrencyNotice error={conflict({ details: { currencies: ['TRY', 'EUR', 'EUR', 'eur', '<b>', 5, null] } })} />);
    expect(plain(screen.getByRole('alert').textContent)).toBe(
      'Birden çok para birimi. Toplam hesaplanmadı. (EUR, TRY)Tek para birimi içeren bir işletme, şube veya tarih aralığı seçin.',
    );
  });

  it('kısa uyarı ekranın bildirdiği kodları yazar, kapsam önerisini tekrarlamaz', () => {
    show(<MixedCurrencyNotice compact currencies={['TRY', 'EUR']} />);
    expect(plain(screen.getByRole('alert').textContent)).toBe('Birden çok para birimi. Toplam hesaplanmadı. (EUR, TRY)');
  });

  it.each([undefined, {}, { currencies: 'EUR' }])('kod listesi gelmese de uyarı çıkar (%o)', (details) => {
    show(<MixedCurrencyNotice error={conflict({ details })} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/^Birden çok para birimi\. Toplam hesaplanmadı\.Tek para birimi/);
  });

  it('ortak hata kutusu bu durumda yeniden denemeyi önermez, başka 409 yanıtında önerir', () => {
    const retry = vi.fn();
    const mixed = show(<ErrorAlert error={conflict()} onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('(EUR, TRY)');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    mixed.unmount();
    show(<ErrorAlert error={conflict({ code: 'BASKA' })} onRetry={retry} />);
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });

  it.each(COMPLETE_LANGUAGES)('%s dilinde uyarı ve birim toplamları çevrilir, ekran okuyucuya duyurulur', async (language) => {
    await setLanguage(language, { remember: false });
    const texts = ['Birden çok para birimi. Toplam hesaplanmadı.', 'Tek para birimi içeren bir işletme, şube veya tarih aralığı seçin.', 'Birden çok para birimi', 'Tek toplam için şube seçin.'];
    if (language !== 'tr') for (const text of texts) {
      expect(currentDictionary()[text]?.trim()).toBeTruthy();
      expect(t(text)).not.toBe(text);
    }
    const notice = show(<MixedCurrencyNotice currencies={['TRY', 'EUR']} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(`${t(texts[0])} (EUR, TRY)${t(texts[1])}`);
    // Kodlar sağdan sola yazılan dilde de soldan sağa kalır; simge yalnız süstür.
    expect(alert.querySelector('bdi')).toHaveAttribute('dir', 'ltr');
    expect(alert.querySelector('bdi')).toHaveTextContent('(EUR, TRY)');
    for (const icon of alert.querySelectorAll('svg')) expect(icon).toHaveAttribute('aria-hidden', 'true');
    notice.unmount();
    const { container } = show(<CurrencyTotals totals={[{ currency: 'EUR', net: 120_000, receipts: 4 }, { currency: 'TRY', net: 300_000, receipts: 6 }]} />);
    expect(container).toHaveTextContent(t(texts[2]));
    expect(container).toHaveTextContent(t(texts[3]));
    const amounts = [...container.querySelectorAll('bdi')].map((x) => x.textContent);
    expect(amounts).toEqual(['EUR', fmtMoney(120_000, 'EUR'), 'TRY', fmtMoney(300_000, 'TRY')]);
  });

  it('her birimin toplamı kendi satırında; tanınmayan kod da satırını korur, ortak toplam yok', () => {
    const { container } = show(<CurrencyTotals totals={[{ currency: 'EUR', net: 120_000, receipts: 4 }, { currency: 'TRY', net: 300_000, receipts: 6 }, { currency: 'E1R', net: 5_000, receipts: 1 }]} />);
    expect(plain(container.textContent)).toBe('Birden çok para birimiEUR · 4 fiş€1.200,00TRY · 6 fiş₺3.000,00E1R · 1 fiş50,00 E1RTek toplam için şube seçin.');
  });
});
