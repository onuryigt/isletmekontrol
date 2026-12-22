/**
 * Kasa personeli ekleme formu, tek seferlik PIN, PIN yenileme, düzenleme ve
 * ayrılış uyarıları (#204). Sahte sunucunun yanıtları gerçek sunucudan (#198).
 */
import 'fake-indexeddb/auto';
import { CacheProvider } from '@emotion/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App, makeQueryClient } from '../../App';
import { ALL_LANGUAGES, t } from '../../i18n';
import { freshEmotionCache } from '../../test/emotion';
import { accountSummary, fakeApi, reply, STAFF_ROLE, user } from '../../test/fakeApi';
import { answer as people, expectNoRawEmpty, posAccess, TILL_ID, TILL_NAME, tillCard } from '../../test/kasaPersoneli';
import {
  answer, DOLU, GENERATED_PIN, KADIKOY, lostAnswer, MERKEZ, refusal, RENEWED_PIN, TAKEN_PIN, tillServer, type CreateBody, type TillServerOptions,
} from '../../test/kasaPersoneliSunucusu';
import { signedIn } from '../../test/personnelFixtures';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const accountTab = `/panel/kisiler/${TILL_ID}?sekme=hesap`;
/** Formda yalnız Merkez seçilebilsin: şube kendiliğinden gelir. */
const oneBranch = (o: { branches: { id: string }[] }) => void o.branches.splice(1);

function open(opts: TillServerOptions & { path?: string } = {}) {
  localStorage.setItem('ik.token', signedIn.token);
  localStorage.setItem('ik.account', signedIn.accountId);
  const server = tillServer(opts);
  const api = fakeApi(server.routes);
  const qc = makeQueryClient();
  qc.setDefaultOptions({ queries: { ...qc.getDefaultOptions().queries, retry: false } });
  const view = render(
    <CacheProvider value={freshEmotionCache()}>
      <MemoryRouter initialEntries={[opts.path ?? '/panel/kisiler']}>
        <App fetchImpl={api.fetchImpl} queryClient={qc} />
      </MemoryRouter>
    </CacheProvider>,
  );
  return { ...view, api, qc, server };
}
type View = ReturnType<typeof open>;
const posts = (v: View) => v.api.find('POST', '/members/till').map((c) => c.body as CreateBody);
const listed = (v: View, name: string) => v.server.members.filter((m) => m.user.fullName === name);

async function form(ui = userEvent.setup()) {
  await ui.click(await screen.findByRole('button', { name: t('Kasa personeli ekle') }));
  return within(await screen.findByRole('dialog', { name: t('Kasa personeli ekle') }));
}
const nameField = (d: ReturnType<typeof within>) => d.getByRole('textbox', { name: new RegExp(t('Ad soyad')) });
const submit = (d: ReturnType<typeof within>, label = 'Personeli ekle') => d.getByRole('button', { name: t(label) });
async function dbDump() {
  const out: unknown[] = [];
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(name!); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    for (const store of db.objectStoreNames) out.push(await new Promise((ok) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => ok(r.result); }));
    db.close();
  }
  return JSON.stringify(out);
}
/** PIN hiçbir kalıcı ya da paylaşılan yerde durmaz. */
async function expectNoTrace(v: View, pin: string) {
  expect(JSON.stringify({ ...localStorage })).not.toContain(pin);
  expect(JSON.stringify({ ...sessionStorage })).not.toContain(pin);
  expect(await dbDump()).not.toContain(pin);
  expect(window.location.href + JSON.stringify(window.history.state)).not.toContain(pin);
  const cache = [v.qc.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]), v.qc.getMutationCache().getAll().map((m) => [m.state.variables, m.state.data])];
  expect(JSON.stringify(cache)).not.toContain(pin);
}

