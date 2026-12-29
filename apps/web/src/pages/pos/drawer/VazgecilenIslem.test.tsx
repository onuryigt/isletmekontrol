import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { PosApi } from '../posApi';
import { translate } from '../terminalWords';
import { Drawer, type DrawerView } from './Drawer';
import drawerSource from './Drawer.tsx?raw';
import pendingSource from './PendingCash.tsx?raw';
import type { State } from './types';

const at = '2026-01-02T10:00:00Z';
const base: State = {
  id: 'd', acceptsRequestId: true, currency: 'TRY', day: '2026-01-02', timezone: 'Europe/Istanbul',
  from: '2026-01-02T02:00:00Z', to: '2026-01-03T02:00:00Z', suggested: 200,
  session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Ayşe' },
  canReport: true, canApprove: false, canOpenDrawer: false, closed: false, terminals: [], expenses: [], timeline: [],
  people: [{ id: 'u', name: 'Ayşe' }, { id: 'm', name: 'Müdür', approve: true }],
  categories: [{ id: 'cat', name: 'Sarf' }], denominations: [500],
  control: { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 },
};
type Reply = unknown | ((body: Record<string, unknown>) => unknown);

/** İlk istek yolda kaybolur; `lookup` sunucunun o kimlik için vereceği yanıttır. */
function setup(initial: DrawerView, changes: Partial<State> = {}) {
  const server = { state: { ...base, ...changes }, lookup: { recorded: false } as unknown, answer: { id: 'g', ok: true } as Reply };
  const get = vi.fn(async (path: string) => {
    if (path === '/day-end') return structuredClone(server.state);
    if (server.lookup instanceof Error) throw server.lookup;
    return server.lookup;
  });
  const post = vi.fn(async (_path: string, body: Record<string, unknown>) =>
    typeof server.answer === 'function' ? (server.answer as (b: unknown) => unknown)(body) : server.answer);
  const photo = vi.fn(async () => undefined);
  const lock = vi.fn();
  const mount = (api: PosApi) => render(<Drawer api={api} memberId="u" initial={initial} dismiss={vi.fn()} lock={lock} onDayEnd={vi.fn()}/>);
  const connect = () => ({ drawer: { get, post, photo } }) as unknown as PosApi;
  const api = connect();
  const view = mount(api);
  return { server, get, post, photo, lock, view, reopen: () => mount(api), reload: () => mount(connect()) };
}
type Controls = ReturnType<typeof setup>;
const lost = () => { throw new TypeError('lost'); };
const ready = () => waitFor(() => expect(screen.getByText('Yenile')).toBeEnabled());
const amount = (value: string) => fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const lookups = ({ get }: Controls) => get.mock.calls.filter(([path]) => path.startsWith('/drawers/requests/'));

async function loseExpense(controls: Controls, value = '120') {
  fireEvent.click(await screen.findByText('Sarf'));
  amount(value);
  const { answer } = controls.server;
  controls.server.answer = lost;
  fireEvent.click(screen.getByText('Gider ekle'));
  await screen.findByText('Sonucu öğren');
  controls.server.answer = answer;
  return controls.post.mock.calls[0][1].clientRequestId as string;
}
async function askMissing() {
  fireEvent.click(screen.getByText('Sonucu öğren'));
  await screen.findByText(/Kaydedilmemiş görünüyor/);
  await ready();
}
async function giveUp() {
  act(() => button('Vazgeç').focus());
  fireEvent.click(button('Vazgeç'));
  const ask = within(await screen.findByRole('dialog', { name: 'Bu işlemden vazgeçilsin mi?' }));
  // Uyarıdaki düğmeye çift dokunmak onay sayılmaz.
  expect(ask.getByRole('button', { name: 'Vazgeç' })).toBeDisabled();
  await waitFor(() => expect(ask.getByRole('button', { name: 'Vazgeç' })).toBeEnabled(), { timeout: 2500 });
  return ask;
}

beforeEach(() => sessionStorage.clear());

