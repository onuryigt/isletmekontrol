import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ASSISTANT_CHART_COLORS } from '../../design/tokens';
import type { AiMessage, AiOverview } from '../../lib/ai';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { chartSource } from './AnswerCopy';
import { AnswerChart } from './AssistantPanel';

const top = { key: 'top_products_today', question: 'Bugün en çok ne sattık?', category: 'SALES', categoryLabel: 'Satış', featured: true } as const;
const overview: AiOverview = {
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: false,
  features: { assistant: true, freeText: true, document: true, invoiceRead: true, shiftExplain: false, connections: false },
  models: [], balance: { period: '2026-12', balance: 98, monthly: { granted: 100, used: 2, remaining: 98 }, extra: 0, low: false, exhausted: false },
  monthlyCredits: 100, me: { used: 2, limit: null }, retentionDays: 90, settings: null,
  presets: [top], categories: [{ key: 'SALES', label: 'Satış' }],
};

/** Hazır soruyu sorar, verilen tabloyla gelen yanıtı döner. */
async function answer(table: AiMessage['table']) {
  const access = ownerAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  const base = { sources: [], suggestions: null, model: null, credits: 0, attachmentName: null, createdAt: '2026-12-21T07:30:00.000Z' };
  const messages: AiMessage[] = [
    { ...base, id: 'q', role: 'USER', content: top.question, table: null, intent: null },
    { ...base, id: 'a', role: 'ASSISTANT', content: 'Satış özeti hazır.', table, intent: top.key },
  ];
  const { api } = renderApp('/panel', {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access), 'GET /ai': overview,
      'POST /ai/ask': { conversation: { id: 'chat' }, messages, credits: 0 },
      'GET /ai/conversations/chat': { id: 'chat', messages },
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
  const panel = within(await screen.findByRole('dialog', { name: 'Asistan' }));
  await userEvent.click(await panel.findByRole('button', { name: top.question }));
  await panel.findByText('Satış özeti hazır.');
  return { api, bubble: within(panel.getByTestId('ai-answer')) };
}

async function choose(bubble: Awaited<ReturnType<typeof answer>>['bubble'], measure: string) {
  await userEvent.click(bubble.getByRole('combobox', { name: 'Ölçü' }));
  await userEvent.click(await screen.findByRole('option', { name: measure }));
  return within(await bubble.findByRole('img', { name: measure + ' grafiği' }));
}

/** Her satırın çubuğu ve sıfır ekseni, tek görselin koordinatlarıyla. */
function bars(values: number[]) {
  const { container } = render(<AnswerChart data={{ column: 'Kâr', points: values.map((value, i) => ({ label: 'Ş' + i, value })) }} />);
  const svg = container.querySelector('svg[data-answer-chart]')!;
  expect(container.querySelectorAll('svg[data-answer-chart]')).toHaveLength(1);
  const rects = [...svg.querySelectorAll('rect')];
  expect(rects).toHaveLength(values.length);
  return rects.map((rect) => {
    const n = (el: Element, name: string) => {
      const raw = el.getAttribute(name)!;
      expect(Number(raw)).toBeGreaterThanOrEqual(0);
      return parseFloat(raw);
    };
    const line = svg.querySelector('line')!;
    expect(n(line, 'x1')).toBe(n(line, 'x2'));
    const bar = { start: n(rect, 'x'), width: n(rect, 'width'), end: n(rect, 'x') + n(rect, 'width'), zero: n(line, 'x1'), fill: rect.getAttribute('fill') };
    // Çubuk da eksen de çizim alanının içinde kalır.
    for (const edge of [bar.start, bar.end, bar.zero]) expect(edge).toBeLessThanOrEqual(Number(svg.getAttribute('viewBox')!.split(' ')[2]));
    return bar;
  });
}

describe('Asistan yanıtında grafik ölçüsü', () => {
  it('uygun yanıtta grafik kendiliğinden açılır; başka sütun varsa tablo da altında kalır', async () => {
    const { bubble } = await answer({ columns: ['Ürün', 'Adet', 'Ciro'], rows: [['Simit', 12, '1.200 ₺'], ['Çay', 4, '80 ₺']] });
    expect(bubble.getByRole('img', { name: 'Adet grafiği' })).toBeVisible();
    expect(bubble.getByRole('button', { name: 'Grafik' })).toHaveAttribute('aria-pressed', 'true');
    expect(bubble.getByRole('table', { name: 'Yanıt tablosu' })).toBeVisible();
    await userEvent.click(bubble.getByRole('button', { name: 'Tablo' }));
    expect(bubble.queryByRole('img')).toBeNull();
    expect(bubble.getByRole('table', { name: 'Yanıt tablosu' })).toBeVisible();
  });

  it('bütün değerler sıfırsa yalnız tablo gösterir', async () => {
    const { bubble } = await answer({ columns: ['Ürün', 'Ciro'], rows: [['Simit', '0 ₺'], ['Çay', '0,00 ₺']] });
    expect(bubble.queryByRole('img')).toBeNull();
    expect(bubble.queryByRole('button', { name: 'Grafik' })).toBeNull();
    expect(bubble.getByRole('table', { name: 'Yanıt tablosu' })).toBeVisible();
  });

  it('tutar, miktar ve marj arasında seçtirir, seçim yeni soru göndermez', async () => {
    const { api, bubble } = await answer({
      columns: ['Ürün', 'Net miktar', 'Satır tutarı', 'Marj'],
      rows: [['Simit', 12, '1.200,00 TL', '%12,5'], ['İade çay', -2, '-80,00 TL', '-%3'], ['Su', 0, '0,00 TL', '%0']],
    });
    expect(within(bubble.getByRole('img', { name: 'Net miktar grafiği' })).getByText('-2')).toBeVisible();

    const amount = await choose(bubble, 'Satır tutarı');
    for (const text of ['1.200,00 TL', '-80,00 TL', '0,00 TL']) expect(amount.getByText(text)).toBeVisible();
    expect(amount.queryByText('-2')).toBeNull();
    const svg = bubble.getByRole('img', { name: 'Satır tutarı grafiği' }) as unknown as SVGSVGElement;
    const saved = new DOMParser().parseFromString(chartSource(svg), 'image/svg+xml');
    expect(saved.querySelectorAll('rect')).toHaveLength(3);
    expect(saved.documentElement.textContent).toContain('-80,00 TL');
    expect(saved.documentElement.textContent).not.toContain('-%3');
    await userEvent.click(bubble.getByRole('button', { name: 'Çizgi' }));
    expect(bubble.getByRole('img', { name: 'Satır tutarı grafiği' }).querySelectorAll('circle')).toHaveLength(3);
    await userEvent.click(bubble.getByRole('button', { name: 'Grafik' }));
    const margin = await choose(bubble, 'Marj');
    for (const text of ['%12,5', '-%3', '%0']) expect(margin.getByText(text)).toBeVisible();
    expect(bubble.getAllByRole('img')).toHaveLength(1);

    // Tabloya gidip dönmek seçimi bozmaz.
    await userEvent.click(bubble.getByRole('button', { name: 'Tablo' }));
    expect(bubble.getByRole('table', { name: 'Yanıt tablosu' })).toBeVisible();
    await userEvent.click(bubble.getByRole('button', { name: 'Grafik' }));
    expect(bubble.getByRole('img', { name: 'Marj grafiği' })).toBeVisible();
    expect(api.find('POST', '/ai/ask')).toHaveLength(1);
  });

  it('kilogram ve adet karışık miktarı seçeneklere koymaz', async () => {
    const { bubble } = await answer({
      columns: ['Ürün', 'Miktar', 'Birim', 'Ciro', 'Marj'],
      rows: [['Et', '1,5', 'kg', '900 ₺', '%20'], ['Su', '2', 'adet', '80 ₺', '%35']],
    });
    await userEvent.click(bubble.getByRole('combobox', { name: 'Ölçü' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Ciro', 'Marj']);
  });

  it('tek ölçüde seçim kutusu yerine ölçünün adını yazar, on ikiden fazla satırı belirtir', async () => {
    const { bubble } = await answer({
      columns: ['Ürün', 'Kalan'], rows: Array.from({ length: 13 }, (_, i) => ['Ürün ' + (i + 1), i + ' kg']),
    });
    expect(bubble.queryByRole('combobox')).toBeNull();
    expect(bubble.getByText('Kalan')).toBeVisible();
    expect(bubble.getByText('Grafik ilk 12 satırı gösteriyor, 1 satır dışarıda kaldı. Tümü için tabloya geçin.')).toBeVisible();
    expect(bubble.queryByText('Ürün 13')).toBeNull();
  });

  it('para ile kilogramı aynı sütunda karıştıran yanıtta grafik önermez', async () => {
    const { bubble } = await answer({ columns: ['Kalem', 'Değer'], rows: [['Ciro', '1.200 ₺'], ['Miktar', '3 kg']] });
    expect(bubble.getByRole('table', { name: 'Yanıt tablosu' })).toBeVisible();
    expect(bubble.queryByRole('button', { name: 'Grafik' })).toBeNull();
  });
});

describe('Asistan grafiğinde sıfır ekseni', () => {
  it('artı ve eksi değerleri ortak eksenin iki yanına, büyüklükleri oranında çizer', () => {
    const [plus, minus, none] = bars([100, -50, 0]);
    expect(new Set([plus!.zero, minus!.zero, none!.zero]).size).toBe(1);
    expect(plus!.start).toBeCloseTo(plus!.zero);
    expect(minus!.end).toBeCloseTo(minus!.zero);
    expect(minus!.start).toBeLessThan(minus!.zero);
    expect(plus!.width).toBeCloseTo(minus!.width * 2);
    expect(none!.width).toBe(0);
    expect([plus!.fill, minus!.fill]).toEqual([ASSISTANT_CHART_COLORS.positive, ASSISTANT_CHART_COLORS.negative]);
  });

  it('hepsi eksi, hepsi artı ve hepsi sıfır değerlerde de ekseni sıfırda tutar', () => {
    const [small, large] = bars([-10, -40]);
    expect(small!.end).toBeCloseTo(small!.zero);
    expect(large!.end).toBeCloseTo(large!.zero);
    expect(large!.width).toBeCloseTo(small!.width * 4);
    // En küçük değer eksene yapışmaz: 90 ile 100 farkı abartılmaz.
    const [low, high] = bars([90, 100]);
    expect(low!.start).toBeCloseTo(low!.zero);
    expect(low!.width / high!.width).toBeCloseTo(0.9);
    expect(bars([0, 0]).map((b) => b.width)).toEqual([0, 0]);
  });
});
