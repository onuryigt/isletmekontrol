import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApi, type Api } from '../../api/client';
import { fakeApi, reply, type Route } from '../../test/fakeApi';
import {
  APPROVAL, APPROVAL_2, CONVERSATION, PDF, PNG, documentFile, documentLimit, documentOffer, documentStatus,
} from '../../test/documentFixtures';
import { DocumentQuestion } from './DocumentQuestion';
import type { DocumentLimits } from './documentRequest';

const session = vi.hoisted(() => ({ api: undefined as unknown }));
vi.mock('../../lib/session', () => ({ useSession: () => ({ api: session.api as Api }) }));

// Paylaşılan yoğun makinede tek bir duraklama testi yarıda kesip sonrakileri de bozmasın (CI ile aynı süre).
vi.setConfig({ testTimeout: 30_000 });

const KEY = 'ik.document.test';
const CHECK = 'POST /ai/file-questions';
const run = (id = APPROVAL) => `POST /ai/file-questions/${id}/run`;
const status = (id = APPROVAL) => `GET /ai/file-questions/${id}`;
const offline = () => { throw new TypeError('ağ yok'); };
const UNKNOWN = /İşlem sonucu doğrulanamadı/;
const CHECKING = 'İşlemin sonucu kontrol ediliyor…';
const NOT_CHARGED = 'İşlem tamamlanamadı. Kredi kesilmedi.';

/**
 * Bileşenin saati sahtedir ve yalnız `wait` ile ilerler. Dosya özeti ise ayrı iş parçacığında hesaplanır;
 * yoğun makinede tur saymak, makine duraklarsa da süre saymak yetmediği için `until` ikisini birlikte arar.
 */
const flush = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise(done => setImmediate(done)); });
async function until(done: () => unknown) {
  const end = performance.now() + 8000;
  for (let turn = 0; turn < 200 || performance.now() < end; turn++) {
    await flush();
    try { if (done()) return; } catch { /* henüz görünmedi */ }
  }
  expect(done()).toBeTruthy();
}
async function wait(ms: number) {
  for (let left = ms; left > 0; left -= 500) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(500, left)); });
    await flush();
  }
}

function open(routes: Record<string, Route>, o: { limits?: DocumentLimits | null; conversation?: string } = {}) {
  const fake = fakeApi({ [CHECK]: () => documentOffer(), ...routes });
  session.api = createApi({ getToken: () => 'token', getAccountId: () => 'hesap', fetchImpl: fake.fetchImpl });
  const client = new QueryClient();
  const invalidated = vi.spyOn(client, 'invalidateQueries');
  const onAnswer = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <QueryClientProvider client={client}>
      <DocumentQuestion limits={o.limits === undefined ? documentLimit() : o.limits} storageKey={KEY} model="auto"
        conversationId={o.conversation ?? null} initialText="Özetle" onAnswer={onAnswer} onClose={onClose} />
    </QueryClientProvider>,
  );
  const sent = (route: string) => fake.calls.filter(c => c.method + ' ' + c.path === route);
  return { ...view, calls: fake.calls, sent, onAnswer, onClose, invalidated };
}

