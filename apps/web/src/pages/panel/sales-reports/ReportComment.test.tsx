import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const entry = { slug: 'sell-counts', title: 'Satış sayıları', description: '', group: 'Satış', permission: 'SALES_VIEW', filters: ['range', 'groupBy'] };
const report = {
  slug: 'sell-counts', title: 'Satış sayıları', currency: 'TRY', range: { fromDay: '2026-10-01', toDay: '2026-10-31' }, generatedAt: '2026-11-01T09:00:00.000Z',
  columns: [{ key: 'label', label: 'Ürün', kind: 'text' }, { key: 'revenue', label: 'Ciro', kind: 'money' }], rows: [{ label: 'Çay', revenue: 5000 }], totals: { revenue: 5000 },
};
const comment = (over = {}) => ({
  text: 'Çay ciroyu taşıyor.', model: 'auto', credits: 13,
  report: { slug: 'sell-counts', title: '', range: report.range, currency: 'TRY', generatedAt: report.generatedAt, totals: { revenue: 5000 }, rowsUsed: 1, rowCount: 1, ...over },
});
function open(options: { features?: object; use?: boolean; view?: boolean; answer?: unknown; rows?: object[] } = {}) {
  const access = ownerAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  if (options.use === false) delete access.permissions.AI_USE;
  return renderApp('/panel/satis-raporlari/sell-counts?from=2026-10-01&to=2026-10-31&groupBy=product', {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access),
      'GET /sales-reports': [entry], 'GET /sales-reports/sell-counts': { ...report, rows: options.rows ?? report.rows },
      'GET /ai': { features: { assistant: true, freeText: true, ...options.features }, balance: { exhausted: false }, models: [], presets: [] },
      'GET /ai/unread-count': { unread: 0 },
      'POST /ai/report-comment': (options.answer ?? comment()) as never,
    },
  });
}
const button = () => screen.findByRole('button', { name: 'Yapay zekâ ile yorumla' });

describe('Satış raporunun yapay zekâ yorumu', () => {
  it('ekrandaki süzgeçlerle bir kez sorar; yorumu ve harcanan krediyi gösterir', async () => {
    const { api } = open({ answer: () => new Promise((done) => setTimeout(() => done(comment()), 150)) });
    await userEvent.dblClick(await button());
    expect(await screen.findByText('Çay ciroyu taşıyor.')).toBeVisible();
    const sent = api.find('POST', '/ai/report-comment');
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ slug: 'sell-counts', params: { from: '2026-10-01', to: '2026-10-31', groupBy: 'product' }, clientRequestId: expect.any(String) });
    expect(screen.getByText(/13 kredi/)).toBeVisible();
    expect(screen.queryByText(/satıra göre/)).toBeNull();
    expect(screen.queryByText(/yeni satış/)).toBeNull();
  });

  it('ekran yenilenmeden gelen ikinci tıklama sormaz; hatadan sonra yeniden sorulabilir', async () => {
    let fail = true;
    const { api } = open({ answer: () => (fail ? reply(500, { message: 'Yanıt alınamadı.' }) : comment()) });
    const ask = await button();
    // Gerçek çift tıklamada ikinci olay, düğme kapanmadan gelir.
    act(() => { ask.click(); ask.click(); });
    expect(await screen.findByText('Yanıt alınamadı.')).toBeVisible();
    expect(api.find('POST', '/ai/report-comment')).toHaveLength(1);
    fail = false;
    await userEvent.click(await button());
    expect(await screen.findByText('Çay ciroyu taşıyor.')).toBeVisible();
    // Yanıt kaybolmuş olabilir: aynı kimlik ikinci kez kredi harcatmaz. Yorum geldikten sonraki soru yenidir.
    await userEvent.click(screen.getByRole('button', { name: 'Yeniden yorumla' }));
    await waitFor(() => expect(api.find('POST', '/ai/report-comment')).toHaveLength(3));
    const [first, second, third] = api.find('POST', '/ai/report-comment').map((r) => (r.body as { clientRequestId: string }).clientRequestId);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('kısmi okunan ve o sırada değişen rapor yazılır', async () => {
    open({ answer: comment({ totals: { revenue: 7000 }, rowsUsed: 80, rowCount: 412 }) });
    await userEvent.click(await button());
    expect(await screen.findByText(/412 satırın ilk 80 satırına göre yorumlandı\./)).toBeVisible();
    expect(screen.getByText(/Rapor açıldıktan sonra sayılar değişti/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Raporu yenile' })).toBeVisible();
  });

  it('süzgeç değişince eski yorum kalkar', async () => {
    open();
    await userEvent.click(await button());
    await screen.findByText('Çay ciroyu taşıyor.');
    await userEvent.click(screen.getByRole('button', { name: 'Tarihi temizle' }));
    await waitFor(() => expect(screen.queryByText('Çay ciroyu taşıyor.')).toBeNull());
  });

  it('kredi bitince nedenini ve satın alma yolunu gösterir', async () => {
    open({ answer: reply(402, { statusCode: 402, code: 'AI_CREDITS_EXHAUSTED', message: 'Bu ayın yapay zekâ kredisi bitti.' }) });
    await userEvent.click(await button());
    expect(await screen.findByText('Bu ayın yapay zekâ kredisi bitti.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Kredi satın al' })).toHaveAttribute('href', '/panel/yapay-zeka?sekme=kredi');
  });

  it('yetki yoksa, serbest soru kapalıysa ya da satır yoksa düğme çıkmaz', async () => {
    for (const [options, asked] of [[{ use: false }, 0], [{ features: { freeText: false } }, 1], [{ rows: [] }, 0]] as const) {
      const { api, unmount } = open(options as never);
      await screen.findByRole('button', { name: /Raporu yenile/ });
      if (asked) await waitFor(() => expect(api.find('GET', '/ai').length).toBeGreaterThan(0));
      await new Promise((r) => setTimeout(r, 30));
      expect(screen.queryByRole('button', { name: 'Yapay zekâ ile yorumla' })).toBeNull();
      unmount();
    }
  });
});
