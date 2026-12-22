/**
 * Kasa personeli ekleme formu, tek seferlik PIN, PIN yenileme, düzenleme ve
 * ayrılış uyarıları (#204). Sahte sunucunun yanıtları gerçek sunucudan (#198).
 */
import 'fake-indexeddb/auto';
import { CacheProvider } from '@emotion/react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App, makeQueryClient } from '../../App';
import { t } from '../../i18n';
import { freshEmotionCache } from '../../test/emotion';
import { fakeApi, reply, STAFF_ROLE } from '../../test/fakeApi';
import { TILL_ID, TILL_NAME } from '../../test/kasaPersoneli';
import {
  KADIKOY, lostAnswer, MERKEZ, TAKEN_PIN, tillServer, type TillServerOptions } from '../../test/kasaPersoneliSunucusu';
import { signedIn } from '../../test/personnelFixtures';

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
const listed = (v: View, name: string) => v.server.members.filter((m) => m.user.fullName === name);

async function form(ui = userEvent.setup()) {
  await ui.click(await screen.findByRole('button', { name: t('Kasa personeli ekle') }));
  return within(await screen.findByRole('dialog', { name: t('Kasa personeli ekle') }));
}
const nameField = (d: ReturnType<typeof within>) => d.getByRole('textbox', { name: new RegExp(t('Ad soyad')) });
const submit = (d: ReturnType<typeof within>, label = 'Personeli ekle') => d.getByRole('button', { name: t(label) });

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


const edit = async (ui: ReturnType<typeof userEvent.setup>) => {
  await ui.click(await screen.findByRole('button', { name: `${TILL_NAME} düzenle` }));
  return within(await screen.findByRole('dialog', { name: TILL_NAME }));
};

