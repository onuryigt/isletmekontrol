/** D1-9 (A·P-129): kişi kartının Hesap sekmesinde satış ekranı PIN'i. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ownerAccess } from '../../../test/fakeApi';
import { detailRoutes, ID, signedIn } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';

const access = (pos = true): MyAccess => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: pos } } as MyAccess;
};
const status = (over: Record<string, unknown> = {}) => ({
  eligible: true,
  canManage: true,
  hasPin: true,
  locked: false,
  lockedUntil: null,
  pinSetAt: '2026-12-01T09:00:00Z',
  setByName: 'Ayşe Yılmaz',
  lastUsedAt: '2026-12-12T18:30:00Z',
  ...over,
});

describe('kişi kartı: satış ekranı PIN\'i', () => {
  it('durum gösterilir; PIN hiçbir yerde açık yazılmaz; yenileme gizli alanlarla var olan uca gider', async () => {
    const user = userEvent.setup();
    const { api, container } = renderApp(`/panel/kisiler/${ID}?sekme=hesap`, {
      ...signedIn,
      routes: { ...detailRoutes(access()), [`GET /pos/staff/${ID}/pin-status`]: status(), [`PUT /pos/staff/${ID}/pin`]: { ok: true } },
    });
    const section = await screen.findByRole('region', { name: "Satış ekranı PIN'i" });
    expect(await within(section).findByText('PIN var')).toBeInTheDocument();
    expect(within(section).getByText(/Belirlendi: .*Ayşe Yılmaz · son kullanım/)).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: "PIN'i yenile" }));
    const dialog = await screen.findByRole('dialog');
    const inputs = dialog.querySelectorAll('input');
    expect(inputs.length).toBeGreaterThanOrEqual(2);
    inputs.forEach((i) => expect(i).toHaveAttribute('type', 'password'));
    await user.type(inputs[0], '2580');
    await user.type(inputs[1], '2580');
    await user.click(within(dialog).getByRole('button', { name: "PIN'i kaydet" }));
    await waitFor(() => expect(api.find('PUT', `/pos/staff/${ID}/pin`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/staff/${ID}/pin`)[0].body).toEqual({ pin: '2580' });
    expect(await screen.findByText(/için PIN kaydedildi/)).toBeInTheDocument();
    // Girilen PIN sayfanın hiçbir yerinde metin olarak kalmaz.
    expect(container.textContent).not.toContain('2580');
  });

  it('PIN yoksa "PIN belirle"; satış yetkisi yoksa açıklama; modül kapalıysa satır yok', async () => {
    const { unmount } = renderApp(`/panel/kisiler/${ID}?sekme=hesap`, { ...signedIn, routes: { ...detailRoutes(access()), [`GET /pos/staff/${ID}/pin-status`]: status({ hasPin: false, pinSetAt: null, lastUsedAt: null }) } });
    const section = await screen.findByRole('region', { name: "Satış ekranı PIN'i" });
    expect(await within(section).findByRole('button', { name: 'PIN belirle' })).toBeInTheDocument();
    expect(within(section).getByText('PIN yok')).toBeInTheDocument();
    unmount();

    const second = renderApp(`/panel/kisiler/${ID}?sekme=hesap`, { ...signedIn, routes: { ...detailRoutes(access()), [`GET /pos/staff/${ID}/pin-status`]: status({ eligible: false, hasPin: false }) } });
    expect(await screen.findByText(/satış ekranı yetkisi yok/)).toBeInTheDocument();
    second.unmount();

    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=hesap`, { ...signedIn, routes: detailRoutes(access(false)) });
    expect(await screen.findByRole('region', { name: 'Hesap ve rol' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: "Satış ekranı PIN'i" })).not.toBeInTheDocument();
    expect(api.find('GET', `/pos/staff/${ID}/pin-status`)).toHaveLength(0);
  });
});

it.each([true, false])('yalnız QR ayarı açıkken PIN verilemez ve değişiklik onaysız gönderilmez (%s)', async qrOnly => {
  const user = userEvent.setup();
  const path = `/pos/staff/${ID}/qr-only`;
  const { api } = renderApp(`/panel/kisiler/${ID}?sekme=hesap`, { ...signedIn, routes: {
    ...detailRoutes(access()), [`GET /pos/staff/${ID}/pin-status`]: status({ hasPin: !qrOnly, qrOnly }),
    [`PUT ${path}`]: { qrOnly: !qrOnly },
  } });
  const section = within(await screen.findByRole('region', { name: "Satış ekranı PIN'i" }));
  const label = qrOnly ? 'PIN kullanımına izin ver' : 'Yalnız QR ile giriş';
  const button = await section.findByRole('button', { name: new RegExp(label) });
  if (qrOnly) expect(section.queryByRole('button', { name: /PIN belirle|yenile|kaldır/ })).toBeNull();
  await user.click(button);
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(qrOnly ? /Eski PIN geri gelmez/ : /Mevcut PIN silinir/)).toBeVisible();
  expect(api.find('PUT', path)).toHaveLength(0);
  await user.click(dialog.getByRole('button', { name: label }));
  await waitFor(() => expect(api.find('PUT', path).map(r => r.body)).toEqual([{ enabled: !qrOnly }]));
});