const button = (name: string) => screen.getByRole('button', { name });
const press = async (name: string) => { fireEvent.click(button(name)); await flush(); };
const pick = async (file: File) => {
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } });
  await flush();
};
async function check(file = documentFile(PDF, 'sozlesme.pdf')) {
  await pick(file);
  await press('Kredi tutarını göster');
  await until(() => screen.getByRole('checkbox'));
}
async function approve() {
  fireEvent.click(screen.getByRole('checkbox'));
  await press('Onayla ve gönder');
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('belge sorusunda tek onay', () => {
  it('önce ücretsiz tutarı gösterir, dosyayı yalnız işaretlenip onaylanınca bir kez gönderir', async () => {
    const { calls, sent, onAnswer, invalidated } = open({ [run()]: () => documentStatus('DONE') }, { conversation: CONVERSATION });
    await check();
    expect(calls.map(c => c.method + ' ' + c.path)).toEqual([CHECK]);
    for (const text of ['Bu işlem için en fazla', '119 kredi', 'sozlesme.pdf', 'Dengeli Model']) {
      expect(screen.getByRole('dialog', { name: 'Kredi onayı' })).toHaveTextContent(text);
    }
    expect(screen.getByRole('dialog')).toHaveTextContent('sağlayıcıya gönderilir. Dosya saklanmaz.');
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(button('Onayla ve gönder')).toBeDisabled();
    expect(sessionStorage.getItem(KEY)).toBeNull();

    await approve();
    await until(() => onAnswer.mock.calls.length);
    expect(sent(run())).toHaveLength(1);
    const form = sent(run())[0]!.body as FormData;
    expect([form.get('text'), form.get('approvedCredits'), form.get('conversationId')]).toEqual(['Özetle', '119', CONVERSATION]);
    expect(onAnswer.mock.calls).toEqual([[CONVERSATION, false]]);
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['ai'] });
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('gönderim sürerken ikinci tıklamayı ve kapatmayı kabul etmez, sekmede yalnız onay kimliğini tutar', async () => {
    let finish!: (v: unknown) => void;
    const { sent, onAnswer, onClose } = open({ [run()]: () => new Promise(done => { finish = done; }) });
    await check();
    fireEvent.click(screen.getByRole('checkbox'));
    const send = button('Onayla ve gönder');
    act(() => { send.click(); send.click(); });
    await until(() => sent(run()).length);
    expect(button('Vazgeç')).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect({ ...sessionStorage }).toEqual({ [KEY]: APPROVAL });
    finish(documentStatus('DONE'));
    await until(() => onAnswer.mock.calls.length);
    expect(sent(run())).toHaveLength(1);
  });

  it('düzenleyince eski onayı atar, yeni kontrol ve yeni işaret ister', async () => {
    const offers = [documentOffer(), documentOffer({ approvalId: APPROVAL_2, maxCredits: 79 })];
    const { sent, onAnswer } = open({
      [CHECK]: () => offers.shift(), [run(APPROVAL_2)]: () => documentStatus('DONE', { approvalId: APPROVAL_2, maxCredits: 79 }),
    });
    await check();
    fireEvent.click(screen.getByRole('checkbox'));
    await press('Düzenle');
    expect(screen.queryByRole('button', { name: 'Onayla ve gönder' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Sorunuzu yazın'), { target: { value: 'Tutar ne kadar?' } });
    await press('Kredi tutarını göster');
    await until(() => screen.getByRole('checkbox'));
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(sent(CHECK).map(c => c.body.text)).toEqual(['Özetle', 'Tutar ne kadar?']);
    await approve();
    await until(() => onAnswer.mock.calls.length);
    expect(sent(run())).toHaveLength(0);
    expect((sent(run(APPROVAL_2))[0]!.body as FormData).get('approvedCredits')).toBe('79');
  });

  it('kredi yetmiyorsa nedeni gösterir, onay düğmesi sunmaz', async () => {
    open({ [CHECK]: () => documentOffer({
      status: 'BLOCKED', approvalId: null, expiresAt: null, expiresInSec: null, blocked: 'CREDITS', message: 'Paket krediniz yetmiyor.',
    }) });
    await pick(documentFile(PDF, 'sozlesme.pdf'));
    await press('Kredi tutarını göster');
    await until(() => screen.getByText('Paket krediniz yetmiyor.'));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Onayla ve gönder' })).toBeNull();
  });

  it('süre dolunca onayı kapatır, uykudan dönen cihazda da eski onayı göndermez', async () => {
    const { sent } = open({ [CHECK]: () => documentOffer({ expiresInSec: 5 }) });
    await check();
    expect(screen.getByText('0:05')).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox'));
    await wait(5500);
    expect(screen.getByText('Onay süresi doldu. Kredi tutarını yeniden kontrol edin.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Onayla ve gönder' })).toBeNull();

    await press('Kredi tutarını göster');
    await until(() => screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('checkbox'));
    // Zamanlayıcı çalışmadan saat ileri gider: düğme hâlâ açıkken basılır.
    vi.setSystemTime(Date.now() + 60_000);
    await press('Onayla ve gönder');
    expect(screen.getByText('Onay süresi doldu. Kredi tutarını yeniden kontrol edin.')).toBeVisible();
    expect(sent(run())).toHaveLength(0);
  });

  it('onay kimliği sekmede saklanamıyorsa dosyayı göndermez', async () => {
    const { sent } = open({ [run()]: () => documentStatus('DONE') });
    await check();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('dolu'); });
    await approve();
    expect(screen.getByText('Onay bilgisi bu sekmede saklanamadı. Dosyanız gönderilmedi.')).toBeVisible();
    expect(sent(run())).toHaveLength(0);
  });
});

describe('belge seçimi ve kontrol hataları', () => {
  it('büyük veya desteklenmeyen dosyayı sunucuya sormadan reddeder, son seçilen dosyayı kullanır', async () => {
    const { calls } = open({}, { limits: documentLimit({ maxBytes: 20, types: ['image/png', 'application/pdf'] }) });
    await pick(documentFile([...PDF, ...PDF], 'buyuk.pdf'));
    expect(screen.getByText('Dosya çok büyük.')).toBeVisible();
    await pick(documentFile([60, 104, 116, 109, 108], 'sayfa.png', 'image/png'));
    expect(screen.getByText('Bu dosya boş veya desteklenmiyor.')).toBeVisible();
    expect(button('Kredi tutarını göster')).toBeDisabled();

    // İlk dosya geç okunursa sonradan seçilenin yerine geçmez.
    let late!: (v: ArrayBuffer) => void;
    const slow = documentFile(PDF, 'yavas.pdf');
    Object.defineProperty(slow, 'slice', { value: () => ({ arrayBuffer: () => new Promise(done => { late = done; }) }) });
    await pick(slow);
    await pick(documentFile(PNG, 'yeni.png'));
    late(Uint8Array.from(PDF).buffer);
    await flush();
    expect(screen.getByText('yeni.png')).toBeVisible();
    expect(screen.queryByText('yavas.pdf')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('ücretsiz kontrol reddedilirse nedeni, sonuç belirsizse dosyanın gitmediğini söyler', async () => {
    const answers = [
      reply(429, { message: 'Çok sık denediniz.', retryAfterSec: 30 }), reply(500), documentOffer({ maxCredits: 0 }), reply(415, { message: 'Bu tür açık değil.', code: 'AI_FILE_TYPE' }),
    ];
    const { calls } = open({ [CHECK]: () => answers.shift() });
    await pick(documentFile(PDF, 'sozlesme.pdf'));
    for (const text of ['Çok sık denediniz.', 'Tutar doğrulanamadı. Dosyanız gönderilmedi.', 'Tutar doğrulanamadı. Dosyanız gönderilmedi.', 'Bu tür açık değil.']) {
      const before = calls.length;
      await press('Kredi tutarını göster');
      await until(() => calls.length > before && screen.getByText(text));
      expect(screen.queryByRole('checkbox')).toBeNull();
    }
    // Türü reddedilen dosya bırakılır, başka dosya istenir.
    expect(screen.queryByText('sozlesme.pdf')).toBeNull();
    expect(new Set(calls.map(c => c.path))).toEqual(new Set(['/ai/file-questions']));
  });
});

describe('ücretli isteğin kesin hataları', () => {
  it.each(['AI_PRICE_CHANGED', 'AI_APPROVAL_EXPIRED', 'AI_APPROVAL_CLOSED', 'AI_APPROVAL_MISMATCH'])(
    '%s sonrasında yeni tutarı gösterir ve kendiliğinden onaylamaz', async code => {
      const offers = [documentOffer(), documentOffer({ approvalId: APPROVAL_2, maxCredits: 150 })];
      const { sent, onAnswer } = open({
        [CHECK]: () => offers.shift(), [run()]: reply(409, { code, message: 'Onay geçersiz.' }),
        [run(APPROVAL_2)]: () => documentStatus('DONE', { approvalId: APPROVAL_2, maxCredits: 150 }),
      });
      await check();
      await approve();
      await until(() => screen.getByText('150 kredi'));
      await wait(10_000);
      expect(screen.getByText('Onay geçersiz oldu. Yeni tutarı kontrol edip tekrar onaylayın.')).toBeVisible();
      expect(screen.getByRole('checkbox')).not.toBeChecked();
      expect(button('Onayla ve gönder')).toBeDisabled();
      expect(sent(run(APPROVAL_2))).toHaveLength(0);
      expect(sent(status())).toHaveLength(0);
      await approve();
      await until(() => onAnswer.mock.calls.length);
      expect((sent(run(APPROVAL_2))[0]!.body as FormData).get('approvedCredits')).toBe('150');
    });

  it.each([
    [502, 'AI_PROVIDER_TIMEOUT', true, false],
    [422, 'AI_FILE_LIMIT', false, false],
    [422, 'AI_FILE_UNREADABLE', false, false],
    [415, 'AI_FILE_TYPE', false, false],
    [413, 'DOCUMENT_TOO_LARGE', false, false],
    [402, 'AI_CREDITS_EXHAUSTED', true, true],
    [429, 'AI_USER_LIMIT', true, true],
  ])('%s %s kesindir: durum sormaz, yeniden göndermez, onayı bırakır', async (http, code, keepsFile, refreshes) => {
    const { sent, invalidated } = open({ [run()]: reply(http, { code, message: 'Sunucunun nedeni.' }) });
    await check();
    await approve();
    await until(() => screen.getByText('Sunucunun nedeni.'));
    await wait(10_000);
    expect(sent(run())).toHaveLength(1);
    expect(sent(status())).toHaveLength(0);
    expect(sent(CHECK)).toHaveLength(1);
    expect(sessionStorage.getItem(KEY)).toBeNull();
    // Dosyadan kaynaklanan hatada başka dosya istenir; diğerlerinde seçim korunur.
    expect(!!screen.queryByText('sozlesme.pdf')).toBe(keepsFile);
    expect(invalidated.mock.calls.length > 0).toBe(refreshes);
  });

  it('kodsuz 429 sonrasında ücretli isteği yinelemeden durumu iki kez sorar', async () => {
    const { sent, onAnswer } = open({
      [run()]: reply(429, { message: 'Çok sık istek.' }), [status()]: () => documentStatus('QUOTED'),
    });
    await check();
    await approve();
    await wait(10_000);
    expect(screen.getByText('İşlem başlamadı. Göndermek için yeniden onaylayın.')).toBeVisible();
    expect(sent(run())).toHaveLength(1);
    expect(sent(status())).toHaveLength(2);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(onAnswer).not.toHaveBeenCalled();
  });
});

describe('sonucu belirsiz istek', () => {
  it.each<[string, Route]>([
    ['bağlantı kesilmesi', offline],
    ['kodsuz 502', reply(502)],
    ['kodu sağlayıcıya ait olmayan 500', reply(500, { code: 'INTERNAL', message: 'Sorun oluştu.' })],
    ['süren işlem', reply(409, { code: 'AI_APPROVAL_RUNNING', message: 'Sürüyor.' })],
    ['doğrulanamayan 200', () => documentStatus('DONE', { credits: 500 })],
  ])('%s: aynı onayı 3 saniyede bir sorar, yeniden göndermez, kredi sözü vermez', async (_name, answer) => {
    const steps = [documentStatus('RUNNING'), documentStatus('RUNNING'), documentStatus('DONE')];
    const { sent, onAnswer } = open({ [run()]: answer, [status()]: () => steps.shift() });
    await check();
    await approve();
    await until(() => sent(status()).length === 1);
    await flush();
    expect(screen.getByRole('status')).toHaveTextContent(CHECKING);
    expect(screen.getByRole('dialog')).not.toHaveTextContent(/kesilmedi|başlamadı/);
    expect(screen.queryByRole('button', { name: /Onayla|Kredi tutarını|Düzenle/ })).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBe(APPROVAL);
    await wait(2500);
    expect(sent(status())).toHaveLength(1);
    await wait(500);
    expect(sent(status())).toHaveLength(2);
    expect(onAnswer).not.toHaveBeenCalled();
    await wait(3000);
    expect(onAnswer.mock.calls).toEqual([[CONVERSATION, false]]);
    expect(sent(run())).toHaveLength(1);
    expect(sent(CHECK)).toHaveLength(1);
    expect(sessionStorage.getItem(KEY)).toBeNull();
    await wait(9000);
    expect(sent(status())).toHaveLength(3);
  });

  it.each(['FAILED', 'EXPIRED'] as const)('%s sonucunda kredi kesilmediğini söyler ve sorguyu bitirir', async final => {
    const { sent, onAnswer, invalidated } = open({ [run()]: offline, [status()]: () => documentStatus(final) });
    await check();
    await approve();
    await until(() => screen.getByText(NOT_CHARGED));
    const asked = sent(status()).length;
    await wait(9000);
    expect(sent(status())).toHaveLength(asked);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['ai'] });
    expect(button('Kredi tutarını göster')).toBeEnabled();
  });

  it('iş başlamadıysa aynı onayı ancak yeniden işaretlenip onaylanınca gönderir', async () => {
    const answers: (() => unknown)[] = [offline, () => documentStatus('DONE')];
    const { sent, onAnswer } = open({ [run()]: () => answers.shift()!(), [status()]: () => documentStatus('QUOTED') });
    await check();
    await approve();
    await wait(9000);
    expect(screen.getByText('İşlem başlamadı. Göndermek için yeniden onaylayın.')).toBeVisible();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(sent(run())).toHaveLength(1);
    await approve();
    await until(() => onAnswer.mock.calls.length);
    expect(sent(run())).toHaveLength(2);
    expect(sent(CHECK)).toHaveLength(1);
  });

  it('süre sonundan 5 saniye sonra sorguyu bırakır, sonucu elle yeniden sordurur', async () => {
    const end = Date.now() + 7000;
    let answer = () => documentStatus('RUNNING', { expiresInSec: Math.max(0, Math.ceil((end - Date.now()) / 1000)) });
    const { sent, onAnswer } = open({ [run()]: offline, [status()]: () => answer() });
    await check();
    await approve();
    await until(() => sent(status()).length);
    await wait(6000);
    expect(screen.queryByText(UNKNOWN)).toBeNull();
    await wait(9000);
    expect(screen.getByText(UNKNOWN)).toBeVisible();
    const asked = sent(status()).length;
    await wait(15_000);
    expect(sent(status())).toHaveLength(asked);
    expect(sessionStorage.getItem(KEY)).toBe(APPROVAL);
    answer = () => documentStatus('DONE');
    await press('Sonucu tekrar kontrol et');
    await until(() => onAnswer.mock.calls.length);
    expect(sent(run())).toHaveLength(1);
  });

  it('onay sunucuda bulunamazsa kredi sözü vermeden bırakır', async () => {
    const { sent } = open({ [run()]: offline, [status()]: reply(404) });
    await check();
    await approve();
    await until(() => screen.getByText(UNKNOWN));
    expect(screen.getByRole('dialog')).not.toHaveTextContent('kesilmedi');
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(sent(run())).toHaveLength(1);
  });

  it('başka onayın durumunu bu işlemin sonucu saymaz', async () => {
    const { onAnswer } = open({ [run()]: offline, [status()]: () => documentStatus('DONE', { approvalId: APPROVAL_2 }) });
    await check();
    await approve();
    await wait(9000);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)).toBe(APPROVAL);
  });
});

