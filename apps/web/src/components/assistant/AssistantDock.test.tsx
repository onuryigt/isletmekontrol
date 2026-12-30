/** Asistanı yanda açık tutma, sesle yazma ve yanıttaki tabloyu indirme. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AiMessage, AiOverview } from '../../lib/ai';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const saved = vi.hoisted(() => [] as { blob: Blob; name: string }[]);
vi.mock('../../lib/download', () => ({ saveBlob: (blob: Blob, name: string) => saved.push({ blob, name }) }));

const CHAT = 'cccccccc-0000-4000-8000-000000000001';
const overview: AiOverview = {
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: true,
  features: { assistant: true, freeText: true, document: true, invoiceRead: false, shiftExplain: false, connections: false },
  models: [], balance: { period: '2026-12', balance: 98, monthly: { granted: 100, used: 2, remaining: 98 }, extra: 0, low: false, exhausted: false },
  monthlyCredits: 100, me: { used: 2, limit: null }, retentionDays: 90, settings: null, presets: [], categories: [], backgroundAnswers: { pollSeconds: 0.02 },
};
const message = (id: string, role: AiMessage['role'], content: string, over: Partial<AiMessage> = {}): AiMessage => ({
  id, role, content, sources: [], table: null, suggestions: null, intent: null, model: null, credits: 0, attachmentName: null, createdAt: '2026-12-28T07:00:00.000Z', ...over,
});
const messages = [
  message('q1', 'USER', 'Günlere göre ciro'),
  message('a1', 'ASSISTANT', 'İki günün cirosu.', { questionId: 'q1', table: { columns: ['Gün', 'Ciro'], rows: [['=Pzt', '1.200,00'], ['Sal', '900,00']] } }),
];

function start(path = '/panel', extra: Record<string, unknown> = {}) {
  const access = ownerAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  return renderApp(path, {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access), 'GET /ai': overview, 'GET /ai/unread-count': { unread: 0 },
      'GET /ai/conversations': { retentionDays: 90, topics: [], archivedCount: 0, unread: 0, items: [{ id: CHAT, title: 'Ciro', model: null, topic: 'SALES', archivedAt: null, messageCount: 2, creditsUsed: 0, lastMessageAt: '2026-12-28T07:00:00.000Z', createdAt: '2026-12-28T07:00:00.000Z', unreadCount: 0, running: false, effort: null }] },
      [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Ciro', effort: 'high', messages, run: null }, ...extra,
    },
  });
}
const openPanel = async () => userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));

const textOf = (blob: Blob) => new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(blob); });

const realMedia = window.matchMedia;
/** Geniş ekran: `min-width` soruları tutar. */
const wide = () => {
  window.matchMedia = ((q: string) => ({ ...realMedia(q), matches: /min-width/.test(q) && !/max-width/.test(q), addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as typeof window.matchMedia;
};
beforeEach(() => { localStorage.clear(); saved.length = 0; window.innerWidth = 1600; });
afterEach(() => { window.matchMedia = realMedia; window.innerWidth = 1024; delete (window as { SpeechRecognition?: unknown }).SpeechRecognition; });

describe('asistan yanda açık kalır', () => {
  it('geniş ekranda yana sabitlenir, sayfa değişince ve yenilenince açık kalır, genişliği klavyeyle değişir', async () => {
    wide();
    const user = userEvent.setup();
    const first = start();
    await openPanel();
    await user.click(await screen.findByRole('button', { name: 'Yanda açık tut' }));
    const dock = await screen.findByRole('complementary', { name: 'Asistan' });
    expect(screen.queryByRole('dialog', { name: 'Asistan' })).not.toBeInTheDocument();
    const width = () => document.documentElement.style.getPropertyValue('--assistant-dock');
    expect(width()).toBe('416px');
    const edge = within(dock).getByRole('separator', { name: 'Asistan genişliği' });
    fireEvent.keyDown(edge, { key: 'ArrowLeft' });
    expect(width()).toBe('448px');
    // Sayfaya en az 720 piksel kalır.
    fireEvent.keyDown(edge, { key: 'End' });
    expect(width()).toBe('612px');
    fireEvent.keyDown(edge, { key: 'Home' });
    expect(width()).toBe('416px');
    fireEvent.keyDown(edge, { key: 'ArrowLeft' });

    const before = screen.getByTestId('location').textContent;
    await user.click(screen.getAllByRole('link').find((a) => a.getAttribute('href')?.startsWith('/panel/'))!);
    await waitFor(() => expect(screen.getByTestId('location').textContent).not.toBe(before));
    expect(await screen.findByRole('complementary', { name: 'Asistan' })).toBeInTheDocument();
    first.unmount();
    expect(width()).toBe('');

    start();
    const again = await screen.findByRole('complementary', { name: 'Asistan' });
    expect(width()).toBe('448px');
    // Yüklenirken görünen kapatma düğmesi, panel gelince yerini başlıktakine bırakır.
    await within(again).findByRole('button', { name: 'Yandan ayır' });
    await user.click(within(again).getByRole('button', { name: 'Asistanı kapat' }));
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Asistan' })).not.toBeInTheDocument());
    expect(width()).toBe('');
  });

  it('dar ekranda sabitleme düğmesi çıkmaz', async () => {
    start();
    await openPanel();
    await screen.findByLabelText('Sorunuzu yazın');
    expect(screen.queryByRole('button', { name: 'Yanda açık tut' })).not.toBeInTheDocument();
  });
});

describe('sesle sorma', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  afterEach(() => {
    if (original) Object.defineProperty(navigator, 'mediaDevices', original);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
  });
  type Rec = { continuous: boolean; interimResults: boolean; onresult(e: unknown): void; onerror(e: { error: string }): void; onend(): void; start(): void; stop: ReturnType<typeof vi.fn> };
  const speech = () => {
    const made: Rec[] = [];
    (window as { SpeechRecognition?: unknown }).SpeechRecognition = class {
      stop = vi.fn(() => (this as unknown as Rec).onend());
      abort = vi.fn();
      start = vi.fn();
      constructor() { made.push(this as unknown as Rec); }
    };
    return made;
  };
  const result = (text: string, isFinal: boolean) => Object.assign([{ transcript: text }], { isFinal });

  it('durdurana kadar dinler, kesinleşen sözleri ekler, konuşurken yazılanı gösterir', async () => {
    const made = speech();
    const user = userEvent.setup();
    start();
    await openPanel();
    await user.click(await screen.findByRole('button', { name: 'Sesle sor' }));
    expect(made[0].continuous).toBe(true);
    act(() => made[0].onresult({ resultIndex: 0, results: [result('bugünkü', false)] }));
    expect(screen.getByText('bugünkü')).toBeInTheDocument();
    act(() => made[0].onresult({ resultIndex: 0, results: [result('bugünkü ciro', true)] }));
    act(() => made[0].onresult({ resultIndex: 1, results: [result('bugünkü ciro', true), result(' ne kadar', true)] }));
    expect(screen.getByLabelText('Sorunuzu yazın')).toHaveValue('bugünkü ciro ne kadar');
    await user.click(screen.getByRole('button', { name: 'Dinlemeyi bitir' }));
    expect(made[0].stop).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sesle sor' })).toBeInTheDocument();
  });

  it('konuşma dili panelden ayrı seçilir, hatırlanır ve panelin diline dönülür', async () => {
    localStorage.removeItem('ik.asistan.konusma-dili');
    const made = speech();
    const lang = (i: number) => (made[i] as unknown as { lang: string }).lang;
    const user = userEvent.setup();
    start();
    await openPanel();
    await user.click(await screen.findByRole('button', { name: 'Konuşma dili: Panelin dili' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Özbekçe' }));
    await user.click(await screen.findByRole('button', { name: 'Sesle sor' }));
    expect(lang(0)).toBe('uz-UZ');
    // Dinlerken dil değişmez; tarayıcı dili tanımazsa ne yapılacağı yazar.
    expect(screen.getByRole('button', { name: 'Konuşma dili: Özbekçe' })).toBeDisabled();
    act(() => { made[0].onerror({ error: 'language-not-supported' }); made[0].onend(); });
    expect(screen.getByText(/Başka bir konuşma dili seçin/)).toBeInTheDocument();
    expect(localStorage.getItem('ik.asistan.konusma-dili')).toBe('uz');
    await user.click(screen.getByRole('button', { name: 'Konuşma dili: Özbekçe' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Panelin dili' }));
    expect(screen.queryByText(/Başka bir konuşma dili seçin/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sesle sor' }));
    expect(lang(1)).toMatch(/^tr/);
    expect(localStorage.getItem('ik.asistan.konusma-dili')).toBeNull();
  });

  it('dinleme iptal edilince söylenen silinir, önceden yazılan metin geri gelir', async () => {
    const made = speech();
    start();
    await openPanel();
    const box = await screen.findByLabelText('Sorunuzu yazın');
    await userEvent.type(box, 'Dünkü');
    await userEvent.click(screen.getByRole('button', { name: 'Sesle sor' }));
    act(() => made[0].onresult({ resultIndex: 0, results: [result('yanlış anlaşılan', true)] }));
    expect(box).toHaveValue('Dünkü yanlış anlaşılan');
    await userEvent.click(screen.getByRole('button', { name: 'Dinlemeyi iptal et' }));
    expect(box).toHaveValue('Dünkü');
    // İptalden sonra gelen söz yazılmaz.
    act(() => made[0].onresult({ resultIndex: 1, results: [result('yanlış anlaşılan', true), result('geç kalan', true)] }));
    expect(box).toHaveValue('Dünkü');
    expect(screen.queryByText('Dinleniyor…')).toBeNull();
  });

  it('dinlerken elle yazılan, iptalde silinmez', async () => {
    const made = speech();
    start();
    await openPanel();
    const box = await screen.findByLabelText('Sorunuzu yazın');
    await userEvent.click(screen.getByRole('button', { name: 'Sesle sor' }));
    await userEvent.type(box, 'Elle');
    act(() => made[0].onresult({ resultIndex: 0, results: [result('sesle', true)] }));
    await userEvent.click(screen.getByRole('button', { name: 'Dinlemeyi iptal et' }));
    expect(box).toHaveValue('Elle');
  });

  it.each([
    ['not-allowed', /Mikrofon izni verilmedi/],
    ['audio-capture', /Mikrofon bulunamadı/],
    ['network', /internet bağlantısı/],
    ['language-not-supported', /bu dilde/],
    ['no-speech', /Ses duyulmadı/],
  ])('%s hatasında ne yapılacağını yazar', async (error, text) => {
    const made = speech();
    start();
    await openPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Sesle sor' }));
    act(() => { made[0].onerror({ error }); made[0].onend(); });
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('sesle soru sürerken mikrofon denemesi başlatmaz', async () => {
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    speech();
    start();
    await openPanel();
    const check = await screen.findByRole('button', { name: 'Mikrofonu dene' });
    await userEvent.click(screen.getByRole('button', { name: 'Sesle sor' }));
    expect(check).toBeDisabled();
    expect(getUserMedia).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Dinlemeyi bitir' }));
    expect(check).toBeEnabled();
  });

  it('sesli soru desteği olmasa da yalnız dokununca izin ister ve geç gelen akışı kapatır', async () => {
    let allow!: (stream: unknown) => void;
    const getUserMedia = vi.fn(() => new Promise(resolve => { allow = resolve; }));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    start();
    await openPanel();
    const button = await screen.findByRole('button', { name: 'Mikrofonu dene' });
    expect(getUserMedia).not.toHaveBeenCalled();
    await userEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Mikrofonu dene' });
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    const stop = vi.fn();
    await act(async () => { allow({ getTracks: () => [{ stop }] }); });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('aygıt listesi alınamazsa pencere açıkken bile mikrofonu bırakır', async () => {
    const stop = vi.fn();
    const getUserMedia = async () => ({ getTracks: () => [{ stop }], getAudioTracks: () => [] });
    const enumerateDevices = vi.fn().mockRejectedValue(new Error('liste yok'));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia, enumerateDevices } });
    start();
    await openPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Mikrofonu dene' }));
    expect(await screen.findByText(/Mikrofon açılamadı/)).toBeVisible();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe('yanıtı indirme', () => {
  it('tablo Excel ve CSV olarak, açık grafik SVG olarak iner', async () => {
    const user = userEvent.setup();
    start();
    await openPanel();
    await user.click(await screen.findByRole('button', { name: 'Ciro' }));
    const answer = within(await screen.findByTestId('ai-answer'));
    await user.click(answer.getByRole('button', { name: 'Tablo' }));
    await user.click(answer.getByRole('button', { name: 'Yanıtı indir' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Tablo: Excel', 'Tablo: CSV']);
    await user.click(screen.getByRole('menuitem', { name: 'Tablo: CSV' }));
    expect(saved[0].name).toMatch(/\.csv$/);
    // Formül gibi başlayan hücre çalışmaz hâle gelir.
    expect(await textOf(saved[0].blob)).toContain("'=Pzt;1.200,00");

    await user.click(answer.getByRole('button', { name: 'Çizgi' }));
    await user.click(answer.getByRole('button', { name: 'Yanıtı indir' }));
    await user.click(screen.getByRole('menuitem', { name: 'Grafik: SVG' }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1].name).toMatch(/\.svg$/);
    expect(await textOf(saved[1].blob)).toContain('<svg');
  });
});

describe('uzun sohbet', () => {
  const chat = (from: number, count: number, tokens: number) => ({
    id: CHAT, title: 'Ciro', effort: null, run: null, older: { count, inputTokens: tokens, outputTokens: 0 },
    messages: Array.from({ length: 41 - from }, (_, i) => i + from).flatMap((n) => [
      message(`q${n}`, 'USER', `Soru ${n}`), message(`a${n}`, 'ASSISTANT', `Yanıt ${n}`, { questionId: `q${n}`, inputTokens: 10, outputTokens: 0 }),
    ]),
  });
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    await openPanel();
    await user.click(await screen.findByRole('button', { name: 'Ciro' }));
  };

  it('son mesajlarla açılır, eskiler okunan yeri kaydırmadan üste eklenir; harcanan birim hepsini sayar', async () => {
    let let_go = () => {};
    const user = userEvent.setup();
    const { api } = start('/panel', {
      [`GET /ai/conversations/${CHAT}`]: ({ query }: { query: URLSearchParams }) =>
        query.get('last') === '40' ? chat(21, 40, 200) : new Promise((done) => { let_go = () => done(chat(1, 0, 0)); }),
    });
    await open(user);
    expect(await screen.findByText('Soru 40')).toBeInTheDocument();
    expect(screen.queryByText('Soru 20')).not.toBeInTheDocument();
    expect(screen.getByText(/Bu konuşmada 400 birim/)).toBeInTheDocument();

    const older = screen.getByRole('button', { name: 'Eski mesajları göster (40)' });
    const box = older.parentElement!.parentElement!;
    let top = 60;
    Object.defineProperties(box, { scrollHeight: { get: () => 3000 }, clientHeight: { get: () => 500 } });
    box.style.overflowY = 'auto';
    box.scrollTop = 100;
    const row = box.querySelector('[aria-live="polite"]')!.firstElementChild!;
    expect(row).toHaveTextContent('Soru 21');
    row.getBoundingClientRect = () => ({ top }) as DOMRect;
    const jump = vi.fn();
    Element.prototype.scrollIntoView = jump;
    await user.click(older);
    // Beklerken okunan mesajlar yerinde durur, ikinci dokunuş yeni istek göndermez.
    expect(screen.getByText('Soru 40')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yükleniyor…' })).toBeDisabled();
    top = 2060;
    await act(async () => let_go());
    expect(await screen.findByText('Soru 1')).toBeInTheDocument();
    expect(box.scrollTop).toBe(2100);
    expect(jump).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Eski mesajları/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Bu konuşmada 400 birim/)).toBeInTheDocument();
    expect(api.find('GET', `/ai/conversations/${CHAT}`).map((c) => c.query.get('last'))).toEqual(['40', '80']);
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('eski mesajlar gelmezse okunan sohbet kalır ve yeniden denenir', async () => {
    let fail = true;
    const user = userEvent.setup();
    start('/panel', {
      [`GET /ai/conversations/${CHAT}`]: ({ query }: { query: URLSearchParams }) =>
        query.get('last') === '40' ? chat(21, 40, 200) : fail ? { status: 400, body: { message: 'Şu an açılamadı.' } } : chat(1, 0, 0),
    });
    await open(user);
    await user.click(await screen.findByRole('button', { name: 'Eski mesajları göster (40)' }));
    expect(await screen.findByText('Şu an açılamadı.')).toBeInTheDocument();
    expect(screen.getByText('Soru 40')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Eski mesajları göster (40)' }));
    expect(await screen.findByText('Soru 1')).toBeInTheDocument();
  });
});
