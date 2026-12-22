/** KIRMIZI: gerçek sunucu denemesinde bulunan açık hatalar (#204, a1e8f12f). */
import 'fake-indexeddb/auto';
import { CacheProvider } from '@emotion/react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { App, makeQueryClient } from '../../App';
import { freshEmotionCache } from '../../test/emotion';
import { fakeApi, reply } from '../../test/fakeApi';
import { TILL_ID, TILL_NAME } from '../../test/kasaPersoneli';
import { KADIKOY, lostAnswer, tillServer, type TillServerOptions } from '../../test/kasaPersoneliSunucusu';
import { signedIn } from '../../test/personnelFixtures';

const PATCH = `/members/${TILL_ID}`;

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

describe('KIRMIZI', () => {
  it('G1 yetkilinin göremediği şube, şube seçimine dokununca sessizce düşmez', async () => {
    const ui = userEvent.setup();
    const v = open({ options: (o) => { o.branches = o.branches.filter((b) => b.id !== KADIKOY); }, routes: { [`PATCH ${PATCH}`]: {} } });
    v.server.members.find((m) => m.id === TILL_ID)!.units.push({ businessId: null, branchId: KADIKOY });
    const d = await edit(ui);
    await ui.click(d.getByRole('combobox', { name: 'Şubeler' }));
    for (let i = 0; i < 2; i += 1) await ui.click(await screen.findByRole('option', { name: /Merkez/ }));
    await ui.keyboard('{Escape}');
    if (!save(d).hasAttribute('disabled')) await ui.click(save(d));
    for (const c of v.api.find('PATCH', PATCH)) expect(c.body.units).toContainEqual({ branchId: KADIKOY });
  });

  it('G2 yanıt kaybolduktan sonra kaydedilen kişi, form kapatılınca listede görünür', async () => {
    const ui = userEvent.setup();
    let commit!: () => void;
    const v = open({ options: (o) => void o.branches.splice(1), beforeSave: () => lostAnswer() });
    commit = () => { const m = structuredClone(v.server.members.find((x) => x.id === TILL_ID)!); v.server.members.push({ ...m, id: 'ece', user: { ...m.user, id: 'u-ece', fullName: 'Ece Kaya' } }); };
    await ui.click(await screen.findByRole('button', { name: 'Kasa personeli ekle' }));
    const d = within(await screen.findByRole('dialog'));
    await ui.type(d.getByRole('textbox', { name: /Ad soyad/ }), 'Ece Kaya');
    await ui.click(d.getByRole('button', { name: 'Personeli ekle' }));
    await d.findByText(/Yanıt alınamadı/);
    await new Promise((r) => setTimeout(r, 300));
    commit();
    await ui.click(d.getByRole('button', { name: 'Vazgeç' }));
    expect(await screen.findByRole('button', { name: 'Ece Kaya kartını aç' })).toBeInTheDocument();
  });

  it('G4 yalnız adı değiştirilen kişinin durumu, rolü ve şubesi yeniden yazılmaz', async () => {
    const ui = userEvent.setup();
    const v = open({ routes: { [`PATCH ${PATCH}`]: {} } });
    const d = await edit(ui);
    await ui.type(d.getByRole('textbox', { name: /Ad soyad/ }), 'ci');
    await ui.click(save(d));
    expect(v.api.find('PATCH', PATCH).map((c) => c.body)).toEqual([{ fullName: 'Ali Demirci' }]);
  });

  it('G5 yanıtsız kalan ekleme sonra rol yüzünden reddedilirse form yeniden düzenlenebilir', async () => {
    const ui = userEvent.setup();
    let n = 0;
    open({
      options: (o) => void o.branches.splice(1),
      routes: { 'POST /members/till': () => (++n === 1 ? lostAnswer() : reply(400, { statusCode: 400, code: 'TILL_ROLE_NOT_ALLOWED', message: 'Bu rol kasa personeline verilemez.' })) },
    });
    await ui.click(await screen.findByRole('button', { name: 'Kasa personeli ekle' }));
    const d = within(await screen.findByRole('dialog'));
    await ui.type(d.getByRole('textbox', { name: /Ad soyad/ }), 'Ece Kaya');
    await ui.click(d.getByRole('button', { name: 'Personeli ekle' }));
    await d.findByText(/Yanıt alınamadı/);
    await ui.click(d.getByRole('button', { name: 'Tekrar dene' }));
    await d.findByText(/Bu rol kasa personeline verilemez/);
    expect(d.getByRole('combobox', { name: /Rol/ })).not.toHaveAttribute('aria-disabled', 'true');
  });
});