describe('sunucuya ulaşmayan kasa işlemi', () => {
  it('kayıt yoksa vazgeçilir, yeni tutar yeni kimlikle gider', async () => {
    const controls = setup('expense');
    const first = await loseExpense(controls);
    expect(screen.queryByRole('button', { name: 'Vazgeç' })).toBeNull();
    await askMissing();
    amount('75');
    const ask = await giveUp();
    expect(ask.getByText(/Gider · ₺120,00/)).toBeVisible();
    expect(ask.getByText(/Hareketler listesinde görünürse ikinci kez yazmayın/)).toBeVisible();
    expect(ask.getByRole('button', { name: 'Geri dön' })).toHaveFocus();
    expect(lookups(controls)).toHaveLength(1);
    fireEvent.click(ask.getByRole('button', { name: 'Vazgeç' }));
    // Son karardan hemen önce sunucuya bir kez daha sorulur.
    await waitFor(() => expect(lookups(controls)).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText('Sonucu öğren')).toBeNull());
    await ready();
    expect(screen.getByRole('alert', { name: 'Vazgeçilen işlem' })).toHaveTextContent('Gider · ₺120,00');
    expect(screen.getByRole('alert', { name: 'Vazgeçilen işlem' })).toHaveTextContent(/ikinci kez yazmayın/);
    expect(screen.getByLabelText('Gider tutarı (₺)')).toHaveValue('75');
    fireEvent.click(screen.getByText('Gider ekle'));
    await screen.findByText('Gider kaydedildi.');
    expect(controls.post).toHaveBeenCalledTimes(2);
    const second = controls.post.mock.calls[1][1];
    expect(second).toMatchObject({ amount: 7500 });
    expect(second.clientRequestId).toMatch(/^[\da-f-]{36}$/);
    expect(second.clientRequestId).not.toBe(first);
  });

  it('vazgeçerken kayıt sunucuya ulaşmışsa bulunur, yeni işlem sanılmaz', async () => {
    const controls = setup('expense');
    await loseExpense(controls);
    await askMissing();
    const ask = await giveUp();
    controls.server.lookup = { recorded: true, kind: 'EXPENSE', amount: 12000, createdAt: at, sessionId: 's' };
    fireEvent.click(ask.getByRole('button', { name: 'Vazgeç' }));
    expect(await screen.findByText(/Kayıt bulundu · Gider · ₺120,00/)).toBeVisible();
    expect(screen.queryByRole('alert', { name: 'Vazgeçilen işlem' })).toBeNull();
    expect(screen.queryByText('Sonucu öğren')).toBeNull();
    expect(controls.post).toHaveBeenCalledTimes(1);
  });

  it('son sorgu yanıtsız kalırsa bekleyen işlem silinmez', async () => {
    const controls = setup('expense');
    const first = await loseExpense(controls);
    await askMissing();
    const ask = await giveUp();
    controls.server.lookup = new TypeError('lost');
    fireEvent.click(ask.getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(lookups(controls)).toHaveLength(2));
    await ready();
    expect(screen.getByText('Sonucu öğren')).toBeVisible();
    controls.server.lookup = { recorded: false };
    await askMissing();
    fireEvent.click(button('Aynı bilgilerle yeniden dene'));
    await waitFor(() => expect(controls.post).toHaveBeenCalledTimes(2));
    expect(controls.post.mock.calls[1][1].clientRequestId).toBe(first);
  });

  it('geri dönünce hiçbir şey silinmez ve odak uyarıda kalır', async () => {
    const controls = setup('expense');
    await loseExpense(controls);
    await askMissing();
    const ask = await giveUp();
    fireEvent.click(ask.getByRole('button', { name: 'Geri dön' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Bu işlemden vazgeçilsin mi?' })).toBeNull());
    expect(button('Vazgeç')).toHaveFocus();
    expect(lookups(controls)).toHaveLength(1);
    expect(screen.getByText('Sonucu öğren')).toBeVisible();
  });

  it('form değişse de ilk işlem aynı bilgiler ve aynı kimlikle yeniden gönderilir', async () => {
    const controls = setup('expense');
    const first = await loseExpense(controls);
    await askMissing();
    amount('999');
    fireEvent.click(button('Aynı bilgilerle yeniden dene'));
    expect(await screen.findByText('Gider kaydedildi.')).toBeVisible();
    expect(controls.post.mock.calls[1]).toEqual(controls.post.mock.calls[0]);
    expect(controls.post.mock.calls[1][1]).toMatchObject({ amount: 12000, clientRequestId: first });
    expect(screen.queryByText('Sonucu öğren')).toBeNull();
  });

  it('bekleyen işlem varken başka tutar kaydedilirse ekran değişmez, nasıl çıkılacağı yazar', async () => {
    const controls = setup('expense');
    await loseExpense(controls);
    amount('75');
    fireEvent.click(screen.getByText('Gider ekle'));
    expect(await screen.findByText(/Önce bekleyen işlemi sonuçlandırın/)).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Giderler' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Gider tutarı (₺)')).toHaveValue('75');
    expect(controls.post).toHaveBeenCalledTimes(1);
  });

  it('sayfa yenilenince eski tutar görünür, vazgeçilip kasa yeni tutarla açılır', async () => {
    const controls = setup('cash', { session: null });
    controls.server.answer = lost;
    fireEvent.click(await screen.findByText('Kasayı aç'));
    await screen.findByText('Sonucu öğren');
    const first = controls.post.mock.calls[0][1].clientRequestId;
    controls.view.unmount();
    controls.reload();
    expect(await screen.findByText(/Kasa açılışı · ₺2,00/)).toBeVisible();
    await askMissing();
    // Bilgiler sekmeye yazılmaz; sayfa yenilendikten sonra kişi yeniden girer.
    expect(screen.queryByRole('button', { name: 'Aynı bilgilerle yeniden dene' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Açılış tutarı (₺)'), { target: { value: '300' } });
    fireEvent.click((await giveUp()).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByText('Sonucu öğren')).toBeNull());
    await ready();
    controls.server.answer = () => {
      controls.server.state = { ...base, session: { ...base.session!, opening: 30000 } };
      return { id: 's' };
    };
    fireEvent.click(screen.getByText('Kasayı aç'));
    expect(await screen.findByText(/Kasa açıldı/)).toBeVisible();
    expect(controls.post.mock.calls[1]).toEqual(['/drawers/d/open', { opening: 30000, clientRequestId: expect.any(String) }]);
    expect(controls.post.mock.calls[1][1].clientRequestId).not.toBe(first);
  });

  it('kasa penceresi kapanıp açılınca da aynı işlem fotoğrafıyla yeniden gönderilir', async () => {
    const controls = setup('expense');
    await screen.findByText('Sarf');
    const file = new File(['x'], 'fis.jpg', { type: 'image/jpeg' });
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } });
    const first = await loseExpense(controls);
    controls.view.unmount();
    controls.reopen();
    await screen.findByText('Sonucu öğren');
    await askMissing();
    fireEvent.click(button('Aynı bilgilerle yeniden dene'));
    await screen.findByText('Gider kaydedildi.');
    expect(controls.post.mock.calls[1][1].clientRequestId).toBe(first);
    expect(controls.photo).toHaveBeenCalledWith('g', file);
  });

  it('kaybolan devir yeniden gönderilince ekran kilitlenir', async () => {
    const controls = setup('cash');
    fireEvent.click(await screen.findByText('Vardiya devri'));
    fireEvent.change(screen.getByLabelText('Neden'), { target: { value: 'Vardiya' } });
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: 'Müdür' }));
    controls.server.answer = lost;
    fireEvent.click(screen.getByText('Kaydet'));
    await screen.findByText('Sonucu öğren');
    await askMissing();
    controls.server.answer = { ok: true };
    fireEvent.click(button('Aynı bilgilerle yeniden dene'));
    await waitFor(() => expect(controls.lock).toHaveBeenCalledOnce());
    expect(controls.post.mock.calls[1]).toEqual(controls.post.mock.calls[0]);
  });

  it('yönetici PIN’i saklanmaz, yeniden gönderirken baştan istenir', async () => {
    const expense = { id: 'g', description: 'Buz', categoryId: 'cat', createdAt: at, createdByName: 'Ayşe', amount: 500, source: 'POS' };
    const controls = setup('expense', { expenses: [expense] });
    fireEvent.click(await screen.findByText('Düzenle'));
    amount('6');
    const approve = async (pin: string) => {
      fireEvent.mouseDown(screen.getByLabelText('Onaylayan'));
      fireEvent.click(await screen.findByRole('option', { name: 'Müdür' }));
      fireEvent.change(screen.getByLabelText('Yönetici PIN'), { target: { value: pin } });
    };
    await approve('1234');
    controls.server.answer = lost;
    fireEvent.click(screen.getByText('Düzeltmeyi onayla'));
    await screen.findByText('Sonucu öğren');
    controls.view.unmount();
    controls.reopen();
    await screen.findByText('Sonucu öğren');
    await askMissing();
    fireEvent.click(button('Aynı bilgilerle yeniden dene'));
    expect(await screen.findByText(/Yönetici onayını yeniden girin/)).toBeVisible();
    expect(controls.post).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Gider tutarı (₺)')).toHaveValue('6,00');
    expect(screen.getByLabelText('Yönetici PIN')).toHaveValue('');
    await ready();
    await approve('4321');
    controls.server.answer = { id: 'g' };
    fireEvent.click(button('Aynı bilgilerle yeniden dene'));
    await waitFor(() => expect(controls.post).toHaveBeenCalledTimes(2));
    expect(controls.post.mock.calls[1][1]).toEqual({ ...controls.post.mock.calls[0][1], approval: { membershipId: 'm', pin: '4321' } });
  });

  it('hareketleri göremeyen kasiyere listeye bak denmez, yetkiliye yönlendirilir', async () => {
    const controls = setup('expense', { canReport: false });
    await loseExpense(controls);
    await askMissing();
    const ask = await giveUp();
    expect(ask.getByText(/yetkili/i)).toBeVisible();
  });

  it('hızlı ikinci dokunuş vazgeçmeyi iki kez çalıştırmaz', async () => {
    const controls = setup('expense');
    await loseExpense(controls);
    await askMissing();
    const accept = (await giveUp()).getByRole('button', { name: 'Vazgeç' });
    act(() => { accept.click(); accept.click(); });
    await waitFor(() => expect(screen.queryByText('Sonucu öğren')).toBeNull());
    expect(lookups(controls)).toHaveLength(2);
  });

  it('odak sonuç sorgusundan sonra uyarıda kalır', async () => {
    const controls = setup('expense');
    await loseExpense(controls);
    act(() => button('Sonucu öğren').focus());
    await askMissing();
    expect(screen.getByRole('group', { name: 'Bekleyen işlem' })).toContainElement(document.activeElement as HTMLElement);
  });
});

