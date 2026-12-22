import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { type AiOverview } from '../../lib/ai';
import { ACCOUNT_ID, branch, ownerAccess, reply, signedInRoutes, staffAccess, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const daily = { key: 'daily_priorities', question: 'Bugün neye öncelik vermeliyim?', category: 'OPERATIONS', categoryLabel: 'Operasyon', featured: true } as const;
const revenue = { key: 'revenue_today', question: 'Bugünkü ciro ne kadar?', category: 'SALES', categoryLabel: 'Satış', featured: true } as const;
const overview: AiOverview = {
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: false,
  features: { assistant: true, freeText: true, document: true, invoiceRead: true, shiftExplain: false, connections: false },
  models: [], balance: { period: '2026-12', balance: 98, monthly: { granted: 100, used: 2, remaining: 98 }, extra: 0, low: false, exhausted: false },
  monthlyCredits: 100, me: { used: 2, limit: null }, retentionDays: 90, settings: null,
  presets: [revenue, daily],
  categories: [{ key: 'OPERATIONS', label: 'Operasyon' }, { key: 'SALES', label: 'Satış' }, { key: 'STAFF', label: 'Personel' }],
};
const messages = [{
  id: 'a', role: 'ASSISTANT', content: 'Günlük rapor hazır.', intent: daily.key,
  sources: [{ label: 'Satış raporu', path: '/panel/satis-raporlari' }, { label: 'Dış bağlantı', path: 'https://example.org' }],
  suggestions: [revenue, { key: 'unknown', question: 'Eski soru' }], credits: 0, grounding: 'data', asOf: '2026-12-21T07:30:00.000Z',
}];

async function open(extra: Record<string, Route> = {}, owner = true) {
  const access = owner ? ownerAccess() : staffAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  if (owner) access.permissions.INVOICE_CREATE = 'ACCOUNT';
  else access.permissions.MEMBER_VIEW = 'BRANCH';
  const { api } = renderApp('/panel', {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access),
      'GET /ai': overview,
      'POST /ai/ask': { conversation: { id: 'chat' }, messages, credits: 0 },
      'GET /ai/conversations/chat': { id: 'chat', messages },
      ...extra,
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
  const panel = within(await screen.findByRole('dialog', { name: 'Asistan' }));
  await panel.findByLabelText('Sorunuzu yazın');
  return { api, panel };
}

describe('Asistan günlük işleri', () => {
  it('katalogdaki günlük öncelikleri başa alır, kurulum ve bildirim tercihlerine işlem yapmadan eriştirir', async () => {
    const { panel, api } = await open();
    expect(panel.getByRole('link', { name: 'Kurulum rehberi' })).toHaveAttribute('href', '/panel?kurulum=1');
    expect(panel.getByRole('link', { name: 'Bildirimler ve e-posta' })).toHaveAttribute('href', '/panel/yapay-zeka?sekme=bildirimler');
    expect(within(panel.getByLabelText('Önerilen sorular')).getAllByRole('button')[0]).toHaveTextContent(daily.question);
    const tabs = within(panel.getByRole('tablist', { name: 'Soru kategorisi' }));
    expect(tabs.queryByRole('tab', { name: 'Personel' })).toBeNull();
    await userEvent.click(tabs.getByRole('tab', { name: 'Satış' }));
    expect(panel.queryByRole('button', { name: daily.question })).toBeNull();
    expect(panel.getByRole('button', { name: revenue.question })).toBeVisible();
    expect(api.find('POST', '/ai/ask')).toHaveLength(0);
    await userEvent.click(panel.getByRole('link', { name: 'Kurulum rehberi' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Asistan' })).toBeNull());
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?kurulum=1');
  });

  it('hazır soruya dosya eklemez, yazılı taslağı korur, yalnız geçerli takip sorusu ve kaynağı gösterir', async () => {
    const { panel, api } = await open();
    const file = new File(['özel belge'], 'belge.txt', { type: 'text/plain' });
    // jsdom File.text() sağlamadığında da tarayıcı sözleşmesini uygula.
    Object.defineProperty(file, 'text', { value: async () => 'özel belge' });
    await userEvent.upload(panel.getByTestId('ai-file'), file);
    await panel.findByText('Belge: belge.txt');
    await userEvent.type(panel.getByLabelText('Sorunuzu yazın'), 'Belgeyi özetle');
    await userEvent.click(panel.getByRole('button', { name: daily.question }));
    expect(await panel.findByText('Günlük rapor hazır.')).toBeVisible();
    expect(api.find('POST', '/ai/ask')[0]?.body).toEqual({ text: daily.question, tool: daily.key });
    expect(panel.getByLabelText('Sorunuzu yazın')).toHaveValue('Belgeyi özetle');
    expect(panel.getByText('Belge: belge.txt')).toBeVisible();
    const sources = within(panel.getByRole('group', { name: 'Kaynaklar' }));
    expect(sources.getAllByRole('link')).toHaveLength(1);
    expect(sources.getByRole('link', { name: 'Satış raporu' })).toHaveAttribute('href', '/panel/satis-raporlari');
    expect(panel.queryByText('Eski soru')).toBeNull();
    await userEvent.click(panel.getByRole('button', { name: revenue.question }));
    await waitFor(() => expect(api.find('POST', '/ai/ask')).toHaveLength(2));
    expect(api.find('POST', '/ai/ask')[1]?.body).toEqual({ conversationId: 'chat', tool: revenue.key, text: revenue.question });
    await userEvent.click(panel.getByRole('button', { name: 'Yeni konuşma' }));
    expect(panel.queryByText('Belge: belge.txt')).toBeNull();
    expect(panel.getByLabelText('Sorunuzu yazın')).toHaveValue('');
  });

  it('sahip ve satış yetkisi olmayan kullanıcıya kurulum, bildirim ve fatura kısayollarını sunmaz', async () => {
    const { panel } = await open({}, false);
    expect(panel.queryByRole('link', { name: /Kurulum rehberi|Şube kurulumu|Bildirimler ve e-posta|Fatura formunda oku/ })).toBeNull();
    expect(panel.getByTestId('ai-file').getAttribute('accept')).not.toContain('.pdf');
  });

  it('kapalı asistanda arama sonucundan bile yeni soru göndermez', async () => {
    const { panel, api } = await open({ 'GET /ai': { ...overview, features: { ...overview.features, assistant: false } } });
    await userEvent.click(panel.getByRole('button', { name: 'Daha fazla soru' }));
    expect(panel.getByRole('button', { name: daily.question })).toBeDisabled();
    expect(panel.getByRole('button', { name: 'Gönder' })).toBeDisabled();
    expect(api.find('POST', '/ai/ask')).toHaveLength(0);
  });

  it('faturada şubeyi ve tedarikçi etkisini yüklemeden önce gösterir', async () => {
    const { panel, api } = await open();
    await userEvent.upload(panel.getByTestId('ai-invoice-file'), new File(['test'], 'fatura.pdf', { type: 'application/pdf' }));
    const preview = within(await panel.findByTestId('ai-invoice-draft'));
    expect(await preview.findByText('Şube · ' + branch.name)).toBeVisible();
    expect(preview.getByText(/yeni cari kart açılabilir/)).toBeVisible();
    expect(panel.getByLabelText('Sorunuzu yazın')).toBeDisabled();
    await userEvent.click(preview.getByRole('button', { name: 'Satış' }));
    expect(preview.queryByText(/yeni cari kart açılabilir/)).toBeNull();
    expect(api.find('POST', '/ai/invoice-draft')).toHaveLength(0);
  });

  it('geçmiş yüklenemediğinde boş veriyle çökmeden uyarır', async () => {
    const { panel } = await open({ 'GET /ai/conversations': reply(500, { message: 'Geçmiş açılamadı.' }) });
    await userEvent.click(panel.getByRole('button', { name: 'Konuşma geçmişi' }));
    expect(await panel.findByRole('alert')).toBeVisible();
    await userEvent.click(panel.getByRole('button', { name: 'Yeni konuşma' }));
    expect(panel.getByLabelText('Sorunuzu yazın')).toBeEnabled();
  });
});
