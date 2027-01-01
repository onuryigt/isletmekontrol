/** Kayıt + ek dosya kancası: oturum değişimi, geç yanıt, ekrandan çıkma, diller ve geliştirme kipi. */
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { makeQueryClient } from '../../App';
import { COMPLETE_LANGUAGES, type PanelLanguage, setLanguage } from '../../i18n';
import { SessionProvider, useSession } from '../../lib/session';
import { fakeApi, type FakeRequest, reply, type Route } from '../../test/fakeApi';
import { useSaveWithDocument } from './SaveWithDocument';

const CHANGED = 'Oturum değişti. Dosyayı kaydın bulunduğu hesaptan ekleyin.';
const FAILED = 'Dosya yüklenemedi. Tekrar denediğinizde yalnızca dosya gönderilir.';

function held<T = unknown>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

type Saved = { id: string };
const on = () => ({ close: vi.fn(), done: vi.fn(), recorded: vi.fn() });

function Form({ file, events }: { file: File | null; events: ReturnType<typeof on> }) {
  const save = useSaveWithDocument<Saved>({
    file,
    path: (id) => `/kayit/${id}/belge`,
    invalidate: ['liste'],
    write: (api, body) => api.post<Saved>('/kayit', body),
    onClose: events.close,
    onDone: events.done,
    onRecorded: events.recorded,
  });
  return (
    <>
      <button onClick={() => save.mutate({ tutar: 100 })}>kaydet</button>
      <output>{save.isPending ? 'sürüyor' : 'boşta'}</output>
      {save.dialog}
    </>
  );
}

function Screen(props: { file: File | null; events: ReturnType<typeof on> }) {
  const { api, accountId, user, selectAccount, adoptToken } = useSession();
  const [shown, setShown] = useState(true);
  useQuery({ queryKey: ['liste'], queryFn: () => api.get('/liste') });
  return (
    <>
      <p>{`${user?.id ?? '-'} ${accountId ?? '-'}`}</p>
      <button onClick={() => selectAccount('B')}>B hesabı</button>
      <button onClick={() => selectAccount('A')}>A hesabı</button>
      <button onClick={() => void adoptToken('ikinci', 'A')}>başka kişi</button>
      <button onClick={() => setShown(false)}>ekrandan çık</button>
      {shown && <Form {...props} />}
    </>
  );
}

