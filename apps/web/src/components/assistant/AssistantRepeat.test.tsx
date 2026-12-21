import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { AiMessage, AiOverview } from '../../lib/ai';
import { VIEW_KEY } from '../../lib/session';
import { ACCOUNT_ID, ownerAccess, signedInRoutes, type FakeRequest, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const revenue = { key: 'revenue_today', question: 'Bugünkü ciro ne kadar?', category: 'SALES', categoryLabel: 'Satış', featured: true } as const;
const overview: AiOverview = {
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: false,
  features: { assistant: true, freeText: true, document: true, invoiceRead: true, shiftExplain: false, connections: false },
  models: [], balance: { period: '2026-12', balance: 98, monthly: { granted: 100, used: 2, remaining: 98 }, extra: 0, low: false, exhausted: false },
  monthlyCredits: 100, me: { used: 2, limit: null }, retentionDays: 90, settings: null,
  presets: [revenue], categories: [{ key: 'SALES', label: 'Satış' }],
};
const message = (id: string, role: AiMessage['role'], content: string, extra: Partial<AiMessage> = {}): AiMessage => ({
  id, role, content, sources: [], table: null, suggestions: null, intent: null, model: null, credits: 0,
  attachmentName: null, createdAt: '2026-12-21T07:30:00.000Z', ...extra,
});

/** Sunucu gibi davranır: her soru konuşmaya bir soru ve bir yanıt ekler. */
async function open(extra: Record<string, Route> = {}) {
  const access = ownerAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  access.permissions.INVOICE_CREATE = 'ACCOUNT';
  const saved: AiMessage[] = [];
  const save = (question: Partial<AiMessage>, answer: Partial<AiMessage>) => {
    const n = saved.length / 2 + 1;
    const pair = [message('q' + n, 'USER', '', question), message('a' + n, 'ASSISTANT', 'Yanıt ' + n, answer)];
    saved.push(...pair);
    return { conversation: { id: 'chat' }, messages: pair, credits: 0 };
  };
  const { api } = renderApp('/panel', {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access),
      'GET /ai': overview,
      'GET /ai/conversations/chat': () => ({ id: 'chat', messages: [...saved] }),
      'POST /ai/ask': ({ body }: FakeRequest) => save(
        { content: body.text, attachmentName: body.attachment?.name ?? null },
        { intent: body.tool ?? (body.attachment ? 'document' : 'free') },
      ),
      'POST /ai/invoice-draft': () => save({ content: 'Faturadan taslak çıkar', attachmentName: 'fatura.pdf' }, {
        intent: 'invoice_draft', suggestions: [{ key: revenue.key, question: revenue.question }],
      }),
      ...extra,
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
  const panel = within(await screen.findByRole('dialog', { name: 'Asistan' }));
  const input = await panel.findByLabelText('Sorunuzu yazın');
  const asked = () => api.find('POST', '/ai/ask').map((c) => c.body);
  const writes = () => api.calls.filter((c) => c.method !== 'GET');
  return { api, panel, input, asked, writes };
}

async function askPreset(panel: Awaited<ReturnType<typeof open>>['panel']) {
  await userEvent.click(panel.getByRole('button', { name: revenue.question }));
  expect(await panel.findByText('Yanıt 1')).toBeVisible();
}

const REATTACH = 'Bu soruyu tekrar sormak için belgeyi yeniden ekleyin.';
type Panel = Awaited<ReturnType<typeof open>>['panel'];

async function attachDocument(panel: Panel) {
  const file = new File(['özel belge'], 'belge.txt', { type: 'text/plain' });
  // jsdom File.text() sağlamadığında da tarayıcı sözleşmesini uygula.
  Object.defineProperty(file, 'text', { value: async () => 'özel belge' });
  await userEvent.upload(panel.getByTestId('ai-file'), file);
  await panel.findByText('Belge: belge.txt');
}

async function askDocument(panel: Panel, input: HTMLElement) {
  await attachDocument(panel);
  fireEvent.change(input, { target: { value: 'Belgeyi özetle' } });
  await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
}

async function draftInvoice(panel: Panel) {
  await userEvent.upload(panel.getByTestId('ai-invoice-file'), new File(['test'], 'fatura.pdf', { type: 'application/pdf' }));
  const submit = await panel.findByRole('button', { name: 'Taslak çıkar' });
  await waitFor(() => expect(submit).toBeEnabled());
  await userEvent.click(submit);
  await waitFor(() => expect(panel.queryByTestId('ai-invoice-draft')).toBeNull());
}

afterEach(() => sessionStorage.removeItem(VIEW_KEY));

describe('Asistanda son soruyu düzenleme', () => {
  it('düzenlemeyi açmak, metni değiştirmek ve vazgeçmek istek göndermez, eski yanıtı korur', async () => {
    const { panel, input, writes } = await open();
    await askPreset(panel);
    expect(writes()).toHaveLength(1);
    await userEvent.click(panel.getByRole('button', { name: 'Soruyu düzenle' }));
    expect(input).toHaveValue(revenue.question);
    expect(input).toHaveFocus();
    await userEvent.type(input, ' Dün?');
    expect(writes()).toHaveLength(1);
    await userEvent.click(panel.getByRole('button', { name: 'Vazgeç' }));
    expect(input).toHaveValue('');
    expect(panel.getByRole('button', { name: 'Soruyu düzenle' })).toBeEnabled();
    expect(panel.getByText('Yanıt 1')).toBeVisible();
    expect(writes()).toHaveLength(1);
  });

  it('aynı hazır soruyu yeniden sorarken hazır soru anahtarını korur ve ücretsiz olduğunu yazar', async () => {
    const { panel, input, asked } = await open();
    await askPreset(panel);
    await userEvent.click(panel.getByRole('button', { name: 'Soruyu düzenle' }));
    // Değiştirip özgün metne dönmek de aynı hazır sorudur.
    await userEvent.type(input, 'x');
    expect(panel.getByText('Önceki yanıt korunur. Tekrar göndermek kredi harcayabilir.')).toBeVisible();
    await userEvent.type(input, '{Backspace}');
    expect(panel.getByText('Hazır sorular kredi harcamaz.')).toBeVisible();
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 2')).toBeVisible();
    expect(asked()).toEqual([
      { text: revenue.question, tool: revenue.key },
      { conversationId: 'chat', text: revenue.question, tool: revenue.key },
    ]);
    await waitFor(() => expect(input).toHaveValue(''));
  });

  it('metni değişen soruyu hazır soru anahtarıyla göndermez, kredi uyarısı verir', async () => {
    const { panel, input, asked } = await open();
    await askPreset(panel);
    await userEvent.click(panel.getByRole('button', { name: 'Soruyu düzenle' }));
    fireEvent.change(input, { target: { value: 'Dünkü ciro ne kadar?' } });
    expect(panel.getByText('Önceki yanıt korunur. Tekrar göndermek kredi harcayabilir.')).toBeVisible();
    expect(panel.queryByText('Hazır sorular kredi harcamaz.')).toBeNull();
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 2')).toBeVisible();
    expect(asked()[1]).toEqual({ conversationId: 'chat', text: 'Dünkü ciro ne kadar?' });
  });
});

describe('Asistanda ekli soru', () => {
  it('belgeli soruyu yeniden göndermeye açmaz, belgeyi sonraki soruya eklemez', async () => {
    const { panel, input, asked } = await open();
    const file = new File(['özel belge'], 'belge.txt', { type: 'text/plain' });
    // jsdom File.text() sağlamadığında da tarayıcı sözleşmesini uygula.
    Object.defineProperty(file, 'text', { value: async () => 'özel belge' });
    await userEvent.upload(panel.getByTestId('ai-file'), file);
    await panel.findByText('Belge: belge.txt');
    fireEvent.change(input, { target: { value: 'Belgeyi özetle' } });
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 1')).toBeVisible();
    expect(asked()[0]).toEqual({ text: 'Belgeyi özetle', attachment: { name: 'belge.txt', text: 'özel belge' } });
    await waitFor(() => expect(input).toHaveValue(''));
    expect(panel.queryByText('Belge: belge.txt')).toBeNull();
    expect(panel.queryByRole('button', { name: 'Soruyu düzenle' })).toBeNull();

    fireEvent.change(input, { target: { value: 'Peki sonuç ne?' } });
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 2')).toBeVisible();
    expect(asked()[1]).toEqual({ conversationId: 'chat', text: 'Peki sonuç ne?' });
    // Son çift artık yalnız metin: düzenleme geri gelir ve ek taşımaz.
    await userEvent.click(await panel.findByRole('button', { name: 'Soruyu düzenle' }));
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 3')).toBeVisible();
    expect(asked()[2]).toEqual({ conversationId: 'chat', text: 'Peki sonuç ne?' });
  });

  it('faturadan çıkan taslağı yeniden göndermeye açmaz, faturayı bir kez yükler', async () => {
    const { panel, input, api, asked } = await open();
    await userEvent.upload(panel.getByTestId('ai-invoice-file'), new File(['test'], 'fatura.pdf', { type: 'application/pdf' }));
    const submit = await panel.findByRole('button', { name: 'Taslak çıkar' });
    await waitFor(() => expect(submit).toBeEnabled());
    await userEvent.click(submit);
    expect(await panel.findByText('Yanıt 1')).toBeVisible();
    await waitFor(() => expect(panel.queryByTestId('ai-invoice-draft')).toBeNull());
    expect(panel.queryByRole('button', { name: 'Soruyu düzenle' })).toBeNull();
    fireEvent.change(input, { target: { value: 'Teşekkürler' } });
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 2')).toBeVisible();
    expect(asked()).toEqual([{ conversationId: 'chat', text: 'Teşekkürler' }]);
    expect(api.find('POST', '/ai/invoice-draft')).toHaveLength(1);
  });
});

describe('Asistanda belgeyi yeniden ekleme', () => {
  it.each<[string, string, (panel: Panel, input: HTMLElement) => Promise<void>]>([
    ['belgeli sorudan', 'Belgeyi özetle', askDocument],
    ['faturadan', 'Faturadan taslak çıkar', draftInvoice],
  ])('%s sonra belgenin yeniden ekleneceğini yazar, aynı metni belgesiz göndermez', async (_name, same, run) => {
    const { panel, input, writes } = await open();
    expect(panel.queryByText(REATTACH)).toBeNull();
    await run(panel, input);
    expect(await panel.findByText('Yanıt 1')).toBeVisible();
    expect(await panel.findByText(REATTACH)).toBeVisible();
    await waitFor(() => expect(input).toBeEnabled());
    fireEvent.change(input, { target: { value: ' ' + same + ' ' } });
    expect(panel.getByRole('button', { name: 'Gönder' })).toBeDisabled();
    // Düğmeyi atlayan yollar da kapalı.
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.submit(input.closest('form')!);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(writes()).toHaveLength(1);
    expect(input).toHaveValue(' ' + same + ' ');
  });

  it('belgeli sorudan sonra farklı metni belgesiz gönderir ve uyarıyı kaldırır', async () => {
    const { panel, input, asked } = await open();
    await askDocument(panel, input);
    expect(await panel.findByText(REATTACH)).toBeVisible();
    await waitFor(() => expect(input).toHaveValue(''));
    fireEvent.change(input, { target: { value: 'Peki sonuç ne?' } });
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 2')).toBeVisible();
    expect(asked()[1]).toEqual({ conversationId: 'chat', text: 'Peki sonuç ne?' });
    expect(panel.queryByText(REATTACH)).toBeNull();
  });

  it('belge yeniden eklenince uyarıyı kaldırır ve aynı metni belgeyle gönderir', async () => {
    const { panel, input, asked } = await open();
    await askDocument(panel, input);
    expect(await panel.findByText(REATTACH)).toBeVisible();
    await waitFor(() => expect(input).toHaveValue(''));
    await attachDocument(panel);
    expect(panel.queryByText(REATTACH)).toBeNull();
    fireEvent.change(input, { target: { value: 'Belgeyi özetle' } });
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 2')).toBeVisible();
    expect(asked()[1]).toEqual({
      conversationId: 'chat', text: 'Belgeyi özetle', attachment: { name: 'belge.txt', text: 'özel belge' },
    });
  });

  it('fatura yeniden eklenince ikinci taslağı çıkarır', async () => {
    const { api, panel } = await open();
    await draftInvoice(panel);
    expect(await panel.findByText(REATTACH)).toBeVisible();
    await draftInvoice(panel);
    expect(await panel.findByText('Yanıt 2')).toBeVisible();
    expect(api.find('POST', '/ai/invoice-draft')).toHaveLength(2);
  });
});

describe('Asistanda yarım kalan iş', () => {
  it('düzenlemenin yerini fatura yanıtı alınca hazır soru yazılı taslağı silmez', async () => {
    const { panel, input, asked } = await open();
    await askPreset(panel);
    await userEvent.click(panel.getByRole('button', { name: 'Soruyu düzenle' }));
    fireEvent.change(input, { target: { value: 'Dünkü ciro ne kadar?' } });
    await draftInvoice(panel);
    expect(await panel.findByText('Yanıt 2')).toBeVisible();
    await userEvent.click(panel.getByRole('button', { name: revenue.question }));
    expect(await panel.findByText('Yanıt 3')).toBeVisible();
    expect(asked()[1]).toEqual({ conversationId: 'chat', text: revenue.question, tool: revenue.key });
    await waitFor(() => expect(input).toBeEnabled());
    expect(input).toHaveValue('Dünkü ciro ne kadar?');
  });

  it('ilk yanıt gelince açık rapor penceresini ve aramayı korur', async () => {
    let finish: (() => void) | undefined;
    const pair = [message('q1', 'USER', revenue.question), message('a1', 'ASSISTANT', 'Yanıt 1', { intent: revenue.key })];
    const { panel } = await open({
      'GET /sales-reports': [],
      'GET /ai/conversations/chat': { id: 'chat', messages: pair },
      'POST /ai/ask': () => new Promise((resolve) => {
        finish = () => resolve({ conversation: { id: 'chat' }, messages: pair, credits: 0 });
      }),
    });
    await userEvent.click(panel.getByRole('button', { name: revenue.question }));
    await waitFor(() => expect(finish).toBeDefined());
    await userEvent.click(panel.getByRole('button', { name: 'Rapor ara' }));
    const reports = within(await screen.findByRole('dialog', { name: 'Satış raporları' }));
    await userEvent.type(reports.getByRole('searchbox', { name: 'Rapor ara' }), 'ciro');
    await act(async () => { finish!(); });
    expect(await panel.findByText('Yanıt 1')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog', { name: 'Satış raporları' })).getByRole('searchbox', { name: 'Rapor ara' })).toHaveValue('ciro');
  });
});

describe('Asistanda serbest soru kapalıyken', () => {
  const closed = (providerAvailable: boolean) => ({
    'GET /ai': { ...overview, providerAvailable, features: { ...overview.features, freeText: false } },
  });

  it('yazılan hazır soruyu anahtarıyla gönderir', async () => {
    const { panel, input, asked } = await open(closed(true));
    fireEvent.change(input, { target: { value: revenue.question } });
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 1')).toBeVisible();
    expect(asked()).toEqual([{ text: revenue.question, tool: revenue.key }]);
  });

  it('sağlayıcı yokken benzer soruyu eşleştirmesi için sunucuya gönderir', async () => {
    const { panel, input, asked } = await open(closed(false));
    fireEvent.change(input, { target: { value: 'ciro bugün kaç' } });
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 1')).toBeVisible();
    expect(asked()).toEqual([{ text: 'ciro bugün kaç' }]);
  });

  // Bunların hazır düğmesi yok ya da harfi harfine aynı değil; sunucu ücretsiz eşleştirir.
  it.each(['bugünkü ciro ne kadar', '1234 numaralı fiş', 'Ahmet cari bakiyesi'])(
    'sağlayıcı varken de "%s" metnini anahtarsız sunucuya gönderir', async (text) => {
      const { panel, input, asked } = await open(closed(true));
      fireEvent.change(input, { target: { value: text } });
      await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
      expect(await panel.findByText('Yanıt 1')).toBeVisible();
      expect(asked()).toEqual([{ text }]);
    });

  it('son soruyu düzenletir, değişen metni kredi uyarısı vermeden gönderir', async () => {
    const { panel, input, asked } = await open(closed(true));
    await askPreset(panel);
    await userEvent.click(panel.getByRole('button', { name: 'Soruyu düzenle' }));
    expect(panel.getByText('Hazır sorular kredi harcamaz.')).toBeVisible();
    fireEvent.change(input, { target: { value: 'dünkü ciro' } });
    expect(panel.getByText('Soru ücretsiz eşleştirme için kontrol edilir.')).toBeVisible();
    expect(panel.queryByText('Önceki yanıt korunur. Tekrar göndermek kredi harcayabilir.')).toBeNull();
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt 2')).toBeVisible();
    expect(asked()[1]).toEqual({ conversationId: 'chat', text: 'dünkü ciro' });
  });

  it('belge okuma da kapalıysa eklenemeyecek belgeyi yeniden istemez', async () => {
    let documents = true;
    const features = { ...overview.features, freeText: false };
    const { panel, input } = await open({
      'GET /ai': () => ({ ...overview, features: { ...features, document: documents } }),
      'POST /ai/ask': () => {
        documents = false;
        return { conversation: { id: 'chat' }, credits: 0, messages: [
          message('q1', 'USER', 'Belgeyi özetle', { attachmentName: 'belge.txt' }),
          message('a1', 'ASSISTANT', 'Yanıt 1', { intent: 'document' }),
        ] };
      },
      'GET /ai/conversations/chat': { id: 'chat', messages: [
        message('q1', 'USER', 'Belgeyi özetle', { attachmentName: 'belge.txt' }),
        message('a1', 'ASSISTANT', 'Yanıt 1', { intent: 'document' }),
      ] },
    });
    await askDocument(panel, input);
    expect(await panel.findByText('Bu belgeli soru mevcut izinlerle tekrarlanamıyor. Başka bir soru yazabilirsiniz.')).toBeVisible();
    expect(panel.queryByText(REATTACH)).toBeNull();
  });
});

describe('Asistanın başlangıç ekranında', () => {
  it('kısayolları göründüğü sırada, hazır sorulardan önce okutur', async () => {
    const { panel } = await open();
    const report = panel.getByRole('button', { name: 'Rapor ara' });
    const preset = panel.getByRole('button', { name: revenue.question });
    expect(report.compareDocumentPosition(preset) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('Asistan salt okunur destek oturumunda', () => {
  it('soru, belge, fatura, rapor, geçmiş ve kısayol işlemlerinin hiçbirini başlatmaz', async () => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({
      token: 'view', accountId: ACCOUNT_ID, accountName: 'Örnek', sessionId: 'v', expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }));
    const { panel, input, writes } = await open();
    expect(panel.getByText('Salt okunur görüntüleme')).toBeVisible();
    expect(input).toBeDisabled();
    for (const name of ['Gönder', 'Belge ekle', revenue.question]) expect(panel.getByRole('button', { name })).toBeDisabled();
    await userEvent.click(panel.getByRole('button', { name: 'Daha fazla soru' }));
    expect(panel.getByRole('button', { name: revenue.question })).toBeDisabled();
    expect(panel.queryByRole('button', { name: /Yeni konuşma|Konuşma geçmişi|Rapor ara|Soruyu düzenle|taslak/ })).toBeNull();
    expect(panel.queryByRole('link')).toBeNull();
    // Düğmeleri atlayan yollar da kapalı: dosya alanı, form gönderimi.
    fireEvent.change(panel.getByTestId('ai-file'), { target: { files: [new File(['test'], 'fatura.pdf', { type: 'application/pdf' })] } });
    fireEvent.change(panel.getByTestId('ai-invoice-file'), { target: { files: [new File(['test'], 'fatura.pdf', { type: 'application/pdf' })] } });
    fireEvent.change(input, { target: { value: 'Ciro ne kadar?' } });
    fireEvent.submit(input.closest('form')!);
    fireEvent.click(panel.getByRole('button', { name: revenue.question }));
    await waitFor(() => expect(panel.getByRole('button', { name: 'Gönder' })).toBeDisabled());
    expect(panel.queryByTestId('ai-invoice-draft')).toBeNull();
    expect(writes()).toEqual([]);
  });
});
