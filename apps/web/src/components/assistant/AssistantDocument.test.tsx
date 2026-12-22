import { configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AiOverview } from '../../lib/ai';
import { VIEW_KEY } from '../../lib/session';
import { ACCOUNT_ID, BUSINESS_ID, accountSummary, ownerAccess, signedInRoutes, user, type Route } from '../../test/fakeApi';
import {
  APPROVAL, CONVERSATION, PDF, documentFile, documentLimit, documentOffer, documentStatus,
} from '../../test/documentFixtures';
import { renderApp } from '../../test/render';

// İlk testte bütün panel yüklenir; yoğun makinede bu varsayılan 5 saniyeyi aşabiliyor.
configure({ asyncUtilTimeout: 12_000 });
vi.setConfig({ testTimeout: 60_000 });

type Entry = NonNullable<AiOverview['fileQuestion']>;
const entry: Entry = { enabled: true, reason: null, message: null, limits: documentLimit() };
const closed = (reason: string, message: string): Entry => ({ enabled: false, reason, message, limits: documentLimit() });
const overview = (fileQuestion: Entry | undefined, extra: Partial<AiOverview> = {}): AiOverview => ({
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: false,
  features: { assistant: true, freeText: true, document: true, invoiceRead: true, shiftExplain: false, connections: false },
  models: [], balance: { period: '2026-12', balance: 400, monthly: { granted: 500, used: 100, remaining: 400 }, extra: 0, low: false, exhausted: false },
  monthlyCredits: 500, me: { used: 100, limit: null }, retentionDays: 90, settings: null,
  presets: [], categories: [], ...(fileQuestion ? { fileQuestion } : {}), ...extra,
});
const saved = (id: string, role: string, content: string) => ({
  id, role, content, sources: [], table: null, suggestions: null, intent: 'document', model: null, credits: 0,
  attachmentName: null, createdAt: '2026-12-21T07:30:00.000Z',
});
const storageKey = 'ik.document.' + JSON.stringify([ACCOUNT_ID, user.id, 'm-owner']);

const ASK = 'PDF veya fotoğraf hakkında sor';
const RESUME = 'Sonucu tekrar kontrol et';
const INVOICE = "Fatura fotoğrafı ya da PDF'inden taslak";
const STATUS = `GET /ai/file-questions/${APPROVAL}`;

