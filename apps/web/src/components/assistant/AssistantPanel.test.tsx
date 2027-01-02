import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { type AiOverview } from '../../lib/ai';
import { fmtDateTime } from '../../lib/format';
import { datePresets, type SalesReport } from '../../lib/salesReports';
import { ACCOUNT_ID, branch, mixedCurrency, ownerAccess, reply, signedInRoutes, staffAccess, type FakeRequest, type Route } from '../../test/fakeApi';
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
  it('ekran ipucu soruyu değiştirmez, göndermez veya normal gönderimi engellemez', async () => {
    const access = ownerAccess();
    access.permissions.AI_USE = 'ACCOUNT';
    access.permissions.POS_MANAGE = 'ACCOUNT';
    const { api, panel } = await open(signedInRoutes(access));
    const field = panel.getByLabelText('Sorunuzu yazın');
    const question = 'Menümü nasıl yüklerim?';
    await userEvent.type(field, question);
    expect(await panel.findByRole('link', { name: /Menü ve fiyatlar/ })).toHaveAttribute('href', '/panel/satis-ekrani/kurulum?adim=menu');
    expect(field).toHaveValue(question);
    expect(api.find('POST', '/ai/ask')).toHaveLength(0);
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/ask')).toHaveLength(1));
    expect(api.find('POST', '/ai/ask')[0].body).toMatchObject({ text: question });
  });

  it('Şubeler sekmesinde yalnız sunucunun izin verdiği hazır sorular var', async () => {
    const questions = ['branch_list', 'branch_basket', 'branch_top_products', 'branch_no_sales'].map(key => ({
      key, category: 'BRANCHES', categoryLabel: 'Şubeler', question: key, featured: false,
    }));
    const { panel, api } = await open({ 'GET /ai': {
      ...overview, categories: [...overview.categories, { key: 'BRANCHES', label: 'Şubeler' }],
      presets: [...overview.presets, ...questions],
    } });
    await userEvent.click(panel.getByRole('tab', { name: 'Şubeler' }));
    for (const { question } of questions) expect(panel.getByRole('button', { name: question })).toBeVisible();
    expect(panel.queryByRole('button', { name: revenue.question })).toBeNull();
    expect(api.find('POST', '/ai/ask')).toHaveLength(0);
  });

  it('katalogdaki günlük öncelikleri başa alır, kurulum ve bildirim tercihlerine işlem yapmadan eriştirir', async () => {
    const { panel, api } = await open();
    expect(panel.getByRole('link', { name: 'Kurulum rehberi' })).toHaveAttribute('href', '/panel?kurulum=1');
    expect(panel.getByRole('link', { name: 'Bildirimler ve e-posta' })).toHaveAttribute('href', '/panel/yapay-zeka?sekme=bildirimler');
    expect(within(panel.getByLabelText('Önerilen sorular')).getAllByRole('button')[0]).toHaveTextContent(daily.question);
    const tabs = within(panel.getByRole('tablist', { name: 'Soru kategorisi' }));
    expect(tabs.queryByRole('tab', { name: 'Personel' })).toBeNull();
    expect(tabs.queryByRole('tab', { name: 'Şubeler' })).toBeNull();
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

  it('bir soruya üç belge ekler; tek belge gibi, adlarıyla gönderir', async () => {
    const { panel, api } = await open();
    const doc = (name: string, text: string) => Object.defineProperty(new File([text], name), 'text', { value: async () => text });
    await userEvent.upload(panel.getByTestId('ai-file'), [doc('ocak.csv', 'çay;10'), doc('subat.csv', 'çay;12')]);
    await panel.findByText('Belge: subat.csv');
    await userEvent.upload(panel.getByTestId('ai-file'), doc('silinecek.txt', 'yok'));
    await panel.findByText('Belge: silinecek.txt');
    expect(panel.getByRole('button', { name: 'Belge ekle' })).toBeDisabled();
    await userEvent.click(within(panel.getByText('Belge: silinecek.txt').parentElement!).getByTestId('CancelIcon'));
    expect(panel.getByRole('button', { name: 'Belge ekle' })).toBeEnabled();
    await userEvent.upload(panel.getByTestId('ai-file'), [doc('a.txt', 'a'), doc('b.txt', 'b')]);
    expect(await panel.findByText('Bir soruya en çok 3 belge eklenir.')).toBeVisible();
    await userEvent.type(panel.getByLabelText('Sorunuzu yazın'), 'Karşılaştır');
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/ask')).toHaveLength(1));
    expect(api.find('POST', '/ai/ask')[0].body).toMatchObject({ text: 'Karşılaştır', attachment: { name: 'ocak.csv, subat.csv', text: '### 1. ocak.csv\nçay;10\n\n### 2. subat.csv\nçay;12' } });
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

  it('dövizli faturayı kendiliğinden tekrar okutmaz, açık onayla düzeltilen kuru yollar', async () => {
    const answer = { ...messages[0]!, id: 'doviz', content: 'Kur gerekli.', intent: 'invoice_draft', sources: [], suggestions: null };
    const { api, panel } = await open({
      'POST /ai/invoice-draft': { conversation: { id: 'chat', title: 'Fatura', topic: 'FINANCE' }, messages: [answer], via: 'TEXT',
        result: { status: 'FAILED', code: 'CURRENCY_MISMATCH', documentCurrency: 'USD', businessCurrency: 'TRY', suggestedRate: 40.5 } },
      'GET /ai/conversations/chat': { id: 'chat', messages: [answer] },
    });
    await userEvent.upload(panel.getByTestId('ai-invoice-file'), new File(['test'], 'doviz.pdf', { type: 'application/pdf' }));
    const box = within(await panel.findByTestId('ai-invoice-draft'));
    await box.findByText('Şube · ' + branch.name);
    const submit = box.getByRole('button', { name: 'Taslak çıkar' });
    await userEvent.click(submit);
    const rate = await box.findByLabelText('Döviz kuru');
    expect(rate).toHaveValue('40,5');
    expect(submit).toBeDisabled();
    await userEvent.clear(rate);
    await userEvent.type(rate, '42,6');
    expect(api.find('POST', '/ai/invoice-draft')).toHaveLength(1);
    await userEvent.click(box.getByRole('checkbox', { name: /tekrar okunmasını/ }));
    await userEvent.type(rate, '0');
    expect(submit).toBeDisabled();
    expect(box.getByRole('checkbox', { name: /tekrar okunmasını/ })).not.toBeChecked();
    await userEvent.click(box.getByRole('checkbox', { name: /tekrar okunmasını/ }));
    await userEvent.click(submit);
    await waitFor(() => expect(api.find('POST', '/ai/invoice-draft')).toHaveLength(2));
    expect(api.find('POST', '/ai/invoice-draft')[1].query.get('exchangeRate')).toBe('42.6');
    expect(await box.findByRole('checkbox', { name: /tekrar okunmasını/ })).not.toBeChecked();
  });

  it.each(['TRY', null])('CSV faturayı okutur, kartta yalnız kayıtlı para birimini gösterir (%s)', async currency => {
    const reading = {
      supplierName: 'Manav Ali', documentNo: 'A-12', documentTotal: 44200, currency, lineCount: 2,
      unmatchedLineCount: 1, uncertainFields: ['lines.0.vatRate'], model: null, durationMs: 3120,
    };
    const answer = { ...messages[0]!, id: 'taslak', content: 'Fatura taslağı yazıldı.', intent: 'invoice_draft',
      sources: [{ label: 'Taslak faturayı aç', path: '/panel/finans/faturalar/i-1' }], suggestions: null };
    const { api, panel } = await open({
      'POST /ai/invoice-draft': { conversation: { id: 'chat', title: 'Fatura', topic: 'FINANCE' }, messages: [answer], via: 'TEXT', result: { status: 'APPLIED', invoiceId: 'i-1' }, reading },
      'GET /ai/conversations/chat': { id: 'chat', messages: [answer] },
    });
    // JSON, HTML ve GIF fatura da seçilebilir.
    for (const [name, type] of [['f.json', 'application/json'], ['f.html', 'text/html'], ['f.gif', 'image/gif']]) {
      await userEvent.upload(panel.getByTestId('ai-invoice-file'), new File(['x'], name!, { type }));
      expect(await panel.findByTestId('ai-invoice-draft')).toHaveTextContent(name!);
    }
    await userEvent.upload(panel.getByTestId('ai-invoice-file'), new File(['Ürün;Miktar'], 'hal.csv', { type: 'text/csv' }));
    await userEvent.click(within(await panel.findByTestId('ai-invoice-draft')).getByRole('button', { name: 'Taslak çıkar' }));
    const card = within(await panel.findByRole('group', { name: 'Okunan fatura' }));
    for (const text of ['Manav Ali', 'A-12', currency ? '₺442,00' : '442,00', '3,1 sn']) expect(card.getByText(text)).toBeVisible();
    expect(card.getByText('Kalem').nextSibling).toHaveTextContent('2');
    expect(card.getByText('Stokla eşleşmeyen').nextSibling).toHaveTextContent('1');
    expect(card.getByText('1 alan kesin okunamadı. Taslakta kontrol edin.')).toBeVisible();
    // Yapay zekâ okumadıysa model satırı yoktur.
    expect(card.queryByText('Model')).toBeNull();
    expect(api.find('POST', '/ai/invoice-draft')).toHaveLength(1);
  });

  it('boş sohbette son üç konuşma açılır, tümü geçmişte', async () => {
    const chats = ['Dünkü ciro', 'Zayi', 'Vardiya', 'Eski'].map((title, i) => ({
      id: i ? 'c' + i : 'chat', title, topic: 'GENERAL', lastMessageAt: '2026-12-21T07:30:00.000Z', messageCount: 2, creditsUsed: 0, archivedAt: null,
    }));
    const { panel } = await open({ 'GET /ai/conversations': { items: chats, topics: [], archivedCount: 0, retentionDays: 90 } });
    const recent = within(await panel.findByRole('list', { name: 'Son konuşmalar' }));
    expect(recent.getAllByRole('button').map((b) => b.textContent)).toEqual(['Dünkü ciro', 'Zayi', 'Vardiya']);
    await userEvent.click(panel.getByRole('button', { name: 'Tümünü gör' }));
    expect(await panel.findByRole('list', { name: 'Konuşma geçmişi' })).toBeVisible();
    await userEvent.click(panel.getByRole('button', { name: 'Konuşma geçmişi' }));
    await userEvent.click(await panel.findByRole('button', { name: 'Dünkü ciro' }));
    expect(await panel.findByText('Günlük rapor hazır.')).toBeVisible();
    expect(panel.queryByRole('list', { name: 'Son konuşmalar' })).toBeNull();
  });

  it('soru düzenlenirken Esc düzenlemeden çıkar, asistan açık kalır', async () => {
    const pair = [{ ...messages[0]!, id: 'q', role: 'USER', content: 'Bugün ciro ne?', sources: [], suggestions: null }, { ...messages[0]!, intent: 'free', suggestions: null }];
    const { panel } = await open({ 'POST /ai/ask': { conversation: { id: 'chat' }, messages: pair, credits: 0 }, 'GET /ai/conversations/chat': { id: 'chat', messages: pair } });
    const box = panel.getByLabelText('Sorunuzu yazın');
    await userEvent.type(box, 'Bugün ciro ne?{Enter}');
    await userEvent.click(await panel.findByRole('button', { name: 'Soruyu düzenle' }));
    expect(box).toHaveValue('Bugün ciro ne?');
    await userEvent.type(box, '{Escape}');
    expect(box).toHaveValue('');
    expect(panel.getByRole('button', { name: 'Soruyu düzenle' })).toBeVisible();
  });

  it('düzenlenen soru hangi sorudan geldiğini bildirir ve "Düzenlendi" yazar', async () => {
    const q = { ...messages[0]!, id: 'q', role: 'USER', content: 'Bugün ciro ne?', createdAt: '2026-12-21T07:10:00.000Z', sources: [], suggestions: null };
    const a = { ...messages[0]!, createdAt: '2026-12-21T07:10:01.000Z', intent: 'free', suggestions: null };
    const edited = [{ ...q, id: 'q2', content: 'Bugün ciro ne kadar?', editedFrom: 'q' }, { ...a, id: 'a2', questionId: 'q2' }];
    let sent = 0;
    const { panel, api } = await open({
      'POST /ai/ask': () => ({ conversation: { id: 'chat' }, messages: sent++ ? edited : [q, a], credits: 0 }),
      'GET /ai/conversations/chat': () => ({ id: 'chat', messages: sent > 1 ? [q, a, ...edited] : [q, a] }),
    });
    const box = panel.getByLabelText('Sorunuzu yazın');
    await userEvent.type(box, 'Bugün ciro ne?{Enter}');
    await userEvent.click(await panel.findByRole('button', { name: 'Soruyu düzenle' }));
    expect(panel.queryByText('Düzenlendi')).toBeNull();
    await userEvent.type(box, '{Backspace} kadar?{Enter}');
    expect(await panel.findByText('Düzenlendi')).toBeVisible();
    const bodies = api.find('POST', '/ai/ask').map((c) => c.body as Record<string, unknown>);
    expect(bodies[0]).not.toHaveProperty('editedFrom');
    expect(bodies[1]).toMatchObject({ text: 'Bugün ciro ne kadar?', editedFrom: 'q' });
    // İlk soru yerinde, "Önceki soru" diye ayrılır.
    expect(panel.getAllByText('Önceki soru')).toHaveLength(1);
    expect(panel.getByText('Bugün ciro ne?').closest('[data-testid="ai-user-message"]')).toHaveTextContent('Önceki soru');
    expect(panel.getAllByText('Düzenlendi')).toHaveLength(1);
    expect(panel.getByText('Bugün ciro ne?')).toBeVisible();
  });

  it('model yazarak aranır; seçilen model soruyla gider, Otomatik modeli göndermez', async () => {
    const model = (key: string, label: string, provider: string, over = {}) => ({ key, label, provider, providerLabel: provider, speed: 2, creditMultiplier: 1, recommended: false, description: '', ...over });
    const { panel, api } = await open({ 'GET /ai': { ...overview, models: [model('a-1', 'Hızlı', 'Birinci'), model('a-2', 'Derin', 'Birinci', { recommended: true, creditMultiplier: 3 }), model('b-1', 'Geniş', 'İkinci')] } });
    const box = panel.getByRole('combobox', { name: 'Model' });
    expect(box).toHaveValue('Otomatik');
    await userEvent.click(box);
    expect(screen.getAllByRole('option')).toHaveLength(4);
    expect(screen.getByText('İkinci')).toBeVisible();
    await userEvent.clear(box);
    await userEvent.type(box, 'der');
    expect(screen.getAllByRole('option').map((x) => x.textContent)).toEqual(['Derin · ×3 · Önerilen']);
    await userEvent.click(screen.getByRole('option'));
    expect(box).toHaveValue('Derin');
    await userEvent.type(panel.getByLabelText('Sorunuzu yazın'), 'Bugün ciro ne?{Enter}');
    await waitFor(() => expect(api.find('POST', '/ai/ask')).toHaveLength(1));
    expect(api.find('POST', '/ai/ask')[0].body).toMatchObject({ model: 'a-2' });
    // Sağlayıcının adıyla da bulunur; seçilmeden bırakılan yazı seçimi değiştirmez.
    await userEvent.clear(box);
    await userEvent.type(box, 'ikinci');
    expect(screen.getAllByRole('option').map((x) => x.textContent)).toEqual([expect.stringContaining('Geniş')]);
    await userEvent.tab();
    expect(box).toHaveValue('Derin');
  });

  it('son iki yanıt tarih ve modeliyle yan yana açılır; tek yanıtta düğme yoktur', async () => {
    const at = (min: string) => `2026-12-21T07:${min}:00.000Z`;
    const pair = (n: string, question: string, answer: string, model: string | null) => [
      { id: 'q' + n, role: 'USER', content: question, createdAt: at(n), sources: [], credits: 0 },
      { id: 'a' + n, role: 'ASSISTANT', content: answer, createdAt: at(n), sources: [], model, credits: 1 },
    ];
    const first = pair('10', 'Dünkü ciro?', 'Ciro 1.000 TL.', 'm-derin');
    const both = [...first, ...pair('45', 'Dünkü ciro ve fiş sayısı?', 'Ciro 1.000 TL, 20 fiş.', null)];
    let round = 0;
    const { panel } = await open({
      'GET /ai': { ...overview, models: [{ key: 'm-derin', label: 'Derin', provider: 'fake', providerLabel: 'Deneme', speed: 1, creditMultiplier: 3, recommended: false, description: '' }] },
      'POST /ai/ask': () => ({ conversation: { id: 'chat' }, messages: round++ ? both.slice(2) : first, credits: 1 }),
      'GET /ai/conversations/chat': () => ({ id: 'chat', messages: round > 1 ? both : first }),
    });
    await userEvent.type(panel.getByLabelText('Sorunuzu yazın'), 'Dünkü ciro?{Enter}');
    expect(await panel.findByText('Ciro 1.000 TL.')).toBeVisible();
    expect(panel.queryByRole('button', { name: 'Son iki yanıtı karşılaştır' })).toBeNull();
    await userEvent.type(panel.getByLabelText('Sorunuzu yazın'), 'Dünkü ciro ve fiş sayısı?{Enter}');
    const compare = await panel.findByRole('button', { name: 'Son iki yanıtı karşılaştır' });
    // Eski yanıt sohbette kalır.
    expect(panel.getByText('Ciro 1.000 TL.')).toBeVisible();
    expect(panel.getByText('Ciro 1.000 TL, 20 fiş.')).toBeVisible();
    await userEvent.click(compare);
    const dialog = within(await screen.findByRole('dialog', { name: 'Son iki yanıtı karşılaştır' }));
    const side = (title: string) => dialog.getByRole('heading', { name: title }).parentElement!;
    expect(side('Önceki yanıt')).toHaveTextContent(`${fmtDateTime(at('10'))} · Derin`);
    expect(side('Önceki yanıt')).toHaveTextContent(/Dünkü ciro\?.*Ciro 1\.000 TL\./);
    expect(side('Son yanıt')).toHaveTextContent(fmtDateTime(at('45')));
    expect(side('Son yanıt')).not.toHaveTextContent('Derin');
    expect(side('Son yanıt')).toHaveTextContent(/Dünkü ciro ve fiş sayısı\?.*20 fiş\./);
  });

  it('yanıt yararlı ya da yararlı değil diye puanlanır; aynı düğme puanı kaldırır', async () => {
    let rating: number | null = null;
    const { panel, api } = await open({
      'POST /ai/messages/a/rating': (req: FakeRequest) => ({ rating: (rating = rating === req.body.rating ? null : req.body.rating) }),
    });
    await userEvent.click(panel.getByRole('button', { name: daily.question }));
    const up = await panel.findByRole('button', { name: 'Yanıt yararlı' });
    const down = panel.getByRole('button', { name: 'Yanıt yararlı değil' });
    const pressed = () => [up, down].map((b) => b.getAttribute('aria-pressed'));
    expect(pressed()).toEqual(['false', 'false']);
    await userEvent.click(up);
    await waitFor(() => expect(pressed()).toEqual(['true', 'false']));
    await userEvent.click(down);
    await waitFor(() => expect(pressed()).toEqual(['false', 'true']));
    await userEvent.click(down);
    await waitFor(() => expect(pressed()).toEqual(['false', 'false']));
    expect(api.find('POST', '/ai/messages/a/rating').map((c) => c.body)).toEqual([{ rating: 1 }, { rating: -1 }, { rating: -1 }]);
  });

  it('geçmiş yüklenemediğinde boş veriyle çökmeden uyarır', async () => {
    const { panel } = await open({ 'GET /ai/conversations': reply(500, { message: 'Geçmiş açılamadı.' }) });
    await userEvent.click(panel.getByRole('button', { name: 'Konuşma geçmişi' }));
    expect(await panel.findByRole('alert')).toBeVisible();
    await userEvent.click(panel.getByRole('button', { name: 'Yeni konuşma' }));
    expect(panel.getByLabelText('Sorunuzu yazın')).toBeEnabled();
  });
});

describe('Asistan rapor yanıtlarında kayıtlı para birimi', () => {
  const place = { id: branch.id, businessName: 'Yılmaz Kafe', name: branch.name, timezone: 'Europe/Istanbul', cutoffHour: 0 };
  const catalog = [{ slug: 'sell-counts', title: 'Satış adetleri', group: 'Ürün', description: '', filters: ['range'] }];
  const answer = (req: FakeRequest, over: Partial<SalesReport>): SalesReport => ({
    slug: 'sell-counts', title: 'Satış adetleri', description: '', paged: false, limit: 100, offset: 0, branchCount: 1, generatedAt: '2026-12-13T09:00:00Z',
    range: { fromDay: req.query.get('from')!, toDay: req.query.get('to')! },
    cards: [{ key: 'top', label: 'En yüksek', value: 'İçecek', kind: 'text', hint: '%75' }, { key: 'revenue', label: 'Ciro', value: 120_000, kind: 'money' }],
    columns: [{ key: 'label', label: 'Kategori', kind: 'text' }, { key: 'revenue', label: 'Ciro', kind: 'money' }, { key: 'share', label: 'Pay', kind: 'percent' }],
    rows: [{ label: 'İçecek', revenue: 90_000, share: 75 }, { label: 'Yemek', revenue: 30_000, share: 25 }], ...over,
  });
  async function ask(route: (req: FakeRequest) => unknown) {
    const { panel, api } = await open({
      'GET /notifications/preferences': { assistantBriefBranches: [place] },
      'GET /sales-reports': catalog,
      'GET /sales-reports/sell-counts': route,
    });
    await userEvent.click(panel.getByRole('button', { name: 'Rapor ara' }));
    await userEvent.click(await screen.findByRole('button', { name: 'En çok ciro hangi kategoride?' }));
    return { dialog: await screen.findByRole('dialog', { name: 'En çok ciro hangi kategoride?' }), api };
  }

  it.each([
    ['EUR', '€', '₺'],
    ['TRY', '₺', '€'],
    [undefined, '₺', '€'],
  ])('kartlar ve tablo raporun biriminde yazılır (%s)', async (currency, symbol, other) => {
    const { dialog } = await ask((req) => answer(req, currency ? { currency, currencies: [currency] } : {}));
    const rows = within(await within(dialog).findByRole('table', { name: 'En çok ciro hangi kategoride?' })).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(`İçecek${symbol}900,00%75`);
    expect(rows[2]).toHaveTextContent(`Yemek${symbol}300,00%25`);
    expect(dialog).toHaveTextContent(`Ciro${symbol}1.200,00`);
    expect(dialog).not.toHaveTextContent(other);
  });

  it('karma kapsamda tutar yerine ortak uyarı çıkar; tarih değişince tek birimli yanıt kendi işaretiyle gelir', async () => {
    const yesterday = datePresets().find((p) => p.key === 'yesterday')!.label;
    let mixed = true;
    const { dialog, api } = await ask((req) => (mixed ? mixedCurrency('EUR', 'TRY') : answer(req, { currency: 'EUR', currencies: ['EUR'] })));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Birden çok para birimi. Toplam hesaplanmadı. (EUR, TRY)');
    expect(within(dialog).queryByRole('table')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Tekrar dene' })).toBeNull();
    expect(dialog.textContent).not.toMatch(/[₺€]/);
    mixed = false;
    const before = api.find('GET', '/sales-reports/sell-counts').length;
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Tarih aralığı' }));
    await userEvent.click(await screen.findByRole('option', { name: yesterday }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/sell-counts').length).toBeGreaterThan(before));
    await waitFor(() => expect(dialog).toHaveTextContent('Ciro€1.200,00'));
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(dialog).not.toHaveTextContent('₺');
  });
});
