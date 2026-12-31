/** Fotoğraf ya da PDF ile soru: önce en yüksek tutar gösterilir, onaylanınca gönderilir. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { AiMessage, AiOverview, AiRun } from '../../lib/ai';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, type FakeRequest, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { questionFileNames } from './AssistantFile';

const CHAT = 'cccccccc-0000-4000-8000-000000000001';
const balance = { period: '2026-12', balance: 98, monthly: { granted: 100, used: 2, remaining: 98 }, extra: 0, low: false, exhausted: false };
const overview: AiOverview = {
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: true,
  features: { assistant: true, freeText: true, document: true, invoiceRead: true, shiftExplain: false, connections: false },
  models: [{ key: 'm-1', label: 'Birinci', provider: 'claude', providerLabel: 'Claude', speed: 2, creditMultiplier: 1, recommended: false, description: '' }],
  balance, monthlyCredits: 100, me: { used: 2, limit: null }, retentionDays: 90, settings: null, presets: [], categories: [],
  backgroundAnswers: { pollSeconds: 0.02 },
  fileQuestions: { types: ['image/jpeg', 'image/png', 'application/pdf'], maxBytes: 2000, pdfMaxPages: 5, imageMaxPixels: 50_000_000, imageMinSide: 32 },
};
const message = (id: string, role: AiMessage['role'], content: string, over: Partial<AiMessage> = {}): AiMessage => ({
  id, role, content, sources: [], table: null, suggestions: null, intent: null, model: null, credits: 0, attachmentName: null, createdAt: '2026-12-28T07:00:00.000Z', ...over,
});
const question = message('q1', 'USER', 'Fişin toplamı ne?', { attachmentName: 'fis.jpg', fileType: 'image/jpeg' });
const run = (over: Partial<AiRun> = {}): AiRun => ({
  id: 'r1', requestId: 'x', conversationId: CHAT, questionId: 'q1', status: 'RUNNING', step: 'THINKING', reading: null, errorCode: null, error: null,
  credits: 0, attempts: 1, totalCredits: 0, createdAt: '2026-12-28T07:00:00.000Z', startedAt: '2026-12-28T07:00:00.000Z', finishedAt: null, question, answer: null, ...over,
});
const quote = (maxCredits = 73, over = {}) => ({ maxCredits, ownKey: false, model: { key: 'm-1', label: 'Birinci' }, effort: 'medium', balance, me: { used: 2, limit: null }, blocked: null, message: null, ...over });
const photo = new File(['abc'], 'fis.jpg', { type: 'image/jpeg' });
const fields = (r: FakeRequest) => Object.fromEntries((r.body as FormData).entries());

async function open(extra: Record<string, Route> = {}, over: Partial<AiOverview> = {}, path = '/panel') {
  const access = ownerAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  access.permissions.INVOICE_CREATE = 'ACCOUNT';
  const { api } = renderApp(path, {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access), 'GET /ai': { ...overview, ...over }, 'GET /ai/unread-count': { unread: 0 },
      'GET /ai/conversations': { retentionDays: 90, topics: [], archivedCount: 0, unread: 0, items: [] },
      [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Fiş', effort: null, messages: [question], run: null },
      'POST /ai/runs/file/quote': quote(), 'POST /ai/runs/file': reply(202, run()), 'GET /ai/runs/r1': run(), ...extra,
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: /^Asistanı aç/ }));
  const panel = within(await screen.findByRole('dialog', { name: 'Asistan' }));
  await panel.findByLabelText('Sorunuzu yazın');
  return { api, panel };
}
const attach = (panel: ReturnType<typeof within>, file: File) => fireEvent.change(panel.getByTestId('ai-file'), { target: { files: [file] } });
const type = (panel: ReturnType<typeof within>, text: string) => userEvent.type(panel.getByLabelText('Sorunuzu yazın'), `${text}{Enter}`);

describe('Asistana dosyayla soru', () => {
  it('tutar sorulur, onaylanmadan gönderilmez; onaylanınca dosya aynı seçimle gider', async () => {
    const { api, panel } = await open();
    attach(panel, photo);
    const card = within(await panel.findByRole('group', { name: 'Dosyayla soru' }));
    expect(card.getByText('fis.jpg')).toBeVisible();
    await type(panel, 'Fişin toplamı ne?');
    expect(await card.findByText('Bu soru en çok 73 kredi harcar.')).toBeVisible();
    expect(api.find('POST', '/ai/runs/file/quote')[0].body).toEqual({ text: 'Fişin toplamı ne?', mimeType: 'image/jpeg', size: 3, model: 'auto', effort: 'medium' });
    expect(api.find('POST', '/ai/runs/file')).toHaveLength(0);
    await userEvent.click(card.getByRole('button', { name: 'Onayla ve gönder' }));
    expect(await panel.findByText('Yanıt yazılıyor…')).toBeVisible();
    const sent = fields(api.find('POST', '/ai/runs/file')[0]);
    expect(sent).toMatchObject({ text: 'Fişin toplamı ne?', approvedCredits: '73', model: 'auto', effort: 'medium', fileName: 'fis.jpg', requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect((sent.file as File).name).toBe('fis.jpg');
    expect(panel.queryByRole('group', { name: 'Dosyayla soru' })).toBeNull();
    expect(panel.getByLabelText('Sorunuzu yazın')).toHaveValue('');
  });

  const answered = message('a1', 'ASSISTANT', 'Toplam 120 TL.', { questionId: 'q1', intent: 'document' });
  const done = run({ status: 'READY', answer: answered, finishedAt: '2026-12-28T07:00:05.000Z' });

  it('dosyalı soru düzenlenir: dosya duruyorsa yeniden eklenir, tutar yeniden onaylanır', async () => {
    const { api, panel } = await open({
      'GET /ai/runs/r1': done, [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Fiş', effort: null, messages: [question, answered], run: null },
    });
    attach(panel, photo);
    await type(panel, 'Fişin toplamı ne?');
    await userEvent.click(await panel.findByRole('button', { name: 'Onayla ve gönder' }));
    await panel.findByText('Toplam 120 TL.');
    await userEvent.click(panel.getByRole('button', { name: 'Soruyu düzenle' }));
    expect(within(panel.getByRole('group', { name: 'Dosyayla soru' })).getByText('fis.jpg')).toBeVisible();
    const box = panel.getByLabelText('Sorunuzu yazın');
    // Vazgeçilince dosya da kalkar.
    await userEvent.type(box, '{Escape}');
    expect(panel.queryByRole('group', { name: 'Dosyayla soru' })).toBeNull();
    await userEvent.click(panel.getByRole('button', { name: 'Soruyu düzenle' }));
    await userEvent.clear(box);
    await userEvent.type(box, 'Ara toplam ne?{Enter}');
    await userEvent.click(await panel.findByRole('button', { name: 'Onayla ve gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/runs/file')).toHaveLength(2));
    const [first, second] = api.find('POST', '/ai/runs/file').map(fields);
    expect(first).not.toHaveProperty('editedFrom');
    expect(second).toMatchObject({ text: 'Ara toplam ne?', editedFrom: 'q1', conversationId: CHAT });
    expect((second!.file as File).name).toBe('fis.jpg');
  });

  it('dosya bu ekranda durmuyorsa düzenlerken yeniden eklenmesi istenir', async () => {
    const { api, panel } = await open({
      [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Fiş', effort: null, messages: [question, answered], run: null },
      'GET /ai/conversations': { retentionDays: 90, topics: [], archivedCount: 0, unread: 0, items: [{ id: CHAT, title: 'Fişteki toplam', topic: 'OTHER', messageCount: 2, creditsUsed: 1, lastMessageAt: '2026-12-28T07:00:05.000Z', archivedAt: null, unread: 0 }] },
    });
    await userEvent.click(await panel.findByRole('button', { name: /Fişteki toplam/ }));
    await userEvent.click(await panel.findByRole('button', { name: 'Soruyu düzenle' }));
    expect(panel.getByText('Bu soruda "fis.jpg" vardı. Belge saklanmadığı için yeniden ekleyin.')).toBeVisible();
    expect(panel.getByRole('button', { name: 'Belge ekle' })).toBeEnabled();
    attach(panel, photo);
    expect(panel.queryByText(/yeniden ekleyin/)).toBeNull();
    await userEvent.type(panel.getByLabelText('Sorunuzu yazın'), ' Kısa yaz{Enter}');
    await userEvent.click(await panel.findByRole('button', { name: 'Onayla ve gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/runs/file')).toHaveLength(1));
    expect(fields(api.find('POST', '/ai/runs/file')[0])).toMatchObject({ text: 'Fişin toplamı ne? Kısa yaz', editedFrom: 'q1' });
  });

  it('metin belgeli soru düzenlenirken belge soruyla birlikte yeniden gider', async () => {
    const asked = message('q1', 'USER', 'Özetle', { attachmentName: 'not.txt' });
    const { api, panel } = await open({
      'POST /ai/runs': reply(202, run({ question: asked })), 'GET /ai/runs/r1': { ...done, question: asked },
      [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Not', effort: null, messages: [asked, answered], run: null },
    });
    const note = new File(['Kira 500 TL'], 'not.txt', { type: 'text/plain' });
    // jsdom File.text() sağlamaz.
    Object.defineProperty(note, 'text', { value: async () => 'Kira 500 TL' });
    attach(panel, note);
    await panel.findByText('Belge: not.txt');
    await type(panel, 'Özetle');
    await panel.findByText('Toplam 120 TL.');
    await userEvent.click(panel.getByRole('button', { name: 'Soruyu düzenle' }));
    expect(panel.getByText('Belge: not.txt')).toBeVisible();
    await userEvent.type(panel.getByLabelText('Sorunuzu yazın'), ' kısaca{Enter}');
    await waitFor(() => expect(api.find('POST', '/ai/runs')).toHaveLength(2));
    expect(api.find('POST', '/ai/runs')[1].body).toMatchObject({ text: 'Özetle kısaca', editedFrom: 'q1', attachment: { name: 'not.txt', text: 'Kira 500 TL' } });
  });

  it('derinlik seçenekleri modelden gelir; yöneticinin seçtiği düzeyle başlar, modelde olmayan düzey en yakınına iner', async () => {
    const m = overview.models[0]!;
    const { api, panel } = await open({}, {
      autoModel: 'm-2',
      models: [m, { ...m, key: 'm-2', label: 'İkinci', efforts: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'off' }],
    });
    const group = within(panel.getByRole('group', { name: 'Yanıt ayrıntısı' }));
    const names = () => group.getAllByRole('button').map((b) => b.textContent);
    expect(names()).toEqual(['Düşünmeden', 'Kısa', 'Dengeli', 'Ayrıntılı', 'Derin', 'En derin']);
    expect(group.getByRole('button', { name: 'Düşünmeden' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(group.getByRole('button', { name: 'En derin' }));
    expect(panel.getByText('Yanıt birkaç dakika sürebilir. Ücreti sağlayıcınız alır.')).toBeVisible();
    await userEvent.click(panel.getByRole('combobox', { name: 'Model' }));
    await userEvent.click(await screen.findByRole('option', { name: /Birinci/ }));
    expect(names()).toEqual(['Kısa', 'Dengeli', 'Ayrıntılı']);
    expect(group.getByRole('button', { name: 'Ayrıntılı' })).toHaveAttribute('aria-pressed', 'true');
    attach(panel, photo);
    await type(panel, 'Toplam ne?');
    await panel.findByText('Bu soru en çok 73 kredi harcar.');
    expect(api.find('POST', '/ai/runs/file/quote')[0]!.body).toMatchObject({ model: 'm-1', effort: 'high' });
  });

  it('PDF yalnız okuyabilen model seçiliyken soruya eklenir', async () => {
    const m = overview.models[0]!;
    const { panel } = await open({}, { autoModel: 'm-1', models: [{ ...m, readsPdf: false }, { ...m, key: 'm-2', label: 'İkinci', readsPdf: true }] });
    const accept = () => panel.getByTestId('ai-retry-file').getAttribute('accept');
    expect(accept()).toBe('image/jpeg,image/png');
    await userEvent.click(panel.getByRole('combobox', { name: 'Model' }));
    await userEvent.click(await screen.findByRole('option', { name: /İkinci/ }));
    expect(accept()).toContain('application/pdf');
  });

  it('soru ya da yanıt ayrıntısı değişince eski tutar düşer', async () => {
    const { api, panel } = await open();
    attach(panel, photo);
    await type(panel, 'Toplam ne?');
    await panel.findByText('Bu soru en çok 73 kredi harcar.');
    await userEvent.click(panel.getByRole('button', { name: 'Ayrıntılı' }));
    expect(panel.queryByText('Bu soru en çok 73 kredi harcar.')).toBeNull();
    expect(panel.queryByRole('button', { name: 'Onayla ve gönder' })).toBeNull();
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    await panel.findByText('Bu soru en çok 73 kredi harcar.');
    expect(api.find('POST', '/ai/runs/file/quote')[1].body).toMatchObject({ effort: 'high' });
  });

  it('kredi yetmiyorsa gönderilemez ve nedeni görünür', async () => {
    const { panel } = await open({ 'POST /ai/runs/file/quote': quote(300, { blocked: 'CREDITS', message: 'Krediniz bu soruya yetmiyor.' }) });
    attach(panel, photo);
    await type(panel, 'Toplam ne?');
    expect(await panel.findByText('Krediniz bu soruya yetmiyor.')).toBeVisible();
    expect(panel.queryByRole('button', { name: 'Onayla ve gönder' })).toBeNull();
  });

  it('kendi anahtarında kredi tutarı yerine ücretin sağlayıcıya ait olduğu yazar', async () => {
    const { api, panel } = await open({ 'POST /ai/runs/file/quote': quote(0, { ownKey: true }) });
    attach(panel, photo);
    await type(panel, 'Toplam ne?');
    expect(await panel.findByText(/Kendi anahtarınız kullanılır/)).toBeVisible();
    await userEvent.click(panel.getByRole('button', { name: 'Onayla ve gönder' }));
    await waitFor(() => expect(fields(api.find('POST', '/ai/runs/file')[0]).approvedCredits).toBe('0'));
  });

  it('gönderirken tutar değişirse yeni tutar yeniden onaylatılır, yeni istek olarak gider', async () => {
    let round = 0;
    const { api, panel } = await open({
      'POST /ai/runs/file': () => (round++ ? reply(202, run()) : reply(409, { statusCode: 409, code: 'AI_PRICE_CHANGED', maxCredits: 90, message: 'Tutar değişti.' })),
    });
    attach(panel, photo);
    await type(panel, 'Toplam ne?');
    await userEvent.click(await panel.findByRole('button', { name: 'Onayla ve gönder' }));
    expect(await panel.findByText('Bu soru en çok 90 kredi harcar.')).toBeVisible();
    expect(api.find('POST', '/ai/runs/file')).toHaveLength(1);
    await userEvent.click(panel.getByRole('button', { name: 'Onayla ve gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/runs/file')).toHaveLength(2));
    const [a, b] = api.find('POST', '/ai/runs/file').map(fields);
    expect(b.approvedCredits).toBe('90');
    expect(b.requestId).not.toBe(a.requestId);
  });

  it('bağlantı koparsa aynı istek kimliğiyle yeniden gönderilir', async () => {
    let round = 0;
    const { api, panel } = await open({ 'POST /ai/runs/file': () => { if (!round++) throw new TypeError('Failed to fetch'); return reply(202, run()); } });
    attach(panel, photo);
    await type(panel, 'Toplam ne?');
    await userEvent.click(await panel.findByRole('button', { name: 'Onayla ve gönder' }));
    expect(await panel.findByText(/Sunucuya ulaşılamadı/)).toBeVisible();
    await userEvent.click(panel.getByRole('button', { name: 'Onayla ve gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/runs/file')).toHaveLength(2));
    const [a, b] = api.find('POST', '/ai/runs/file').map(fields);
    expect(b.requestId).toBe(a.requestId);
  });

  it('PDF sayfa sayısı okunabiliyorsa tutar isteğine yazılır', async () => {
    const { api, panel } = await open();
    attach(panel, new File(['%PDF-1.4 << /Type /Pages /Count 2 >> << /Type /Page >> << /Type/Page>>'], 'rapor.pdf', { type: 'application/pdf' }));
    await type(panel, 'Özetle');
    await panel.findByText('Bu soru en çok 73 kredi harcar.');
    expect(api.find('POST', '/ai/runs/file/quote')[0].body).toMatchObject({ mimeType: 'application/pdf', pages: 2 });
  });

  it('büyük dosya seçilmez; dosya faturaysa taslak yoluna geçilir', async () => {
    const { api, panel } = await open();
    attach(panel, new File(['x'.repeat(2001)], 'dev.png', { type: 'image/png' }));
    expect(await panel.findByText(/Dosya en çok 2 KB olabilir/)).toBeVisible();
    expect(panel.queryByRole('group', { name: 'Dosyayla soru' })).toBeNull();
    attach(panel, photo);
    await userEvent.click(await panel.findByRole('button', { name: 'Fatura taslağı çıkar' }));
    expect(await panel.findByTestId('ai-invoice-draft')).toBeVisible();
    expect(panel.queryByRole('group', { name: 'Dosyayla soru' })).toBeNull();
    expect(api.find('POST', '/ai/runs/file/quote')).toHaveLength(0);
  });

  it('sunucu desteklemiyorsa fotoğraf eskisi gibi fatura taslağına gider', async () => {
    const { panel } = await open({}, { fileQuestions: undefined });
    attach(panel, photo);
    expect(await panel.findByTestId('ai-invoice-draft')).toBeVisible();
  });

  it('hazırlanamayan dosyalı soru, dosya yeniden seçtirilip tutar onaylatılarak denenir', async () => {
    const failed = run({ status: 'FAILED', errorCode: 'AI_ATTACHMENT_REQUIRED', error: 'Dosyayı yeniden seçin.' });
    const { api, panel } = await open({
      'GET /ai/conversations': { retentionDays: 90, topics: [], archivedCount: 0, unread: 0, items: [{ id: CHAT, title: 'Fiş', model: null, topic: 'GENERAL', archivedAt: null, messageCount: 1, creditsUsed: 0, lastMessageAt: '2026-12-28T07:00:00.000Z', createdAt: '2026-12-28T07:00:00.000Z', unreadCount: 0, running: false, effort: null }] },
      [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Fiş', effort: null, messages: [question], run: { ...failed, question: undefined } },
      'POST /ai/runs/r1/retry-file': reply(202, run({ id: 'r2' })), 'GET /ai/runs/r2': run({ id: 'r2' }),
    });
    await userEvent.click(panel.getByRole('button', { name: 'Konuşma geçmişi' }));
    await userEvent.click(await panel.findByRole('button', { name: /^Fiş(?! konuş)/ }));
    await userEvent.click(await panel.findByRole('button', { name: 'Dosyayı seçip yeniden dene' }));
    fireEvent.change(panel.getByTestId('ai-retry-file'), { target: { files: [photo] } });
    expect(await panel.findByText('Bu soru en çok 73 kredi harcar.')).toBeVisible();
    expect(api.find('POST', '/ai/runs/file/quote')[0].body).toMatchObject({ text: 'Fişin toplamı ne?', conversationId: CHAT });
    await userEvent.click(panel.getByRole('button', { name: 'Onayla ve gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/runs/r1/retry-file')).toHaveLength(1));
    const sent = fields(api.find('POST', '/ai/runs/r1/retry-file')[0]);
    expect(sent).toMatchObject({ approvedCredits: '73', model: 'auto', effort: 'medium' });
    expect(sent).not.toHaveProperty('text');
    expect(await panel.findByText('Yanıt yazılıyor…')).toBeVisible();
  });

  it('uzunluk sınırında kesilen yanıt belli olur', async () => {
    const { panel } = await open({ 'GET /ai/runs/r1': run({ status: 'READY', answer: message('a1', 'ASSISTANT', 'Toplam 450', { questionId: 'q1', truncated: true, intent: 'document' }) }) });
    attach(panel, photo);
    await type(panel, 'Toplam ne?');
    await userEvent.click(await panel.findByRole('button', { name: 'Onayla ve gönder' }));
    expect(await panel.findByText('Yanıt uzunluk sınırında kesildi.')).toBeVisible();
  });

  it('üç dosya tek soruda gider: eklenir, biri kaldırılır, tutar hepsi için sorulur', async () => {
    const { api, panel } = await open({}, { fileQuestions: { ...overview.fileQuestions!, maxFiles: 3, pdfTotalBytes: 1500 } });
    const pick = (...files: File[]) => fireEvent.change(panel.getByTestId('ai-file'), { target: { files } });
    const png = new File(['de'], 'masa.png', { type: 'image/png' });
    const pdf = new File(['%PDF-1.4 /Type /Page '], 'kira.pdf', { type: 'application/pdf' });
    pick(photo, png);
    const card = within(await panel.findByRole('group', { name: 'Dosyayla soru' }));
    expect(card.getByText('1. fis.jpg')).toBeVisible();
    expect(card.getByText('2. masa.png')).toBeVisible();
    // Fatura taslağı tek dosyadan çıkar.
    expect(card.queryByRole('button', { name: 'Fatura taslağı çıkar' })).toBeNull();
    pick(pdf, photo);
    expect(await panel.findByText('Bir soruya en çok 3 dosya eklenir.')).toBeVisible();
    pick(pdf);
    expect(await card.findByText('3. kira.pdf')).toBeVisible();
    expect(panel.queryByText('Bir soruya en çok 3 dosya eklenir.')).toBeNull();
    expect(card.queryByRole('button', { name: /Dosya ekle/ })).toBeNull();
    await type(panel, 'Karşılaştır');
    await card.findByText('Bu soru en çok 73 kredi harcar.');
    expect(api.find('POST', '/ai/runs/file/quote')[0].body).toMatchObject({ files: [{ mimeType: 'image/jpeg', size: 3 }, { mimeType: 'image/png', size: 2 }, { mimeType: 'application/pdf', size: 21, pages: 1 }] });
    // Dosya kaldırılınca eski tutar düşer.
    await userEvent.click(card.getByRole('button', { name: 'masa.png dosyasını kaldır' }));
    expect(card.queryByText('Bu soru en çok 73 kredi harcar.')).toBeNull();
    await userEvent.click(card.getByRole('button', { name: 'Tutarı göster' }));
    await userEvent.click(await card.findByRole('button', { name: 'Onayla ve gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/runs/file')).toHaveLength(1));
    const form = api.find('POST', '/ai/runs/file')[0].body as FormData;
    expect((form.getAll('file') as File[]).map((f) => f.name)).toEqual(['fis.jpg', 'kira.pdf']);
    expect(form.get('fileName')).toBe('fis.jpg, kira.pdf');
  });

  it('metin belgesi fotoğrafın yanında gider; fotoğraf kaldırılınca kendi yoluna döner; gönderilen dosya sohbetten açılır', async () => {
    const { api, panel } = await open({}, { fileQuestions: { ...overview.fileQuestions!, maxFiles: 3, textTotalBytes: 1000 } });
    const pick = (...files: File[]) => fireEvent.change(panel.getByTestId('ai-file'), { target: { files } });
    const list = Object.assign(new File(['Un\t12'], 'liste.txt', { type: 'text/plain' }), { text: async () => 'Un\t12' });
    pick(list);
    expect(await panel.findByText('Belge: liste.txt')).toBeVisible();
    pick(photo);
    const card = await panel.findByRole('group', { name: 'Dosyayla soru' });
    // Önce fotoğraf numaralanır.
    expect(within(card).getByText('1. fis.jpg')).toBeVisible();
    expect(within(card).getByText('2. liste.txt')).toBeVisible();
    expect(panel.queryByText('Belge: liste.txt')).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'fis.jpg dosyasını kaldır' }));
    expect(await panel.findByText('Belge: liste.txt')).toBeVisible();
    expect(panel.queryByRole('group', { name: 'Dosyayla soru' })).toBeNull();
    pick(photo);
    await panel.findByText('2. liste.txt');
    pick(Object.assign(new File(['x'], 'uzun.txt', { type: 'text/plain' }), { text: async () => 'x'.repeat(1001) }));
    expect(await panel.findByText(/birlikte tek soruya sığmıyor/)).toBeVisible();

    fireEvent.change(panel.getByLabelText('Sorunuzu yazın'), { target: { value: 'Karşılaştır' } });
    fireEvent.click(panel.getByRole('button', { name: 'Tutarı göster' }));
    fireEvent.click(await panel.findByRole('button', { name: 'Onayla ve gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/runs/file')).toHaveLength(1));
    expect(api.find('POST', '/ai/runs/file/quote')[0].body).toMatchObject({ files: [{ mimeType: 'image/jpeg' }, { mimeType: 'text/plain', size: 5 }] });
    const form = api.find('POST', '/ai/runs/file')[0].body as FormData;
    expect((form.getAll('file') as File[]).map((f) => [f.name, f.type])).toEqual([['fis.jpg', 'image/jpeg'], ['liste.txt', 'text/plain']]);

    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const urls: Blob[] = [];
    const before = URL.createObjectURL;
    URL.createObjectURL = (b) => `blob:${urls.push(b as Blob)}`;
    fireEvent.click(await panel.findByRole('button', { name: 'liste.txt dosyasını aç' }));
    expect(opened).toHaveBeenCalledWith('blob:1', '_blank', 'noopener');
    expect(urls[0]!.type).toBe('text/plain;charset=utf-8');
    opened.mockRestore();
    URL.createObjectURL = before;
  });

  it('fotoğraf kaldırılınca kalan belgeler birlikte sığmıyorsa söyler; biri kaldırılana kadar soru gitmez', async () => {
    const { panel } = await open({}, { fileQuestions: { ...overview.fileQuestions!, maxFiles: 3, maxBytes: 200_000, textTotalBytes: 120_000 } });
    const pick = (...files: File[]) => fireEvent.change(panel.getByTestId('ai-file'), { target: { files } });
    const csv = (name: string) => Object.assign(new File(['a'], name, { type: 'text/plain' }), { text: async () => 'x'.repeat(55_000) });
    pick(photo);
    await panel.findByText(/fis\.jpg/);
    pick(csv('bir.txt'));
    await panel.findByText('2. bir.txt');
    pick(csv('iki.txt'));
    await panel.findByText('3. iki.txt');
    fireEvent.click(panel.getByRole('button', { name: 'fis.jpg dosyasını kaldır' }));
    expect(await panel.findByText(/birlikte tek soruya sığmıyor/)).toBeVisible();
    fireEvent.change(panel.getByLabelText('Sorunuzu yazın'), { target: { value: 'Karşılaştır' } });
    expect(panel.getByRole('button', { name: 'Gönder' })).toBeDisabled();
    fireEvent.click(within(panel.getByText('Belge: iki.txt').closest('.MuiChip-root') as HTMLElement).getByTestId('CancelIcon'));
    expect(panel.queryByText(/birlikte tek soruya sığmıyor/)).toBeNull();
    expect(panel.getByRole('button', { name: 'Gönder' })).toBeEnabled();
  });

  it('metin belgesi fotoğrafla karışmaz; eski sunucuda tek dosya eklenir', async () => {
    const { panel } = await open();
    const pick = (...files: File[]) => fireEvent.change(panel.getByTestId('ai-file'), { target: { files } });
    pick(photo, new File(['a'], 'not.txt', { type: 'text/plain' }));
    expect(await panel.findByText(/başka tür belgeyle aynı soruya eklenmez/)).toBeVisible();
    pick(photo, photo);
    expect(await panel.findByText('Bir soruya en çok 1 dosya eklenir.')).toBeVisible();
    pick(photo);
    const card = within(await panel.findByRole('group', { name: 'Dosyayla soru' }));
    expect(card.queryByRole('button', { name: /Dosya ekle/ })).toBeNull();
    expect(panel.getByRole('button', { name: 'Belge ekle' })).toBeDisabled();
  });

  it('uzun dosya adları sohbette 120 karaktere sığar, uzantı görünür kalır', () => {
    const names = questionFileNames(['a'.repeat(90) + '.jpg', 'b.pdf', 'c'.repeat(90) + '.png']);
    expect(names.length).toBeLessThanOrEqual(120);
    expect(names).toMatch(/^a+….*\.jpg, b\.pdf, c+….*\.png$/);
  });
});