async function open(o: AiOverview, extra: Record<string, Route> = {}, who: { account?: string; member?: string; user?: string } = {}) {
  const access = ownerAccess();
  const accountId = who.account ?? ACCOUNT_ID;
  access.account = { ...access.account, id: accountId };
  access.membershipId = who.member ?? access.membershipId;
  access.permissions.AI_USE = 'ACCOUNT';
  access.permissions.INVOICE_CREATE = 'ACCOUNT';
  const { api, unmount } = renderApp('/panel', {
    accountId, token: 'token',
    routes: {
      ...signedInRoutes(access), 'GET /ai': o,
      'GET /me': { user: { ...user, id: who.user ?? user.id }, accounts: [accountSummary(access)] },
      [`GET /ai/conversations/${CONVERSATION}`]: { id: CONVERSATION, messages: [saved('q', 'USER', 'Özetle'), saved('a', 'ASSISTANT', 'Belgenin yanıtı')] },
      ...extra,
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
  const panel = within(await screen.findByRole('dialog', { name: 'Asistan' }));
  const input = await panel.findByLabelText('Sorunuzu yazın');
  const asked = () => api.calls.filter(c => c.path.startsWith('/ai/file-questions')).map(c => c.method + ' ' + c.path);
  return { api, panel, input, asked, unmount };
}
const pickPdf = (target: Element) => fireEvent.change(target, { target: { files: [documentFile(PDF, 'belge.pdf', 'application/pdf')] } });
const questionDialog = async (name: string) => within(await screen.findByRole('dialog', { name }));

/** Dosyayı seçer, ücretsiz tutarı alır ve onaylar. */
async function askDocument(panel: Awaited<ReturnType<typeof open>>['panel']) {
  await userEvent.click(panel.getByRole('button', { name: ASK }));
  const choose = await questionDialog(ASK);
  pickPdf(document.querySelector('[role=dialog] input[type=file][accept="image/jpeg,image/png,image/webp,application/pdf"]')!);
  await waitFor(() => expect(choose.getByRole('button', { name: 'Kredi tutarını göster' })).toBeEnabled());
  await userEvent.click(choose.getByRole('button', { name: 'Kredi tutarını göster' }));
  const confirm = await questionDialog('Kredi onayı');
  await userEvent.click(confirm.getByRole('checkbox'));
  await userEvent.click(confirm.getByRole('button', { name: 'Onayla ve gönder' }));
}

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('Asistanda belge sorusu ile fatura taslağının ayrılması', () => {
  it('ek düğmesinde soru, metin ve fatura yollarını ayrı sunar; PDF kendiliğinden faturaya gitmez', async () => {
    const { panel, api } = await open(overview(entry));
    await userEvent.click(panel.getByRole('button', { name: 'Belge ekle' }));
    expect((await screen.findAllByRole('menuitem')).map(m => m.textContent)).toEqual([ASK, 'Metin dosyası ekle', INVOICE]);
    await userEvent.keyboard('{Escape}');
    expect(panel.getByTestId('ai-file').getAttribute('accept')).not.toMatch(/pdf|image/);
    // Dosya penceresinin süzgeci aşılsa da fatura taslağı açılmaz.
    pickPdf(panel.getByTestId('ai-file'));
    expect(await panel.findByRole('alert')).toBeVisible();
    expect(panel.queryByTestId('ai-invoice-draft')).toBeNull();
    // Açıkça seçilen fatura yolu eskisi gibi çalışır ve bu sırada belge sorusu açılmaz.
    pickPdf(panel.getByTestId('ai-invoice-file'));
    expect(await panel.findByTestId('ai-invoice-draft')).toBeVisible();
    expect(panel.queryByRole('button', { name: ASK })).toBeNull();
    expect(api.calls.filter(c => c.method !== 'GET')).toEqual([]);
  });

  it('alanı göndermeyen eski sunucuda belge sorusu sunmaz, PDF için fatura yolunu korur', async () => {
    const { panel, asked } = await open(overview(undefined));
    expect(panel.queryByRole('button', { name: ASK })).toBeNull();
    pickPdf(panel.getByTestId('ai-file'));
    expect(await panel.findByTestId('ai-invoice-draft')).toBeVisible();
    expect(asked()).toEqual([]);
  });
});

describe('Asistanda belge sorusunun açılması ve yanıtı', () => {
  it('seçilen modeli ve yazılan soruyu kontrole taşır, tamamlanınca konuşmayı açıp taslağı temizler', async () => {
    const model = {
      key: 'derin', label: 'Derin', provider: 'fake', providerLabel: 'Örnek', speed: 1, creditMultiplier: 1, recommended: false, description: '',
    };
    const { panel, input, api, asked } = await open(overview(entry, { models: [model] }), {
      'POST /ai/file-questions': () => documentOffer({ model: { key: 'derin', label: 'Derin' } }),
      [`POST /ai/file-questions/${APPROVAL}/run`]: () => documentStatus('DONE'),
    });
    await userEvent.click(panel.getByRole('combobox', { name: /model/i }));
    await userEvent.click(await screen.findByRole('option', { name: /Derin/ }));
    fireEvent.change(input, { target: { value: 'Belgeyi özetle' } });
    await askDocument(panel);
    expect(await screen.findByText('Belgenin yanıtı')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kredi onayı' })).toBeNull());
    expect(panel.getByLabelText('Sorunuzu yazın')).toHaveValue('');
    expect(api.find('POST', '/ai/file-questions')[0]!.body).toMatchObject({ model: 'derin', text: 'Belgeyi özetle' });
    expect(asked()).toEqual(['POST /ai/file-questions', `POST /ai/file-questions/${APPROVAL}/run`]);
    // Belge sorusu normal sohbet isteği olarak ikinci kez ücretlendirilmez.
    expect(api.find('POST', '/ai/ask')).toHaveLength(0);
  });

  it.each([
    ['kendi anahtarı', overview(closed('OWN_KEY', 'Kendi anahtarınız etkin.'), { ownKey: { label: 'Anahtar' } as unknown as AiOverview['ownKey'] }), 'Kendi anahtarınız etkin.'],
    ['salt okunur hesap', overview(closed('ACCOUNT_READ_ONLY', 'Hesabınız salt okunur.')), 'Hesabınız salt okunur.'],
  ])('%s: nedeni gösterir, düğme sunmaz', async (_name, o, message) => {
    const { panel, asked } = await open(o);
    expect(await panel.findByText(message)).toBeVisible();
    expect(panel.queryByRole('button', { name: ASK })).toBeNull();
    expect(asked()).toEqual([]);
  });

  it('güvenli bağlantı yoksa nedenini söyler, düğme sunmaz', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => APPROVAL, getRandomValues: (v: Uint8Array) => v });
    const { panel } = await open(overview(entry));
    expect(await panel.findByText('Belge soruları için güvenli bağlantı gerekiyor.')).toBeVisible();
    expect(panel.queryByRole('button', { name: ASK })).toBeNull();
  });

  it('destek görünümünde bekleyen onay olsa bile soru ve sonuç yolu açılmaz', async () => {
    sessionStorage.setItem(storageKey, APPROVAL);
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({
      token: 'view', accountId: ACCOUNT_ID, accountName: 'Örnek', sessionId: 'v', expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }));
    const { panel, asked } = await open(overview(entry));
    expect(panel.getByText('Salt okunur görüntüleme')).toBeVisible();
    await waitFor(() => expect(panel.getByRole('button', { name: 'Belge ekle' })).toBeDisabled());
    expect(panel.queryByRole('button', { name: ASK })).toBeNull();
    expect(panel.queryByRole('button', { name: RESUME })).toBeNull();
    expect(asked()).toEqual([]);
  });
});