describe('işlemin kasa oturumu', () => {
  const opened = { acceptsSessionId: true, expenses: [{ id: 'g', description: 'Buz', categoryId: 'cat', createdAt: at, createdByName: 'Ayşe', amount: 500, source: 'POS' }], canApprove: true };
  const move = async (value = '10') => {
    fireEvent.change(await screen.findByLabelText('Tutar (₺)'), { target: { value } });
    fireEvent.change(screen.getByLabelText('Neden'), { target: { value: 'Bozuk' } });
    await act(async () => { fireEvent.click(screen.getByText(/^(Kaydet|Hareketi tekrar gönder)$/)); });
  };

  it('yenilemede taslak yoksa aynı bilgileri yeniden girmeyi anlatır ve eski işlem numarasını kullanır', async () => {
    const controls = setup('cash', opened);
    const saved = controls.server.answer;
    controls.server.answer = lost;
    await move();
    await screen.findByText('Sonucu öğren');
    const id = controls.post.mock.calls[0][1].clientRequestId;
    controls.view.unmount();
    controls.reload();
    await screen.findByText('Sonucu öğren');
    await askMissing();
    expect(screen.getByLabelText('Neden')).toHaveValue('');
    expect(screen.getByText(/Aynı bilgileri forma yeniden girin/)).toBeVisible();
    expect(screen.queryByText('Aynı bilgilerle yeniden dene')).toBeNull();
    expect(controls.post).toHaveBeenCalledTimes(1);
    controls.server.answer = saved;
    await move();
    await screen.findByText('Kasa hareketi kaydedildi.');
    expect(controls.post.mock.calls[1][1]).toMatchObject({ clientRequestId: id, reason: 'Bozuk', amount: 1000 });
  });

  it('hareket ve gider ekranda görünen oturumla gider', async () => {
    const { post } = setup('cash', opened);
    await move();
    await screen.findByText('Kasa hareketi kaydedildi.');
    fireEvent.click(screen.getByRole('tab', { name: 'Giderler' }));
    fireEvent.click(screen.getByText('Düzenle'));
    fireEvent.click(screen.getByText('Silmeyi onayla'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls.map(call => call[1].sessionId)).toEqual(['s', 's']);
  });

  it('açılış oturum göndermez', async () => {
    const { post } = setup('cash', { ...opened, session: null });
    fireEvent.click(await screen.findByText('Kasayı aç'));
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0][1]).not.toHaveProperty('sessionId');
  });

  it.each([{}, { acceptsSessionId: false }, { acceptsRequestId: undefined }])('sunucu bildirmediyse alan hiç gitmez %j', async fields => {
    const { post } = setup('cash', fields as Partial<State>);
    await move();
    await screen.findByText('Kasa hareketi kaydedildi.');
    await ready();
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0][1]).not.toHaveProperty('sessionId');
  });

  it('kasa değiştiyse işlem yazılmaz, kendiliğinden yeni kasaya gönderilmez', async () => {
    const controls = setup('cash', opened);
    await screen.findByLabelText('Tutar (₺)');
    controls.server.answer = () => {
      controls.server.state = { ...controls.server.state, session: { ...base.session!, id: 's2' } };
      throw new ApiError(409, 'Kasa bu arada kapanıp yeniden açıldı.', 'POS_DRAWER_SESSION_CHANGED');
    };
    await move();
    expect(await screen.findByText(/Bu işlem kaydedilmedi\. Yeni kasa için yeniden girin/)).toBeVisible();
    await ready();
    expect(screen.getByLabelText('Tutar (₺)')).toHaveValue('');
    expect(screen.queryByText('Sonucu öğren')).toBeNull();
    expect(controls.post).toHaveBeenCalledOnce();
    controls.server.answer = { ok: true };
    await move();
    await waitFor(() => expect(controls.post).toHaveBeenCalledTimes(2));
    expect(controls.post.mock.calls[1][1].sessionId).toBe('s2');
    expect(controls.post.mock.calls[1][1].clientRequestId).not.toBe(controls.post.mock.calls[0][1].clientRequestId);
  });

  it('kaybolan isteğin tekrarı da kasa değişti yanıtı alırsa belirsizlik biter', async () => {
    const controls = setup('cash', opened);
    await screen.findByLabelText('Tutar (₺)');
    controls.server.answer = lost;
    await move();
    await screen.findByText('Sonucu öğren');
    await ready();
    controls.server.answer = () => {
      controls.server.state = { ...controls.server.state, session: { ...base.session!, id: 's2' } };
      throw new ApiError(409, 'Kasa değişti.', 'POS_DRAWER_SESSION_CHANGED');
    };
    fireEvent.click(screen.getByText('Kaydet'));
    expect(await screen.findByText(/Bu işlem kaydedilmedi/)).toBeVisible();
    await ready();
    expect(sessionStorage.length).toBe(0);
  });

  it('önceki kasaya yazılan kayıt bulununca bunu söyler', async () => {
    const controls = setup('cash', opened);
    await screen.findByLabelText('Tutar (₺)');
    controls.server.answer = lost;
    await move();
    await screen.findByText('Sonucu öğren');
    controls.server.lookup = { recorded: true, kind: 'IN', amount: 1000, createdAt: at, sessionId: 's' };
    controls.server.state = { ...controls.server.state, session: { ...base.session!, id: 's2' } };
    fireEvent.click(screen.getByText('Sonucu öğren'));
    expect(await screen.findByText(/Kayıt bulundu .* Önceki kasaya yazıldı/)).toBeVisible();
  });

  describe('sonucu bilinmeyen işlem varken kasa kapanıp yeniden açılır', () => {
    async function loseThenReopen(changes: Partial<State> = {}) {
      const controls = setup('cash', opened);
      await screen.findByLabelText('Tutar (₺)');
      controls.server.answer = lost;
      await move();
      await screen.findByText('Sonucu öğren');
      controls.server.answer = { ok: true };
      controls.server.state = { ...controls.server.state, session: { ...base.session!, id: 's2' }, ...changes };
      return controls;
    }
    const past = () => screen.findByRole('alert', { name: 'Önceki kasadaki işlem' });

    it.each(['yenileme', 'sayfa yenileme'])('%s bekleyen işlemi sessizce düşürmez', async way => {
      const controls = await loseThenReopen();
      if (way === 'yenileme') fireEvent.click(screen.getByText('Yenile'));
      else { controls.view.unmount(); controls.reload(); }
      expect(await past()).toHaveTextContent(/sonucu bilinmiyor.*Para girişi · ₺10,00/);
      await ready();
      fireEvent.click(screen.getByText('Sonucu öğren'));
      const unsaved = await screen.findByRole('alert', { name: 'Kaydedilmemiş işlem' });
      expect(unsaved).toHaveTextContent('Para girişi · ₺10,00');
      expect(unsaved).toHaveTextContent(/ikinci kez yazmayın/);
      expect(screen.queryByText('Sonucu öğren')).toBeNull();
      expect(sessionStorage.length).toBe(0);
      expect(controls.post).toHaveBeenCalledOnce();
    });

    it('önceki kasaya yazılmışsa bunu söyler, yeni kasadaki yazıyı silmez', async () => {
      const controls = await loseThenReopen();
      fireEvent.click(screen.getByText('Yenile'));
      await past();
      await ready();
      fireEvent.change(screen.getByLabelText('Tutar (₺)'), { target: { value: '7' } });
      controls.server.lookup = { recorded: true, kind: 'IN', amount: 1000, createdAt: at, sessionId: 's' };
      fireEvent.click(screen.getByText('Sonucu öğren'));
      expect(await screen.findByText(/Kayıt bulundu .* Önceki kasaya yazıldı/)).toBeVisible();
      expect(screen.getByLabelText('Tutar (₺)')).toHaveValue('7');
      expect(sessionStorage.length).toBe(0);
    });

    it('sorgu yanıtsız kalırsa uyarı durur, yeni kasada işlem yapılabilir', async () => {
      const controls = await loseThenReopen();
      fireEvent.click(screen.getByText('Yenile'));
      await past();
      await ready();
      controls.server.lookup = new TypeError('lost');
      fireEvent.click(screen.getByText('Sonucu öğren'));
      await waitFor(() => expect(lookups(controls)).toHaveLength(1));
      await ready();
      expect(await past()).toBeVisible();
      await move();
      expect(await screen.findByText('Kasa hareketi kaydedildi.')).toBeVisible();
      expect(controls.post.mock.calls[1][1].sessionId).toBe('s2');
      expect(controls.post.mock.calls[1][1].clientRequestId).not.toBe(controls.post.mock.calls[0][1].clientRequestId);
      expect(await past()).toBeVisible();
    });

    it('kasa kapalıyken de görünür; sorgu bilmeyen sunucuda gösterilmez', async () => {
      const controls = await loseThenReopen({ session: null });
      fireEvent.click(screen.getByText('Yenile'));
      expect(await past()).toBeVisible();
      controls.server.state = { ...controls.server.state, acceptsRequestId: undefined };
      await ready();
      fireEvent.click(screen.getByText('Yenile'));
      await waitFor(() => expect(screen.queryByRole('alert', { name: 'Önceki kasadaki işlem' })).toBeNull());
    });
  });
});

