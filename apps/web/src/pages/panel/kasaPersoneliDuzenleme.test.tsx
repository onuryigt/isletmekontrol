/**
 * Kasa personelini düzenlemede gerçek sunucuyla denenen durumlar (#204): yalnız
 * pasife alma, yanıtı kaybolan düzenlemenin sonucu ve sunucudaki izin listesi.
 */
import 'fake-indexeddb/auto';
import { CacheProvider } from '@emotion/react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App, makeQueryClient } from '../../App';
import { freshEmotionCache } from '../../test/emotion';
import { fakeApi, reply, STAFF_ROLE, type FakeRequest } from '../../test/fakeApi';
import { answer, TILL_ID, TILL_NAME } from '../../test/kasaPersoneli';
import { lostAnswer, MERKEZ, tillServer, type TillOptions, type TillServerOptions } from '../../test/kasaPersoneliSunucusu';
import { signedIn } from '../../test/personnelFixtures';

const MEMBER = `/members/${TILL_ID}`;

function open(opts: TillServerOptions & { path?: string } = {}) {
  localStorage.setItem('ik.token', signedIn.token);
  localStorage.setItem('ik.account', signedIn.accountId);
  const server = tillServer(opts);
  const api = fakeApi(server.routes);
  const qc = makeQueryClient();
  qc.setDefaultOptions({ queries: { ...qc.getDefaultOptions().queries, retry: false } });
  render(
    <CacheProvider value={freshEmotionCache()}>
      <MemoryRouter initialEntries={[opts.path ?? '/panel/kisiler']}>
        <App fetchImpl={api.fetchImpl} queryClient={qc} />
      </MemoryRouter>
    </CacheProvider>,
  );
  return { api, server };
}
const edit = async (ui: ReturnType<typeof userEvent.setup>, name = TILL_NAME) => {
  await ui.click(await screen.findByRole('button', { name: `${name} düzenle` }));
  return within(await screen.findByRole('dialog', { name }));
};
const save = (d: ReturnType<typeof within>) => d.getByRole('button', { name: 'Kaydet' });

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('kasa personelini yalnız pasife alma', () => {
  const roleBlocked = (o: TillOptions) =>
    void Object.assign(o.roles.find((r) => r.id === STAFF_ROLE)!, {
      allowed: false, blockedReason: 'NOT_TILL_PERMISSION', blockedPermissions: [{ permission: 'TASK_MANAGE', scope: 'BRANCH', label: 'Görev ve kontrol listesi yönet' }],
    });
  const branchGone = (o: TillOptions) => void (o.branches = o.branches.filter((b) => b.id !== MERKEZ));

  it.each([['rolü artık verilemiyorsa', roleBlocked], ['şubesi listede yoksa', branchGone]])('%s ad, rol ve şube hiç gönderilmez', async (_n, options) => {
    const ui = userEvent.setup();
    const v = open({ options, routes: { [`PATCH ${MEMBER}`]: {} } });
    const d = await edit(ui);
    expect(save(d)).toBeDisabled();
    await ui.click(d.getByRole('switch', { name: 'Etkin' }));
    await ui.click(save(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(v.api.find('PATCH', MEMBER).map((c) => c.body)).toEqual([{ status: 'DISABLED' }]);
  });
});

describe('yanıtı kaybolan düzenleme', () => {
  it('kaydedildiyse pencere kapanınca listede yeni ad görünür', async () => {
    const ui = userEvent.setup();
    const v = open({
      routes: {
        [`PATCH ${MEMBER}`]: ({ body }: FakeRequest) => {
          v.server.members.find((m) => m.id === TILL_ID)!.user.fullName = body.fullName;
          return lostAnswer();
        },
      },
    });
    const d = await edit(ui);
    await ui.type(d.getByRole('textbox', { name: /Ad soyad/ }), 'ci');
    await ui.click(save(d));
    await d.findByRole('alert');
    await ui.click(d.getByRole('button', { name: 'Vazgeç' }));
    expect(await screen.findByRole('button', { name: 'Ali Demirci düzenle' })).toBeInTheDocument();
    expect(v.api.find('PATCH', MEMBER)).toHaveLength(1);
  });

  it('sunucuya ulaşmadıysa aynı pencereden yeniden kaydedilir', async () => {
    const ui = userEvent.setup();
    let n = 0;
    const v = open({ routes: { [`PATCH ${MEMBER}`]: () => (++n === 1 ? lostAnswer() : reply(200, {})) } });
    const d = await edit(ui);
    await ui.type(d.getByRole('textbox', { name: /Ad soyad/ }), 'ci');
    await ui.click(save(d));
    await d.findByRole('alert');
    await ui.click(save(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const sent = v.api.find('PATCH', MEMBER).map((c) => c.body);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });
});

it('izin istisnasında seçilebilen izinler sunucudaki kasa listesiyle aynıdır', async () => {
  const src = (file: string) => readFileSync(resolve(process.cwd(), '../api/src/access', file), 'utf8');
  const allowed = [.../TILL_PERMISSIONS[^=]*= \[([^\]]*)\]/.exec(src('till-permissions.ts'))![1].matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
  const all = [...src('permissions.ts').matchAll(/\{ key: '([A-Z_]+)'/g)].map((m) => m[1]);
  expect(allowed.length).toBeGreaterThan(30);
  expect(all.length).toBeGreaterThan(allowed.length);
  expect(all).toEqual(expect.arrayContaining(allowed));

  const ui = userEvent.setup();
  open({
    path: `/panel/kisiler/${TILL_ID}?sekme=izin-istisnalari`,
    routes: {
      'GET /permissions': all.map((key) => ({ key, label: `İzin ${key}`, group: 'Deneme', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN'] })),
      // Rolündeki izin geri almak için her durumda seçilebilir; burada yalnız verilebilenler sayılsın.
      [`GET ${MEMBER}/permission-overrides`]: { ...answer<object>('overrides'), rolePermissions: {} },
    },
  });
  await ui.click(await screen.findByRole('button', { name: 'İstisna ekle' }, { timeout: 15000 }));
  await ui.click(within(await screen.findByRole('dialog')).getByRole('combobox', { name: 'İzin' }));
  const offered = (await screen.findAllByRole('option')).filter((o) => o.getAttribute('aria-disabled') !== 'true').flatMap((o) => o.getAttribute('data-value') || []);
  expect(offered.sort()).toEqual(allowed.sort());
});
