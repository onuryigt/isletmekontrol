import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BRANCH_ID, accountSummary, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const path = '/platform/ai-settings';
const settings = {
  configured: true, hint: '••••abcd', enabled: false, branchIds: [], source: 'environment',
  branches: [{ id: BRANCH_ID, name: 'Karaali', accountName: 'Örnek', businessName: 'Pide' }],
};
const demoKey = 'sk-' + 'A'.repeat(24);
const show = (role: 'ADMIN' | 'SUPPORT' | 'OPERATIONS', routes: Record<string, Route> = {}) =>
  renderApp('/yonetim/yapay-zeka', { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    ['GET ' + path]: settings,
    ['PUT ' + path]: { ...settings, source: 'panel', enabled: true, branchIds: [BRANCH_ID] },
    ['DELETE ' + path]: { ...settings, configured: false, hint: null, source: 'none' },
    ['POST ' + path + '/test']: { ok: true },
    ...routes,
  } });

beforeEach(() => sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({
  token: 'psess', expiresAt: new Date(Date.now() + 60000).toISOString(),
})));
afterEach(() => sessionStorage.clear());

describe('Platform yapay zekâ yönetimi', () => {
  it.each(['SUPPORT', 'OPERATIONS'] as const)('%s rolü ayarları veya şubeleri sorgulamaz', async role => {
    const { api } = show(role);
    expect(await screen.findByText(/Bu sayfa için yetkiniz yok/)).toBeVisible();
    expect(api.find('GET', path)).toHaveLength(0);
    expect(screen.queryByLabelText('OpenAI API anahtarı')).toBeNull();
  });

  it('anahtar değişmeden şube iznini onayla kaydeder', async () => {
    const actor = userEvent.setup();
    const { api } = show('ADMIN');
    await actor.click(await screen.findByLabelText(/Seçili şubelerde/));
    expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
    await actor.click(screen.getByLabelText('Örnek · Pide · Karaali'));
    await actor.click(screen.getByText('Ayarları kaydet'));
    const prompt = within(await screen.findByRole('dialog'));
    expect(api.find('PUT', path)).toHaveLength(0);
    await actor.click(prompt.getByText('Onayla ve kaydet'));
    expect(await screen.findByText('Yapay zekâ ayarları kaydedildi.')).toBeVisible();
    const req = api.find('PUT', path)[0];
    expect(req.headers['X-Platform-Session']).toBe('psess');
    expect(req.body).toEqual({ enabled: true, branchIds: [BRANCH_ID] });
  });

  it('anahtarı doğrular, sunucu hatasında bile temizler ve yansıtmaz', async () => {
    const actor = userEvent.setup();
    const { api } = show('ADMIN', { ['PUT ' + path]: reply(400, { message: 'Hata ' + demoKey }) });
    const field = await screen.findByLabelText('OpenAI API anahtarı');
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveValue('');
    fireEvent.change(field, { target: { value: 'abc' } });
    expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
    fireEvent.change(field, { target: { value: '  ' + demoKey + '  ' } });
    expect(screen.getByText('Model erişimini test et')).toBeDisabled();
    await actor.click(screen.getByText('Ayarları kaydet'));
    await actor.click(within(await screen.findByRole('dialog')).getByText('Onayla ve kaydet'));
    expect(await screen.findByText(/İşlem doğrulanamadı/)).toBeVisible();
    expect(api.find('PUT', path)[0].body).toEqual({ enabled: false, branchIds: [], apiKey: demoKey });
    expect(field).toHaveValue('');
    expect(document.body.textContent).not.toContain(demoKey);
    expect(JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain(demoKey);
  });

  it('test yalnız kayıtlı anahtarı kullanır, iptal için ayrı onay gerekir', async () => {
    const actor = userEvent.setup();
    const { api } = show('ADMIN');
    await actor.click(await screen.findByText('Model erişimini test et'));
    expect(await screen.findByText(/model erişimi doğrulandı/)).toBeVisible();
    expect(api.find('POST', path + '/test')[0].body).toEqual({});
    await actor.click(screen.getByText('Anahtarı kaldır'));
    expect(api.find('DELETE', path)).toHaveLength(0);
    await actor.click(within(await screen.findByRole('dialog')).getByText('Erişimi kapat ve kaldır'));
    expect(await screen.findByText(/Anahtar kaldırıldı/)).toBeVisible();
    await waitFor(() => expect(screen.getByText('Model erişimini test et')).toBeDisabled());
    expect(api.find('DELETE', path)[0].headers['X-Platform-Session']).toBe('psess');
  });
});