const logs: string[] = [];
beforeEach(() => {
  logs.length = 0;
  for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, k).mockImplementation((...a) => void logs.push(a.map(String).join(' ')));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('kasa personeli ekle: düğme ne zaman görünür', () => {
  const ready = () => screen.findByRole('button', { name: 'Kişi davet et' });

  it('eski sunucu 404 döndüğünde düğme ve hata görünmez; kişi daveti çalışır', async () => {
    const v = open({ routes: { 'GET /members/till/options': refusal('optionsUnknown') } });
    await ready();
    await waitFor(() => expect(v.api.find('GET', '/members/till/options')).toHaveLength(1));
    await screen.findByRole('button', { name: `${TILL_NAME} kartını aç` });
    expect(screen.queryByRole('button', { name: /Kasa personeli/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([['yetki yok', 'optionsForbidden'], ['modül kapalı', 'optionsModuleClosed']] as const)('%s (403): düğme görünmez', async (_n, key) => {
    const v = open({ routes: { 'GET /members/till/options': refusal(key) } });
    await ready();
    await waitFor(() => expect(v.api.find('GET', '/members/till/options')).toHaveLength(1));
    await screen.findByRole('button', { name: `${TILL_NAME} kartını aç` });
    expect(screen.queryByRole('button', { name: /Kasa personeli/ })).not.toBeInTheDocument();
  });

  it('PIN ya da kişi yönetme izni yoksa ya da satış modülü kapalıysa sunucuya hiç sorulmaz', async () => {
    const cases = [posAccess(), posAccess(), posAccess({ modules: { POS: false } })];
    delete cases[0].permissions.POS_MANAGE;
    delete cases[1].permissions.MEMBER_MANAGE;
    for (const access of cases) {
      const v = open({ access });
      await screen.findByRole('button', { name: `${TILL_NAME} kartını aç` });
      expect(screen.queryByRole('button', { name: /Kasa personeli ekle/ })).not.toBeInTheDocument();
      expect(v.api.find('GET', '/members/till/options')).toHaveLength(0);
      v.unmount();
    }
  });

  it('geçici sunucu hatasında yeniden denenir ve form açılır', async () => {
    const ui = userEvent.setup();
    let n = 0;
    open({ routes: { 'GET /members/till/options': () => (n++ ? answer('options') : reply(503, { message: 'Service Unavailable' })) } });
    await ui.click(await screen.findByRole('button', { name: /Kasa personeli · Tekrar dene/ }));
    await form(ui);
  });
});

describe('kasa personeli ekle: rol ve şube', () => {
  it('tek uygun rol ve tek şube seçili gelir; verilemeyen roller nedeniyle birlikte kapalıdır', async () => {
    const ui = userEvent.setup();
    open({ options: (o) => { oneBranch(o); o.roles[3].blockedReason = 'ABOVE_YOUR_RIGHTS'; } });
    const d = await form(ui);
    expect(d.getByRole('combobox', { name: /Rol/ })).toHaveTextContent('Personel');
    expect(d.getByRole('button', { name: 'Liman Kafe › Merkez' })).toBeInTheDocument();
    await ui.click(d.getByRole('combobox', { name: /Rol/ }));
    const options = await screen.findAllByRole('option');
    expect(options).toHaveLength(5);
    expect(options.filter((o) => o.getAttribute('aria-disabled') !== 'true').map((o) => o.textContent)).toEqual(['Personel']);
    expect(options.find((o) => o.textContent!.startsWith('Vardiya Sorumlusu'))).toHaveTextContent('Görev ve kontrol listesi yönet');
    expect(options.find((o) => o.textContent!.startsWith('Denetçi'))).toHaveTextContent('Bu rolü atayamazsınız.');
  });

  it('uygun rol yoksa neden yazılır ve kayıt düğmesi kapalıdır', async () => {
    const ui = userEvent.setup();
    const v = open({ options: (o) => { oneBranch(o); o.roles = o.roles.filter((r) => !r.allowed); } });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    expect(d.getByText('Satış yetkili bir kasa rolü gerekli.')).toBeInTheDocument();
    expect(submit(d)).toBeDisabled();
    fireEvent.submit(nameField(d).closest('form')!);
    expect(posts(v)).toHaveLength(0);
  });

  it('şube müdürü yalnız kendi şubesini görür ve ekler', async () => {
    const ui = userEvent.setup();
    const v = open({ routes: { 'GET /members/till/options': answer('optionsManager') } });
    const d = await form(ui);
    await ui.click(d.getByRole('combobox', { name: 'Şubeler' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual([expect.stringContaining('Merkez')]);
    await ui.keyboard('{Escape}');
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(submit(d));
    await screen.findByText('Kasa personeli eklendi');
    expect(posts(v)[0].branchIds).toEqual([MERKEZ]);
  });

  it('seçilebilir şube yoksa neden yazılır, istek gitmez', async () => {
    const ui = userEvent.setup();
    const v = open({ options: (o) => { o.branches = []; } });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    expect(d.getByText('Yetkili olduğunuz şube yok.')).toBeInTheDocument();
    expect(submit(d)).toBeDisabled();
    fireEvent.submit(nameField(d).closest('form')!);
    expect(posts(v)).toHaveLength(0);
  });

  it('dolu şube seçilemez; hepsi doluysa kontenjan uyarısı çıkar', async () => {
    const ui = userEvent.setup();
    const v = open();
    let d = await form(ui);
    await ui.click(d.getByRole('combobox', { name: 'Şubeler' }));
    const full = (await screen.findAllByRole('option')).find((o) => o.textContent!.includes('Dolu Şube'))!;
    expect(full).toHaveAttribute('aria-disabled', 'true');
    expect(full).toHaveTextContent('100 / 100 · Kontenjan dolu');
    v.unmount();
    open({ options: (o) => { o.branches = o.branches.filter((b) => b.id === DOLU); } });
    d = await form(ui);
    expect(d.getByText('Kontenjan dolu')).toBeInTheDocument();
    expect(submit(d)).toBeDisabled();
  });

  it('şube bu arada dolarsa sunucunun nedeni okunur, yazılanlar durur, güncel sayı alınır', async () => {
    const ui = userEvent.setup();
    const v = open({ options: oneBranch, beforeSave: (n) => { if (n === 1) { v.server.options.branches[0].activeTillStaff = 100; } } });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(submit(d));
    expect(await d.findByText(/en çok 100 etkin kasa personeli/)).toBeInTheDocument();
    expect(nameField(d)).toHaveValue('Ece Kaya');
    await waitFor(() => expect(d.getByText('Kontenjan dolu')).toBeInTheDocument());
    expect(submit(d)).toBeDisabled();
    expect(listed(v, 'Ece Kaya')).toHaveLength(0);
  });

  it('20 şubeden fazlası seçilemez', async () => {
    const ui = userEvent.setup();
    open({ options: (o) => { const b = o.branches[0]; o.branches = Array.from({ length: 22 }, (_, i) => ({ ...b, id: `${b.id.slice(0, -2)}${10 + i}`, name: `Şube ${10 + i}` })); } });
    const d = await form(ui);
    await ui.click(d.getByRole('combobox', { name: 'Şubeler' }));
    for (let i = 0; i < 20; i += 1) fireEvent.click(screen.getByRole('option', { name: new RegExp(`Şube ${10 + i}`) }));
    expect(screen.getByRole('option', { name: /Şube 30/ })).toHaveAttribute('aria-disabled', 'true');
    expect(d.getByText('En fazla 20 şube seçebilirsiniz.')).toBeInTheDocument();
  });
});

describe('kasa personeli ekle: kayıt ve tek seferlik PIN', () => {
  it('sistem PIN üretir: istek sözleşmedeki gibi, PIN istenince bir kez görünür, kapanınca hiçbir yerde kalmaz', async () => {
    const ui = userEvent.setup();
    const v = open();
    let d = await form(ui);
    await ui.type(nameField(d), '  Ece Kaya ');
    await ui.click(d.getByRole('combobox', { name: 'Şubeler' }));
    await ui.click(await screen.findByRole('option', { name: /Merkez/ }));
    await ui.click(screen.getByRole('option', { name: /Kadıköy/ }));
    await ui.keyboard('{Escape}');
    fireEvent.change(d.getByLabelText('İşe giriş tarihi'), { target: { value: '2026-12-01' } });
    await ui.click(submit(d));
    d = within(await screen.findByRole('dialog', { name: 'Kasa personeli eklendi' }));
    expect(posts(v)).toEqual([{ id: expect.stringMatching(UUID), fullName: 'Ece Kaya', roleId: STAFF_ROLE, branchIds: [MERKEZ, KADIKOY], hiredOn: '2026-12-01', shiftEnabled: true }]);
    // Düğmeye basılana kadar PIN ekranda yoktur.
    expect(document.body.textContent).not.toContain(GENERATED_PIN);
    await ui.click(d.getByRole('button', { name: 'PIN göster' }));
    const pin = d.getByText(GENERATED_PIN);
    expect(pin).toHaveAttribute('dir', 'ltr');
    expect(pin.tagName).toBe('OUTPUT');
    await expectNoTrace(v, GENERATED_PIN);
    expectNoRawEmpty();
    await ui.click(d.getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(document.documentElement.outerHTML).not.toContain(GENERATED_PIN);
    await expectNoTrace(v, GENERATED_PIN);
    expect(logs.join('\n')).not.toContain(GENERATED_PIN);
    // Kişi listeye gelir; yeni form boş açılır.
    expect(await screen.findByRole('button', { name: 'Ece Kaya kartını aç' })).toHaveTextContent('Kasa personeli');
    d = await form(ui);
    expect(nameField(d)).toHaveValue('');
    expect(document.body.textContent).not.toContain(GENERATED_PIN);
  });

  it('PIN bir dakika sonra ve sekme gizlenince silinir', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ui = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const add = async (name: string) => {
      const d = await form(ui);
      await ui.type(nameField(d), name);
      await ui.click(submit(d));
      await ui.click(await screen.findByRole('button', { name: 'PIN göster' }));
      expect(screen.getByText(GENERATED_PIN)).toBeInTheDocument();
    };
    open({ options: oneBranch });
    await add('Ece Kaya');
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.queryByText(GENERATED_PIN)).not.toBeInTheDocument();
    expect(screen.getByText(/PIN tekrar gösterilemez/)).toBeInTheDocument();
    await ui.click(screen.getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await add('Mert Ak');
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    hidden.mockRestore();
    expect(screen.queryByText(GENERATED_PIN)).not.toBeInTheDocument();
  });

  it('elle PIN: gizli yazılır, zayıfsa gönderilmez, kullanılıyorsa alanlar korunur ve ikinci PIN aynı kimlikle gider', async () => {
    const ui = userEvent.setup();
    const v = open({ options: oneBranch });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(d.getByRole('radio', { name: 'Kendim belirleyeceğim' }));
    const pin = d.getByLabelText(/^PIN\b/, { selector: 'input[type=password]' });
    expect(pin).toHaveAttribute('inputmode', 'numeric');
    expect(pin).toHaveAttribute('autocomplete', 'new-password');
    await ui.type(pin, '12a34');
    expect(pin).toHaveValue('1234');
    expect(d.getByText(/ardışık rakamlardan oluşamaz/)).toBeInTheDocument();
    expect(submit(d)).toBeDisabled();
    await ui.clear(pin);
    await ui.type(pin, TAKEN_PIN);
    await ui.click(submit(d));
    expect(await d.findByText(/Bu PIN kullanılamıyor/)).toBeInTheDocument();
    expect(nameField(d)).toHaveValue('Ece Kaya');
    await ui.clear(pin);
    await ui.type(pin, '7402');
    await ui.click(submit(d));
    expect(await screen.findByText('Belirlediğiniz PIN ile kasaya giriş yapabilir.')).toBeInTheDocument();
    expect(posts(v).map((b) => b.pin)).toEqual([TAKEN_PIN, '7402']);
    expect(new Set(posts(v).map((b) => b.id)).size).toBe(1);
    expect(document.documentElement.outerHTML).not.toContain('7402');
    await expectNoTrace(v, '7402');
    expect(listed(v, 'Ece Kaya')).toHaveLength(1);
  });

  it('elle PIN hakkı bitince neden okunur; "Sistem üretsin" ile kayıt tamamlanır', async () => {
    const ui = userEvent.setup();
    const v = open({ options: oneBranch, beforeSave: (_n, b) => (b.pin ? refusal('pinTryLimit') : undefined) });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(d.getByRole('radio', { name: 'Kendim belirleyeceğim' }));
    await ui.type(d.getByLabelText(/^PIN\b/, { selector: 'input[type=password]' }), '7402');
    await ui.click(submit(d));
    expect(await d.findByText(/Bugün elle PIN belirleyemezsiniz/)).toBeInTheDocument();
    await ui.click(d.getByRole('radio', { name: 'Sistem üretsin' }));
    await ui.click(submit(d));
    await screen.findByRole('dialog', { name: 'Kasa personeli eklendi' });
    expect(posts(v)[1]).not.toHaveProperty('pin');
  });

  it.each([
    ['rol verilemez', 'roleNotAllowed', /Bu rol kasa personeline verilemez/],
    ['şube kapandı', 'branchInvalid', /Şube bulunamadı ya da kapatılmış/],
    ['şubede yetki yok', 'branchForbidden', /Bu şubede kasa personeli ekleme yetkiniz yok/],
    ['kimlik kullanılmış', 'idUsed', /Formu yeniden açın/],
    ['ad kısa', 'nameShort', /Ad soyad en az 2 karakter/],
  ] as const)('sunucunun reddi okunur, form açık kalır: %s', async (_n, key, text) => {
    const ui = userEvent.setup();
    const v = open({ options: oneBranch, beforeSave: () => refusal(key) });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(submit(d));
    expect(await d.findByText(text)).toBeInTheDocument();
    expect(nameField(d)).toBeEnabled();
    expect(nameField(d)).toHaveValue('Ece Kaya');
    expect(listed(v, 'Ece Kaya')).toHaveLength(0);
  });
});

describe('kasa personeli ekle: kayıp yanıt ve çift gönderim', () => {
  it.each([
    ['bağlantı koptu', () => lostAnswer()],
    ['504', () => reply(504, { message: 'Gateway Timeout' })],
    ['408', () => reply(408, { message: 'Request Timeout' })],
    ['boş yanıt', () => reply(201)],
  ])('kayıttan sonra yanıt kaybolur (%s): alanlar kilitlenir, aynı kimlikle tek kişi oluşur', async (_n, lose) => {
    const ui = userEvent.setup();
    const v = open({ options: oneBranch, afterSave: (n) => (n === 1 ? lose() : undefined) });
    let d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(submit(d));
    expect(await d.findByText(/Yanıt alınamadı/)).toBeInTheDocument();
    expect(nameField(d)).toBeDisabled();
    await ui.click(submit(d, 'Tekrar dene'));
    d = within(await screen.findByRole('dialog', { name: 'Kasa personeli eklendi' }));
    expect(d.getByText(/Kayıt var\. PIN tekrar gösterilemez/)).toBeInTheDocument();
    expect(d.queryByRole('button', { name: 'PIN göster' })).not.toBeInTheDocument();
    const sent = posts(v);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(listed(v, 'Ece Kaya')).toHaveLength(1);
    expect(d.getByRole('link', { name: 'Kişi kartı' })).toHaveAttribute('href', `/panel/kisiler/${sent[0].id}`);
  });

  it('istek sunucuya hiç ulaşmadıysa tekrar deneme kişiyi oluşturur ve PIN’i gösterir', async () => {
    const ui = userEvent.setup();
    const v = open({ options: oneBranch, beforeSave: (n) => (n === 1 ? lostAnswer() : undefined) });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(submit(d));
    await d.findByText(/Yanıt alınamadı/);
    await ui.click(submit(d, 'Tekrar dene'));
    await ui.click(await screen.findByRole('button', { name: 'PIN göster' }));
    expect(screen.getByText(GENERATED_PIN)).toBeInTheDocument();
    expect(new Set(posts(v).map((b) => b.id)).size).toBe(1);
    expect(listed(v, 'Ece Kaya')).toHaveLength(1);
  });

  it('çift tıklama ve Enter tekrarı tek istek yollar; kayıt sürerken pencere kapanmaz', async () => {
    const ui = userEvent.setup();
    let go = () => undefined as void;
    const v = open({ options: oneBranch, beforeSave: () => new Promise<void>((ok) => { go = ok; }) });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    const button = submit(d);
    const f = nameField(d).closest('form')!;
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.submit(f);
    fireEvent.submit(f);
    await waitFor(() => expect(posts(v)).toHaveLength(1));
    expect(button).toBeDisabled();
    await ui.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Kasa personeli ekle' })).toBeInTheDocument();
    act(() => go());
    await screen.findByRole('dialog', { name: 'Kasa personeli eklendi' });
    expect(posts(v)).toHaveLength(1);
    expect(listed(v, 'Ece Kaya')).toHaveLength(1);
  });

  it('ikinci kişi yeni kimlikle gider', async () => {
    const ui = userEvent.setup();
    const v = open({ options: oneBranch });
    for (const name of ['Ece Kaya', 'Mert Ak']) {
      const d = await form(ui);
      await ui.type(nameField(d), name);
      await ui.click(submit(d));
      await ui.click(await screen.findByRole('button', { name: 'Kapat' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    }
    expect(new Set(posts(v).map((b) => b.id)).size).toBe(2);
  });

  it('kayıt sürerken hesap değişirse kayıt ilk hesapta kalır; PIN yeni hesapta görünmez', async () => {
    const ui = userEvent.setup();
    const OTHER = 'aaaaaaaa-1111-4111-8111-111111111111';
    let go = () => undefined as void;
    const first = posAccess();
    const second = posAccess({ account: { ...first.account, id: OTHER, name: 'Öteki Hesap' } });
    const v = open({
      options: oneBranch,
      beforeSave: () => new Promise<void>((ok) => { go = ok; }),
      routes: {
        'GET /me': { user, accounts: [accountSummary(first), accountSummary(second)] },
        'GET /me/access': (r: { headers: Record<string, string> }) => (r.headers['X-Account-Id'] === OTHER ? second : first),
      },
    });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(submit(d));
    await waitFor(() => expect(posts(v)).toHaveLength(1));
    // Pencere açıkken arkadaki menü erişim ağacında gizlidir; doğrudan tıklanır.
    fireEvent.click(screen.getByRole('button', { name: 'Menüyü aç', hidden: true }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Hesap değiştir', hidden: true }))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: /Öteki Hesap/, hidden: true }));
    await waitFor(() => expect(localStorage.getItem('ik.account')).toBe(OTHER));
    act(() => go());
    await waitFor(() => expect(v.server.saved.size).toBe(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Kasa personeli/ })).not.toBeInTheDocument());
    expect(v.api.find('POST', '/members/till')[0].headers['X-Account-Id']).toBe(signedIn.accountId);
    expect(document.documentElement.outerHTML).not.toContain(GENERATED_PIN);
    await expectNoTrace(v, GENERATED_PIN);
  });
});

describe('kişi kartı: PIN yenileme', () => {
  it('yeni PIN üretilir, bir kez gösterilir, kapanınca silinir ve durum yenilenir', async () => {
    const ui = userEvent.setup();
    const v = open({ path: accountTab });
    await ui.click(await screen.findByRole('button', { name: 'Yeni PIN üret' }));
    const d = within(await screen.findByRole('dialog', { name: `${TILL_NAME} · Yeni PIN üret` }));
    expect(d.getByText(/Eski PIN iptal edilir/)).toBeInTheDocument();
    const go = d.getByRole('button', { name: 'Yeni PIN üret' });
    fireEvent.click(go);
    fireEvent.click(go);
    await ui.click(await d.findByRole('button', { name: 'PIN göster' }));
    expect(d.getByText(RENEWED_PIN)).toBeInTheDocument();
    await expectNoTrace(v, RENEWED_PIN);
    await ui.click(d.getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(document.documentElement.outerHTML).not.toContain(RENEWED_PIN);
    await expectNoTrace(v, RENEWED_PIN);
    expect(v.api.find('PUT', `/pos/staff/${TILL_ID}/pin`).map((c) => c.body)).toEqual([{ generate: true }]);
    await waitFor(() => expect(v.api.find('GET', `/pos/staff/${TILL_ID}/pin-status`).length).toBeGreaterThan(1));
    // Yeniden açınca eski PIN gelmez; yine onay istenir.
    await ui.click(screen.getByRole('button', { name: 'Yeni PIN üret' }));
    expect(await screen.findByText(/Eski PIN iptal edilir/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(RENEWED_PIN);
  });

  it('yanıt kaybolursa hata görünür, kendiliğinden ikinci PIN üretilmez', async () => {
    const ui = userEvent.setup();
    const v = open({ path: accountTab, routes: { [`PUT /pos/staff/${TILL_ID}/pin`]: () => lostAnswer() } });
    await ui.click(await screen.findByRole('button', { name: 'Yeni PIN üret' }));
    const d = within(await screen.findByRole('dialog'));
    await ui.click(d.getByRole('button', { name: 'Yeni PIN üret' }));
    expect(await d.findByRole('alert')).toBeInTheDocument();
    expect(d.queryByRole('button', { name: /PIN göster|Yeni PIN üret/ })).not.toBeInTheDocument();
    expect(v.api.find('PUT', `/pos/staff/${TILL_ID}/pin`)).toHaveLength(1);
  });

  it('panel üyesinin kartında otomatik üretme çıkmaz (#198 öncesi davranış)', async () => {
    const card = tillCard();
    card.person.loginType = 'PANEL';
    card.person.user.email = 'ali@ornek.test';
    open({ path: accountTab, routes: { [`GET /personnel/people/${TILL_ID}`]: card } });
    expect(await screen.findByRole('button', { name: "PIN'i yenile" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yeni PIN üret' })).not.toBeInTheDocument();
  });
});

describe('kasa personelini düzenleme', () => {
  const edit = async (ui: ReturnType<typeof userEvent.setup>) => {
    await ui.click(await screen.findByRole('button', { name: `${TILL_NAME} düzenle` }));
    return within(await screen.findByRole('dialog', { name: TILL_NAME }));
  };

  it('ad, şube ve durum yalnız şube birimleriyle gönderilir; PIN ve işletme seçeneği yoktur', async () => {
    const ui = userEvent.setup();
    const v = open({ routes: { [`PATCH /members/${TILL_ID}`]: {} } });
    const d = await edit(ui);
    expect(d.queryByText('PIN seçenekleri')).not.toBeInTheDocument();
    expect(d.queryByText(/Bütün hesap/)).not.toBeInTheDocument();
    await ui.clear(nameField(d));
    await ui.type(nameField(d), 'Ali Demirci');
    await ui.click(d.getByRole('combobox', { name: 'Şubeler' }));
    await ui.click(await screen.findByRole('option', { name: /Kadıköy/ }));
    await ui.keyboard('{Escape}');
    await ui.click(d.getByRole('switch', { name: 'Etkin' }));
    await ui.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(v.api.find('PATCH', `/members/${TILL_ID}`).map((c) => c.body)).toEqual([
      { fullName: 'Ali Demirci', roleId: STAFF_ROLE, status: 'DISABLED', units: [{ branchId: MERKEZ }, { branchId: KADIKOY }] },
    ]);
  });

  it('kişi dolu şubedeyken adı değişir; başka dolu şubeye geçirilemez', async () => {
    const ui = userEvent.setup();
    const v = open({ options: (o) => { o.branches[0].activeTillStaff = 100; }, routes: { [`PATCH /members/${TILL_ID}`]: {} } });
    const d = await edit(ui);
    await ui.type(nameField(d), 'ci');
    expect(d.getByRole('button', { name: 'Kaydet' })).toBeEnabled();
    await ui.click(d.getByRole('combobox', { name: 'Şubeler' }));
    expect(await screen.findByRole('option', { name: /Dolu Şube/ })).toHaveAttribute('aria-disabled', 'true');
    await ui.keyboard('{Escape}');
    await ui.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(v.api.find('PATCH', `/members/${TILL_ID}`)).toHaveLength(1));
  });

  it('yanıt kaybolursa hata görünür ve yazılan kalır', async () => {
    const ui = userEvent.setup();
    open({ routes: { [`PATCH /members/${TILL_ID}`]: () => lostAnswer() } });
    const d = await edit(ui);
    await ui.type(nameField(d), 'ci');
    await ui.click(d.getByRole('button', { name: 'Kaydet' }));
    expect(await d.findByRole('alert')).toBeInTheDocument();
    expect(nameField(d)).toHaveValue('Ali Demirci');
  });
});

describe('işten ayrılış uyarıları', () => {
  const depart = async (ui: ReturnType<typeof userEvent.setup>) => {
    await ui.click(await screen.findByRole('button', { name: 'İşten ayrılışı kaydet' }));
    return within(await screen.findByRole('dialog'));
  };

  it('açık mesai, kasa ve adisyon nedeniyle birlikte görünür; ayrılış yine kaydedilebilir', async () => {
    const ui = userEvent.setup();
    const v = open({ path: accountTab });
    const d = await depart(ui);
    const alert = (await d.findByText('Açık adisyon sayısı · 1')).closest('[role=alert]')!;
    expect(alert).toHaveTextContent(/Açık mesai · Merkez · /);
    expect(alert).toHaveTextContent(/Açık kasa · Merkez · Kasa 1 · /);
    expect(alert).toHaveTextContent('Ayrılıştan önce kasaları sayın ve çevrimdışı işlemleri eşitleyin.');
    expect(alert).toHaveTextContent('Ayrılış kaydedilince PIN kaldırılır.');
    expect(alert.className).toMatch(/warning/i);
    expectNoRawEmpty();
    await ui.click(d.getByRole('button', { name: 'Ayrılışı kaydet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [call] = v.api.find('POST', `/personnel/people/${TILL_ID}/departure`);
    expect(call.body).toMatchObject({ reason: 'RESIGNED', note: null, removeFutureShifts: true });
  });

  it('açık iş yoksa uyarı sakin; her açılışta yeniden sorulur', async () => {
    const ui = userEvent.setup();
    const v = open({ path: accountTab, routes: { [`GET /personnel/people/${TILL_ID}/departure-check`]: answer('departureEmpty') } });
    let d = await depart(ui);
    const alert = (await d.findByText('Açık adisyon sayısı · 0')).closest('[role=alert]')!;
    expect(alert).not.toHaveTextContent(/Açık mesai|Açık kasa/);
    expect(alert.className).toMatch(/info/i);
    await ui.click(d.getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    d = await depart(ui);
    await d.findByText('Açık adisyon sayısı · 0');
    expect(v.api.find('GET', `/personnel/people/${TILL_ID}/departure-check`)).toHaveLength(2);
  });
});

describe('klavye ve erişilebilir adlar', () => {
  it('form yalnız klavyeyle açılır, doldurulur, Enter ile kaydedilir, Escape ile kapanır; odak düğmeye döner', async () => {
    const ui = userEvent.setup();
    const v = open({ options: oneBranch });
    const button = await screen.findByRole('button', { name: 'Kasa personeli ekle' });
    button.focus();
    await ui.keyboard('{Enter}');
    let dialog = await screen.findByRole('dialog', { name: 'Kasa personeli ekle' });
    expect(nameField(within(dialog))).toHaveFocus();
    await ui.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(button).toHaveFocus();
    await ui.keyboard('{Enter}');
    dialog = await screen.findByRole('dialog', { name: 'Kasa personeli ekle' });
    await ui.keyboard('Ece Kaya');
    // Her alan ve düğme sekmeyle dolaşılır ve adıyla okunur.
    const seen: string[] = [];
    for (let i = 0; i < 14; i += 1) {
      await ui.tab();
      const e = document.activeElement as HTMLElement;
      expect(dialog).toContainElement(e);
      seen.push(e.getAttribute('aria-label') || (e as HTMLInputElement).labels?.[0]?.textContent || document.getElementById(e.getAttribute('aria-labelledby')?.split(' ')[0] ?? '')?.textContent || e.textContent || '');
    }
    expect(seen).not.toContain('');
    for (const n of [/^Rol/, /^Şubeler/, /Sistem üretsin/, /İşe giriş tarihi/, /Mesai aktif/, /Vazgeç/, /Personeli ekle/]) expect(seen.some((s) => n.test(s))).toBe(true);
    nameField(within(dialog)).focus();
    await ui.keyboard('{Enter}');
    await screen.findByRole('dialog', { name: 'Kasa personeli eklendi' });
    expect(posts(v)).toHaveLength(1);
  });

  it('hata ve belirsiz yanıt ekran okuyucuya duyurulur', async () => {
    const ui = userEvent.setup();
    open({ options: oneBranch, beforeSave: (n) => (n === 1 ? refusal('branchFull') : lostAnswer()) });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(submit(d));
    expect(await d.findByRole('alert')).toHaveTextContent(/en çok 100/);
    await waitFor(() => expect(submit(d)).toBeEnabled());
    await ui.click(submit(d));
    await waitFor(() => expect(d.getByRole('alert')).toHaveTextContent(/Yanıt alınamadı/));
  });
});

describe('altı dil', () => {
  it('sözlüklerde aynı anahtarlar ve yer tutucular vardır', () => {
    const parts = import.meta.glob<{ default: Record<string, string> }>('../../i18n/locales/*/kasa-personeli.ts', { eager: true });
    const dicts = Object.values(parts).map((p) => p.default);
    expect(dicts).toHaveLength(6);
    const keys = Object.keys(dicts[0]).sort();
    expect(keys.length).toBeGreaterThan(30);
    for (const d of dicts) {
      expect(Object.keys(d).sort()).toEqual(keys);
      for (const [k, v] of Object.entries(d)) {
        expect(v.trim()).toBeTruthy();
        expect((v.match(/\{\w+\}/g) ?? []).sort()).toEqual((k.match(/\{\w+\}/g) ?? []).sort());
      }
    }
  });

  const TEXTS = ['Kasa personeli ekle', 'Panel erişimi yok', 'Şubeler', 'PIN seçenekleri', 'Sistem üretsin', 'Kendim belirleyeceğim', 'İşe giriş tarihi', 'Mesai aktif', 'Personeli ekle', 'Vazgeç'];
  it.each(ALL_LANGUAGES.filter((l) => l !== 'tr'))('%s: form, PIN ve ayrılış uyarısı çevrilir', async (lang) => {
    const ui = userEvent.setup();
    const access = posAccess({ language: lang });
    let v = open({ access, options: oneBranch, afterSave: (n) => (n === 1 ? lostAnswer() : undefined) });
    await screen.findAllByText(new RegExp(people<{ user: { fullName: string } }[]>('members')[1].user.fullName));
    await waitFor(() => expect(t('Kasa personeli ekle')).not.toBe('Kasa personeli ekle'));
    let d = await form(ui);
    const root = screen.getByRole('dialog');
    for (const text of TEXTS) {
      expect(t(text), text).not.toBe(text);
      expect(root).toHaveTextContent(t(text));
    }
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(submit(d));
    expect(await d.findByText(t('Yanıt alınamadı. Aynı kaydı tekrar deneyin veya kişi listesini kontrol edin.'))).toBeInTheDocument();
    await ui.click(submit(d, 'Tekrar dene'));
    d = within(await screen.findByRole('dialog', { name: t('Kasa personeli eklendi') }));
    expect(d.getByText(t('Kayıt var. PIN tekrar gösterilemez. Gerekirse kişi kartından yenileyin.'))).toBeInTheDocument();
    v.unmount();
    v = open({ access, path: accountTab });
    await ui.click(await screen.findByRole('button', { name: t('İşten ayrılışı kaydet') }));
    d = within(await screen.findByRole('dialog'));
    for (const text of ['Açık adisyon sayısı', 'Açık mesai', 'Açık kasa']) {
      expect(t(text), text).not.toBe(text);
      expect(await d.findByText(new RegExp(`^${t(text)} ·`))).toBeInTheDocument();
    }
    expect(d.getByText(t('Ayrılış kaydedilince PIN kaldırılır.'))).toBeInTheDocument();
    expectNoRawEmpty();
  });
});