describe('KIRMIZI: açık hatalar', () => {
  it('K1 PIN yenileme yanıtı kaybolursa PIN’in değişmiş olabileceği söylenir', async () => {
    const ui = userEvent.setup();
    open({ path: accountTab, routes: { [`PUT /pos/staff/${TILL_ID}/pin`]: () => lostAnswer() } });
    await ui.click(await screen.findByRole('button', { name: 'Yeni PIN üret' }, { timeout: 15000 }));
    const d = within(await screen.findByRole('dialog'));
    await ui.click(d.getByRole('button', { name: 'Yeni PIN üret' }));
    expect(await d.findByRole('alert')).toHaveTextContent(/PIN değişmiş olabilir/);
  });

  it('K2 düzenleme yanıtı kaybolursa değişikliğin doğrulanamadığı söylenir', async () => {
    const ui = userEvent.setup();
    open({ routes: { [`PATCH /members/${TILL_ID}`]: () => lostAnswer() } });
    const d = await edit(ui);
    await ui.type(nameField(d), 'ci');
    await ui.click(d.getByRole('button', { name: 'Kaydet' }));
    expect(await d.findByRole('alert')).toHaveTextContent(/Değişiklik doğrulanamadı/);
  });

  it('K3 kapanan şubedeki kişi başka şubeye geçirilebilir', async () => {
    const ui = userEvent.setup();
    // Gerçek sunucu kapanan şubeyi seçeneklerden çıkarır, bu değişikliği ise 200 ile kabul eder.
    const v = open({ options: (o) => { o.branches = o.branches.filter((b) => b.id !== MERKEZ); }, routes: { [`PATCH /members/${TILL_ID}`]: {} } });
    const d = await edit(ui);
    await ui.click(d.getByRole('combobox', { name: 'Şubeler' }));
    await ui.click(await screen.findByRole('option', { name: /Kadıköy/ }));
    await ui.keyboard('{Escape}');
    expect(d.getByRole('button', { name: 'Kaydet' })).toBeEnabled();
    await ui.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(v.api.find('PATCH', `/members/${TILL_ID}`)[0].body.units).toEqual([{ branchId: KADIKOY }]));
  });

  it('K4 rolü sonradan genişleyen kişi rolü değiştirilmeden pasife alınabilir', async () => {
    const ui = userEvent.setup();
    const v = open({
      options: (o) => { const r = o.roles.find((x) => x.id === STAFF_ROLE)!; Object.assign(r, { allowed: false, blockedReason: 'NOT_TILL_PERMISSION', blockedPermissions: [{ permission: 'TASK_MANAGE', scope: 'BRANCH', label: 'Görev ve kontrol listesi yönet' }] }); },
      routes: { [`PATCH /members/${TILL_ID}`]: {} },
    });
    const d = await edit(ui);
    await ui.click(d.getByRole('switch', { name: 'Etkin' }));
    expect(d.getByRole('button', { name: 'Kaydet' })).toBeEnabled();
    await ui.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(v.api.find('PATCH', `/members/${TILL_ID}`)[0].body.status).toBe('DISABLED'));
  });

  it('K5 yanıt kaybolunca form kapatılırsa kaydedilen kişi listede görünür', async () => {
    const ui = userEvent.setup();
    const v = open({ options: oneBranch, afterSave: () => lostAnswer() });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(submit(d));
    await d.findByText(/kişi listesini kontrol edin/);
    await ui.click(d.getByRole('button', { name: 'Vazgeç' }));
    expect(listed(v, 'Ece Kaya')).toHaveLength(1);
    expect(await screen.findByRole('button', { name: 'Ece Kaya kartını aç' })).toBeInTheDocument();
  });

  it('K6 ulaşmayan istekten sonra PIN kullanılıyor denirse PIN değiştirilebilir', async () => {
    const ui = userEvent.setup();
    const v = open({ options: oneBranch, beforeSave: (n) => (n === 1 ? lostAnswer() : undefined) });
    const d = await form(ui);
    await ui.type(nameField(d), 'Ece Kaya');
    await ui.click(d.getByRole('radio', { name: 'Kendim belirleyeceğim' }));
    const pin = d.getByLabelText(/^PIN\b/, { selector: 'input[type=password]' });
    await ui.type(pin, TAKEN_PIN);
    await ui.click(submit(d));
    await d.findByText(/Yanıt alınamadı/);
    await ui.click(submit(d, 'Tekrar dene'));
    await d.findByText(/Bu PIN kullanılamıyor/);
    // Sunucu aynı kimliği PIN'den önce arar: bu yanıt kişinin kaydedilmediğini kesinleştirir.
    expect(listed(v, 'Ece Kaya')).toHaveLength(0);
    expect(pin).toBeEnabled();
  });

  it('K7 ayrılış denetimi yanıt vermezse ayrılış uyarısız kaydedilebilir', async () => {
    const ui = userEvent.setup();
    const v = open({ path: accountTab, routes: { [`GET /personnel/people/${TILL_ID}/departure-check`]: reply(500, { message: 'Internal server error' }) } });
    await ui.click(await screen.findByRole('button', { name: 'İşten ayrılışı kaydet' }));
    const d = within(await screen.findByRole('dialog'));
    await d.findByRole('alert');
    expect(d.getByRole('button', { name: 'Ayrılışı kaydet' })).toBeEnabled();
    await ui.click(d.getByRole('button', { name: 'Ayrılışı kaydet' }));
    await waitFor(() => expect(v.api.find('POST', `/personnel/people/${TILL_ID}/departure`)).toHaveLength(1));
  });

  it('K8 verilemeyen rolün nedeni kısa kalır (gerçek sunucuda 87 izin adı)', async () => {
    const ui = userEvent.setup();
    open();
    const d = await form(ui);
    await ui.click(d.getByRole('combobox', { name: /Rol/ }));
    for (const o of await screen.findAllByRole('option')) expect(o.textContent!.length).toBeLessThan(250);
  });

  describe('K9 izin istisnası', () => {
    /** Kasa personeline verilebilen izinler (#198, apps/api/src/access/till-permissions.ts). */
    const ALLOWED = [
      'POS_SELL', 'POS_TAKE_PAYMENT', 'POS_REPRINT', 'POS_TABLE_TAKEOVER', 'POS_STOCK_OUT', 'POS_ASSIGN_WAITER', 'POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MOVE_LINES',
      'POS_TREAT', 'POS_VOID', 'POS_TICKET_CANCEL', 'POS_WASTE', 'POS_DISCOUNT', 'POS_PRICE_OVERRIDE', 'POS_PRICE_INCREASE', 'POS_PAYMENT_VOID', 'POS_PAYMENT_EDIT', 'POS_REFUND',
      'POS_UNPAID', 'POS_LOYALTY', 'POS_REOPEN', 'POS_CASH_DRAWER', 'LOYALTY_OPERATE', 'BUSINESS_VIEW', 'BRANCH_VIEW', 'SHIFT_VIEW', 'ATTENDANCE_SELF', 'ATTENDANCE_VIEW',
      'LEAVE_REQUEST', 'TASK_VIEW', 'COUNT_SUBMIT', 'BONUS_SELF',
    ];
    const BLOCKED = ['POS_APPROVE', 'POS_REPORTS_VIEW', 'SHIFT_MANAGE', 'PAYROLL_VIEW', 'STOCK_VIEW'];
    const def = (key: string) => ({ key, label: `İzin ${key}`, group: 'Deneme', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN'] });
    const PUT = `/members/${TILL_ID}/permission-overrides`;
    async function dialog(keys: string[]) {
      const ui = userEvent.setup();
      const v = open({
        path: `/panel/kisiler/${TILL_ID}?sekme=izin-istisnalari`,
        routes: { 'GET /permissions': keys.map(def), ...Object.fromEntries(keys.map((k) => [`PUT ${PUT}/${k}`, reply(200, {})])) },
      });
      await ui.click(await screen.findByRole('button', { name: 'İstisna ekle' }));
      const d = within(await screen.findByRole('dialog'));
      const pick = async (label: string, option: string) => {
        await ui.click(d.getByRole('combobox', { name: label }));
        await ui.click(await screen.findByRole('option', { name: option }));
      };
      const sent = () => v.api.calls.filter((r) => r.method === 'PUT' && r.path.startsWith(PUT));
      return { ui, d, pick, sent };
    }
    /** Listede seçilebilen izinler; sunulmayan ya da kapalı olan sayılmaz. */
    const choices = async () =>
      (await screen.findAllByRole('option')).filter((o) => o.getAttribute('aria-disabled') !== 'true').flatMap((o) => /İzin ([A-Z_]+)/.exec(o.textContent ?? '')?.[1] ?? []);

    it('K9 kasa personeline verilemeyen izin seçilemez ve hiç istek gitmez', async () => {
      const { ui, d, sent } = await dialog(['POS_APPROVE', 'POS_REFUND']);
      await ui.click(d.getByRole('combobox', { name: 'İzin' }));
      expect(await choices()).toEqual(['POS_REFUND']);
      const blocked = screen.queryByRole('option', { name: /POS_APPROVE/ });
      if (blocked) await userEvent.setup({ pointerEventsCheck: 0 }).click(blocked);
      await ui.keyboard('{Escape}');
      if (screen.queryByRole('dialog')) await ui.click(d.getByRole('button', { name: 'Kaydet' }));
      expect(sent()).toEqual([]);
    });

    it('K9 verilebilen 33 iznin hepsi seçilebilir, ötekiler seçilemez', async () => {
      const { ui, d } = await dialog([...ALLOWED, ...BLOCKED]);
      await ui.click(d.getByRole('combobox', { name: 'İzin' }));
      expect(ALLOWED).toHaveLength(33);
      expect((await choices()).sort()).toEqual([...ALLOWED].sort());
    });

    it('K9 kapsam yalnız bağlı şubeleri ya da kendisidir; seçilen kapsam gider', async () => {
      const { ui, d, pick, sent } = await dialog(['POS_REFUND']);
      await pick('İzin', 'İzin POS_REFUND');
      await ui.click(d.getByRole('combobox', { name: 'Kapsam' }));
      expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Bağlı şubeleri', 'Yalnız kendisi']);
      await ui.click(screen.getByRole('option', { name: 'Bağlı şubeleri' }));
      await ui.click(d.getByRole('button', { name: 'Kaydet' }));
      await waitFor(() => expect(sent()).toHaveLength(1));
      expect(sent()[0].path).toBe(`${PUT}/POS_REFUND`);
      expect(sent()[0].body).toMatchObject({ effect: 'GRANT', scope: 'BRANCH' });
    });

    it('K9 rolündeki izin geri alınabilir', async () => {
      const { ui, d, pick, sent } = await dialog(['POS_REPRINT', 'POS_APPROVE']);
      await pick('İzin', 'İzin POS_REPRINT (rolde: Bağlı şubeleri)');
      await pick('İşlem', 'Rolündeki izni geri al');
      await ui.click(d.getByRole('button', { name: 'Kaydet' }));
      await waitFor(() => expect(sent()).toHaveLength(1));
      expect(sent()[0].path).toBe(`${PUT}/POS_REPRINT`);
      expect(sent()[0].body).toMatchObject({ effect: 'REVOKE' });
      expect(sent()[0].body).not.toHaveProperty('scope');
    });
  });
});
