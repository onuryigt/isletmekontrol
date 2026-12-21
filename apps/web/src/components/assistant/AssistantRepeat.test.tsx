import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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
      'POST /ai/invoice-draft': () => save({ content: 'Faturadan taslak çıkar', attachmentName: 'fatura.pdf' }, { intent: 'invoice_draft' }),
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