describe('yarım kalan onaya dönme', () => {
  it('kapanınca sorguyu durdurur, yeniden açılınca yeni belge kabul etmeden aynı onayı sorar', async () => {
    const answers = [documentStatus('RUNNING'), documentStatus('DONE')];
    const first = open({ [run()]: offline, [status()]: () => answers.shift() });
    await check();
    await approve();
    await until(() => first.sent(status()).length);
    await press('Kapat');
    expect(first.onClose).toHaveBeenCalled();
    first.unmount();
    await wait(9000);
    expect(first.sent(status())).toHaveLength(1);

    const second = open({ [status()]: () => answers.shift() }, { limits: null });
    expect(document.querySelector('input[type=file]')).toBeNull();
    await until(() => second.onAnswer.mock.calls.length);
    expect(second.onAnswer.mock.calls).toEqual([[CONVERSATION, true]]);
    expect(second.calls.map(c => c.method + ' ' + c.path)).toEqual([status()]);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('konuşması silinmiş tamamlanan işlemi başarısız gibi göstermez', async () => {
    sessionStorage.setItem(KEY, APPROVAL);
    const { onAnswer } = open({ [status()]: () => documentStatus('DONE', { conversationId: null }) });
    await until(() => screen.getByText('İşlem tamamlandı. Konuşma artık mevcut değil.'));
    expect(screen.getByRole('dialog')).not.toHaveTextContent('kesilmedi');
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('bu sırada başka bir onay beklemeye alındıysa yenisini göndermek yerine onu sorar', async () => {
    const { sent } = open({ [run()]: () => documentStatus('DONE'), [status(APPROVAL_2)]: () => documentStatus('RUNNING', { approvalId: APPROVAL_2 }) });
    await check();
    sessionStorage.setItem(KEY, APPROVAL_2);
    await approve();
    await until(() => sent(status(APPROVAL_2)).length);
    expect(sent(run())).toHaveLength(0);
    expect(sessionStorage.getItem(KEY)).toBe(APPROVAL_2);
  });
});

it('ilk durum sorgusu ağa takılsa da kendiliğinden yeniden sorar', async () => {
  const steps: (() => unknown)[] = [offline, () => documentStatus('DONE')];
  const { sent, onAnswer } = open({ [run()]: offline, [status()]: () => steps.shift()!() });
  await check();
  await approve();
  await until(() => sent(status()).length === 1);
  expect(screen.queryByText(UNKNOWN)).toBeNull();
  await wait(30_000);
  expect(onAnswer.mock.calls).toEqual([[CONVERSATION, false]]);
  expect(sent(run())).toHaveLength(1);
});
it('işlem sürerken gelen tek 502 sorguyu bitirmez', async () => {
  const steps = [documentStatus('RUNNING'), reply(502), documentStatus('DONE')];
  const { onAnswer } = open({
    [run()]: reply(409, { code: 'AI_APPROVAL_RUNNING' }), [status()]: () => steps.shift(),
  });
  await check();
  await approve();
  await wait(30_000);
  expect(onAnswer.mock.calls).toEqual([[CONVERSATION, false]]);
});
it('dosya adını ayrı alanda gönderir', async () => {
  const { sent } = open({ [run()]: () => documentStatus('DONE') });
  await check(documentFile(PDF, 'şirket sözleşmesi.pdf'));
  await approve();
  await until(() => sent(run()).length);
  expect((sent(run())[0]!.body as FormData).get('fileName')).toBe('şirket sözleşmesi.pdf');
});
it('kesintiden hemen sonraki QUOTED yanıtını ikinci sorguyla doğrular', async () => {
  const steps = [documentStatus('QUOTED'), documentStatus('DONE')];
  const { onAnswer } = open({ [run()]: offline, [status()]: () => steps.shift() });
  await check();
  await approve();
  await wait(9000);
  expect(screen.queryByText(/İşlem başlamadı/)).toBeNull();
  expect(onAnswer.mock.calls).toEqual([[CONVERSATION, false]]);
});
it('belge incelenirken ekran okuyucuya durum bildirir', async () => {
  const { sent } = open({ [run()]: () => new Promise(() => undefined) });
  await check();
  await approve();
  await until(() => sent(run()).length);
  expect(screen.getByRole('status')).toHaveTextContent('Belge inceleniyor…');
});
it('odaklanan tutar özetinin rolü ve adı vardır', async () => {
  open({});
  await check();
  await flush();
  expect(document.activeElement).toHaveTextContent('119 kredi');
  expect(document.activeElement).toHaveAttribute('role', 'group');
  expect(document.activeElement).toHaveAccessibleName();
});