it('bekleyen işlem metinleri altı dilde vardır', () => {
  const pairs = [...(drawerSource + pendingSource).matchAll(/\bt\(\s*'([^']+)',\s*'([^']+)'\s*\)/g)].map(m => [m[1], m[2]]);
  expect(pairs.length).toBeGreaterThan(100);
  const missing = pairs.flatMap(([tr, en]) => (['nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const)
    .filter(lang => translate(lang, '\u0000', en) === '\u0000').map(lang => lang + ': ' + tr));
  expect(missing).toEqual([]);
});

describe('kayıt kesinleştiğinde güncel kasa gelene dek yalnız yenileme', () => {
  it('açılış kaydını tekrar göndermez ve yeni oturum görülmeden nakit tahsilata yönlendirmez', async () => {
    const { get, post, server } = setup('cash', { session: null });
    const open = await screen.findByText('Kasayı aç');
    server.answer = { id: 's' };
    get.mockRejectedValueOnce(new TypeError('offline'));
    fireEvent.click(open);
    await ready();
    expect(screen.queryByText('Kasayı aç')).toBeNull();
    expect(screen.queryByText(/Nakit ödeme alabilirsiniz/)).toBeNull();
    expect(screen.getByText(/Açılış kaydı bulundu/)).toBeVisible();
    server.state = base;
    fireEvent.click(button('Yenile'));
    await screen.findByText('Para girişi');
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('gider kaydı ve fiş yükleme sonucu ayrı kalır (fiş hatası %s)', async failed => {
    const { get, post, photo } = setup('expense');
    fireEvent.click(await screen.findByText('Sarf'));
    amount('7,25');
    const file = new File(['x'], 'fis.jpg', { type: 'image/jpeg' });
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } });
    if (failed) photo.mockRejectedValueOnce(new TypeError('upload'));
    get.mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new TypeError('offline'));
    fireEvent.click(button('Gider ekle'));
    for (let i = 0; i < 2; i++) {
      await ready();
      expect(screen.queryByText('Gider ekle')).toBeNull();
      expect(screen.getByText('Gider kaydedildi.')).toBeVisible();
      expect(!!screen.queryByText(/Fiş yüklenemedi/)).toBe(failed);
      fireEvent.click(button('Yenile'));
    }
    await screen.findByText('Gider ekle');
    expect(!!screen.queryByText(/Fiş yüklenemedi/)).toBe(failed);
    expect(screen.getByLabelText('Gider tutarı (₺)')).toHaveValue('');
    expect(post).toHaveBeenCalledTimes(1);
    expect(photo).toHaveBeenCalledTimes(1);
  });
});