async function open(routes: Record<string, Route>, file: File | null = new File(['%PDF'], 'fis.pdf', { type: 'application/pdf' })) {
  localStorage.setItem('ik.token', 'ilk');
  localStorage.setItem('ik.account', 'A');
  const api = fakeApi({
    'GET /me': (r: FakeRequest) => ({ user: { id: r.headers.Authorization === 'Bearer ikinci' ? 'u2' : 'u1' }, accounts: [{ id: 'A' }, { id: 'B' }] }),
    'GET /liste': {},
    ...routes,
  });
  const events = on();
  render(
    <StrictMode>
      <QueryClientProvider client={makeQueryClient()}>
        <SessionProvider fetchImpl={api.fetchImpl}>
          <Screen file={file} events={events} />
        </SessionProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  await screen.findByText('u1 A');
  await waitFor(() => expect(api.find('GET', '/liste').length).toBeGreaterThan(0));
  return { api, events };
}
/** Arkadaki düğmeler açık pencerenin altında gizli sayılır; oturum değişimi pencere dışından gelir. */
const press = (name: string) => act(async () => screen.getByText(name, { selector: 'button' }).click());
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

describe('kayıt ve ek dosya kancası (geliştirme kipinde çift çalıştırma açık)', () => {
  it('dosyalı kayıt: kayıt ve dosya birer kez gider, bitince bir kez haber verir', async () => {
    const { api, events } = await open({ 'POST /kayit': reply(201, { id: 'k1' }), 'POST /kayit/k1/belge': reply(201, {}) });
    act(() => {
      screen.getByText('kaydet').click();
      screen.getByText('kaydet').click();
    });
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    await settle();
    expect(api.find('POST', '/kayit')).toHaveLength(1);
    expect(api.find('POST', '/kayit/k1/belge')).toHaveLength(1);
    expect(events.recorded).toHaveBeenCalledTimes(1);
    expect(events.done).toHaveBeenCalledExactlyOnceWith({ id: 'k1' });
    expect(events.close).not.toHaveBeenCalled();
  });

  it('dosyasız kayıt: liste yenilenir, dosya isteği ve ikinci pencere olmaz', async () => {
    const { api, events } = await open({ 'POST /kayit': reply(201, { id: 'k1' }) }, null);
    const before = api.find('GET', '/liste').length;
    await press('kaydet');
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.find('GET', '/liste').length).toBeGreaterThan(before));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.calls.filter((c) => c.path.endsWith('/belge'))).toHaveLength(0);
    // Form, dosya olmasa da kaydın tamamlandığını öğrenir (yerel taslak bu haberle silinir).
    expect(events.recorded).toHaveBeenCalledExactlyOnceWith({ id: 'k1' });
  });

  it('kimliği gelmeyen kayıtta dosya boş adrese gönderilmez, liste yenilenir ve form kapanır', async () => {
    const { api, events } = await open({ 'POST /kayit': reply(201, {}) });
    const before = api.find('GET', '/liste').length;
    await press('kaydet');
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.find('GET', '/liste').length).toBeGreaterThan(before));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.calls.filter((c) => c.path.endsWith('/belge'))).toHaveLength(0);
  });

  it('dosya gönderilirken bağlantı yoksa hata görünür; bağlantı gelince dosya kendiliğinden gönderilmez', async () => {
    onTestFinished(() => void window.dispatchEvent(new Event('online')));
    const record = held();
    const { api } = await open({
      'POST /kayit': () => record.promise,
      'POST /kayit/k1/belge': () => {
        throw new TypeError('ağ yok');
      },
    });
    await press('kaydet');
    await act(async () => void window.dispatchEvent(new Event('offline')));
    await act(async () => record.release(reply(201, { id: 'k1' })));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(FAILED)).toBeInTheDocument();
    await act(async () => void window.dispatchEvent(new Event('online')));
    await settle();
    expect(api.find('POST', '/kayit/k1/belge')).toHaveLength(1);
  });

  it('bağlantı yokken kayıt hata verir ve yeniden denenebilir; sonradan kendiliğinden gönderilmez', async () => {
    let down = true;
    // Tarayıcı çevrimdışı derken kayıt sıraya alınmaz: bağlantı gelince başka oturumda kendiliğinden gitmesin.
    onTestFinished(() => void window.dispatchEvent(new Event('online')));
    const { api, events } = await open({
      'POST /kayit': () => {
        if (down) throw new TypeError('ağ yok');
        return reply(201, { id: 'k1' });
      },
      'POST /kayit/k1/belge': reply(201, {}),
    });
    await act(async () => void window.dispatchEvent(new Event('offline')));
    await press('kaydet');
    await waitFor(() => expect(screen.getByText('boşta')).toBeInTheDocument());
    down = false;
    await act(async () => void window.dispatchEvent(new Event('online')));
    await settle();
    expect(api.find('POST', '/kayit')).toHaveLength(1);
    await press('kaydet');
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    expect(api.find('POST', '/kayit')).toHaveLength(2);
  });

  it.each([
    ['hesap', 'B hesabı', 'u1 B'],
    ['kişi', 'başka kişi', 'u2 A'],
  ])('kayıt sürerken %s değişirse dosya yeni oturumla gönderilmez', async (_, button, now) => {
    const record = held();
    const { api, events } = await open({ 'POST /kayit': () => record.promise });
    await press('kaydet');
    await press(button);
    await screen.findByText(now);
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await waitFor(() => expect(events.close).toHaveBeenCalledTimes(1));
    await settle();
    expect(api.calls.filter((c) => c.path.endsWith('/belge'))).toHaveLength(0);
    expect(events.done).not.toHaveBeenCalled();
    expect(events.recorded).not.toHaveBeenCalled();
  });

  it.each([
    ['hesap', 'B hesabı', 'u1 B'],
    ['kişi', 'başka kişi', 'u2 A'],
  ])('dosya beklerken %s değişirse tekrar deneme kapanır, nedeni söylenir', async (_, button, now) => {
    const { api, events } = await open({ 'POST /kayit': reply(201, { id: 'k1' }), 'POST /kayit/k1/belge': reply(503) });
    await press('kaydet');
    const dialog = await screen.findByRole('dialog', { name: 'Kayıt tamamlandı' });
    await within(dialog).findByText(FAILED);
    // Dosya beklediği sürece form meşgul sayılır; yeniden kaydetmeye açılmaz.
    expect(screen.getByText('sürüyor')).toBeInTheDocument();
    await press(button);
    await screen.findByText(now);
    expect(within(dialog).getByRole('alert')).toHaveTextContent(CHANGED);
    expect(within(dialog).queryByRole('button', { name: 'Tekrar dene' })).toBeNull();
    // Önceki oturumun dosya adı yeni oturumda görünmez.
    expect(within(dialog).queryByText('fis.pdf')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    expect(events.close).toHaveBeenCalledTimes(1);
    expect(events.done).not.toHaveBeenCalled();
    expect(api.find('POST', '/kayit/k1/belge')).toHaveLength(1);
  });

  it('kaydın hesabına dönülünce dosya o hesaba yeniden gönderilir', async () => {
    let refused = true;
    const { api, events } = await open({ 'POST /kayit': reply(201, { id: 'k1' }), 'POST /kayit/k1/belge': () => reply(refused ? 503 : 201, {}) });
    await press('kaydet');
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(FAILED);
    await press('B hesabı');
    await within(dialog).findByText(CHANGED);
    await press('A hesabı');
    refused = false;
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    expect(api.find('POST', '/kayit/k1/belge').map((r) => r.headers['X-Account-Id'])).toEqual(['A', 'A']);
    expect(api.find('POST', '/kayit')).toHaveLength(1);
  });

  it('dosya giderken hesap değişirse geç gelen başarı yeni hesapta belge açmaz', async () => {
    const upload = held();
    const { events } = await open({ 'POST /kayit': reply(201, { id: 'k1' }), 'POST /kayit/k1/belge': () => upload.promise });
    await press('kaydet');
    await screen.findByRole('dialog');
    await press('B hesabı');
    await act(async () => upload.release(reply(201, {})));
    await waitFor(() => expect(events.close).toHaveBeenCalledTimes(1));
    expect(events.done).not.toHaveBeenCalled();
  });

  it('dosya giderken ekrandan çıkılırsa yükleme biter ve liste yenilenir; geç yanıt eski ekrana dönmez', async () => {
    const upload = held();
    const { api, events } = await open({ 'POST /kayit': reply(201, { id: 'k1' }), 'POST /kayit/k1/belge': () => upload.promise });
    await press('kaydet');
    await waitFor(() => expect(api.find('POST', '/kayit/k1/belge')).toHaveLength(1));
    await press('ekrandan çık');
    const before = api.find('GET', '/liste').length;
    await act(async () => upload.release(reply(201, {})));
    await waitFor(() => expect(api.find('GET', '/liste').length).toBeGreaterThan(before));
    expect(events.done).not.toHaveBeenCalled();
    expect(events.close).not.toHaveBeenCalled();
    expect(api.find('POST', '/kayit')).toHaveLength(1);
  });

  const TEXT: Partial<Record<PanelLanguage, [title: string, failed: string, changed: string]>> = {
    tr: ['Kayıt tamamlandı', FAILED, CHANGED],
    en: ['Record saved', 'The upload failed. Trying again will only upload the file.', 'Your session changed. Add the file from the account where the record was saved.'],
    de: ['Eintrag gespeichert', 'Der Upload ist fehlgeschlagen. Beim nächsten Versuch wird nur die Datei hochgeladen.', 'Ihre Sitzung hat sich geändert. Fügen Sie die Datei in dem Konto hinzu, in dem der Eintrag gespeichert wurde.'],
    fr: ['Enregistrement effectué', 'Échec du transfert. Si vous réessayez, seul le fichier sera envoyé.', 'Votre session a changé. Ajoutez le fichier depuis le compte où vous avez enregistré cette opération.'],
    es: ['Registro guardado', 'No se pudo subir el archivo. Al reintentar solo se enviará el archivo.', 'Tu sesión ha cambiado. Añade el archivo desde la cuenta en la que guardaste el registro.'],
    ru: ['Запись сохранена', 'Не удалось загрузить файл. При повторной попытке будет отправлен только файл.', 'Сеанс изменился. Добавьте файл из учётной записи, в которой сохранили данные.'],
    ar: ['تم حفظ السجل', 'تعذّر رفع الملف. عند إعادة المحاولة سيتم إرسال الملف فقط.', 'تغيّرت جلستك. أضف الملف من الحساب الذي حُفظ السجل فيه.'],
  };
  it.each(COMPLETE_LANGUAGES)('pencere metinleri: %s', async (language) => {
    await setLanguage(language, { remember: false });
    const [title, failed, changed] = TEXT[language]!;
    await open({ 'POST /kayit': reply(201, { id: 'k1' }), 'POST /kayit/k1/belge': reply(503) });
    await press('kaydet');
    const dialog = await screen.findByRole('dialog', { name: title });
    expect(await within(dialog).findByText(failed)).toBeInTheDocument();
    if (language !== 'tr') {
      // Düğmeler ve sunucu hatası da seçili dilde: pencerede Türkçe metin kalmaz.
      for (const tr of ['Kapat', 'Tekrar dene', 'Dosya seç', 'Sistem şu an bakımda ya da yoğun. Biraz sonra tekrar deneyin.']) expect(within(dialog).queryByText(tr)).toBeNull();
    }
    await press('B hesabı');
    expect(await within(dialog).findByText(changed)).toBeInTheDocument();
  });
});