describe('Asistanda yarım kalan belge sorusu', () => {
  it('hesap salt okunurken yanıt hazır olunca taslağı ve açık sohbeti korur, yanıtın yerini söyler', async () => {
    sessionStorage.setItem(storageKey, APPROVAL);
    const { panel, input, asked } = await open(overview(closed('ACCOUNT_READ_ONLY', 'Hesabınız salt okunur.')), {
      [STATUS]: () => documentStatus('DONE'),
    });
    fireEvent.change(input, { target: { value: 'Yeni taslak' } });
    expect(asked()).toEqual([]);
    await userEvent.click(await panel.findByRole('button', { name: RESUME }));
    expect(await panel.findByText('Belge yanıtı hazır. Taslağınız burada kaldı. Yanıtı konuşma geçmişinden açabilirsiniz.')).toBeVisible();
    expect(screen.queryByText('Belgenin yanıtı')).toBeNull();
    expect(panel.getByLabelText('Sorunuzu yazın')).toHaveValue('Yeni taslak');
    expect(asked()).toEqual([STATUS]);
    expect(sessionStorage.getItem(storageKey)).toBeNull();
    await waitFor(() => expect(panel.queryByRole('button', { name: RESUME })).toBeNull());
  });

  it.each([
    ['hesap', { account: BUSINESS_ID }], ['kullanıcı', { user: 'u2' }], ['üyelik', { member: 'm-baska' }],
  ])('aynı sekmede %s değişince bekleyen onayı yeni oturuma taşımaz, sahibine geri sunar', async (_name, who) => {
    const answers = {
      'POST /ai/file-questions': () => documentOffer(),
      [`POST /ai/file-questions/${APPROVAL}/run`]: () => { throw new TypeError('ağ yok'); },
      [STATUS]: () => documentStatus('RUNNING'),
    };
    const first = await open(overview(entry), answers);
    fireEvent.change(first.input, { target: { value: 'Belgeyi özetle' } });
    await askDocument(first.panel);
    await waitFor(() => expect(first.asked()).toContain(STATUS));
    first.unmount();

    const other = await open(overview(entry), answers, who);
    expect(await other.panel.findByRole('button', { name: ASK })).toBeEnabled();
    expect(other.panel.queryByRole('button', { name: RESUME })).toBeNull();
    expect(other.asked()).toEqual([]);
    other.unmount();

    const owner = await open(overview(entry), answers);
    expect(await owner.panel.findByRole('button', { name: RESUME })).toBeEnabled();
  });
});

it.each([
  ['FAILED', 'İşlem tamamlanamadı. Kredi kesilmedi.'], ['EXPIRED', 'İşlem tamamlanamadı. Kredi kesilmedi.'],
  ['DONE', 'İşlem tamamlandı. Konuşma artık mevcut değil.'],
] as const)('salt okunur hesapta %s sonucunu ekranda bırakır', async (final, text) => {
  sessionStorage.setItem(storageKey, APPROVAL);
  const o = overview(closed('ACCOUNT_READ_ONLY', 'Hesabınız salt okunur.'));
  let asked = false;
  const { panel } = await open(o, {
    'GET /ai': () => ({ ...o, balance: { ...o.balance, balance: asked ? 400 : 281 } }),
    [STATUS]: () => { asked = true; return documentStatus(final, { conversationId: null }); },
  });
  await userEvent.click(await panel.findByRole('button', { name: RESUME }));
  await waitFor(() => expect(sessionStorage.getItem(storageKey)).toBeNull());
  await new Promise(done => setTimeout(done, 1500));
  expect(screen.getByText(text)).toBeVisible();
});

it('taslak yokken yarım kalan sorunun yanıtını açar', async () => {
  sessionStorage.setItem(storageKey, APPROVAL);
  const { panel } = await open(overview(closed('ACCOUNT_READ_ONLY', 'Hesabınız salt okunur.')), {
    [STATUS]: () => documentStatus('DONE'),
  });
  await userEvent.click(await panel.findByRole('button', { name: RESUME }));
  expect(await screen.findByText('Belgenin yanıtı')).toBeVisible();
});
