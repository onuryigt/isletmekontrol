import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accountSummary, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const path = '/platform/ai-settings';
const settings = {
  configured: true, hint: '••••abcd', enabled: false, revision: 4, source: 'environment',
  models: [
    { id: 'gpt-4.1-mini', label: 'Mini', feature: 'guide', credits: 1, enabled: false },
    { id: 'gpt-4.1-mini', label: 'Mini', feature: 'extract', credits: 3, enabled: false },
    { id: 'gpt-image-1', label: 'Image', feature: 'style', credits: 7, enabled: false },
  ],
};
const modelBody = settings.models.map(({ id, feature, enabled, credits }) => ({ id, feature, enabled, credits }));
const demoKey = 'sk-' + 'A'.repeat(24);
const show = (role: 'ADMIN' | 'SUPPORT' | 'OPERATIONS', routes: Record<string, Route> = {}) =>
  renderApp('/yonetim/yapay-zeka', { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    ['GET ' + path]: settings,
    ['PUT ' + path]: { ...settings, source: 'panel', enabled: true, revision: 5 },
    ['DELETE ' + path]: { ...settings, configured: false, hint: null, source: 'none' },
    ['POST ' + path + '/test']: { ok: true },
    ...routes,
  } });

beforeEach(() => sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({
  token: 'psess', expiresAt: new Date(Date.now() + 60000).toISOString(),
})));
afterEach(() => sessionStorage.clear());

describe('Platform yapay zekâ yönetimi', () => {
  it.each(['SUPPORT', 'OPERATIONS'] as const)('%s rolü sağlayıcı ayarlarını sorgulamaz', async role => {
    const { api } = show(role);
    expect(await screen.findByText(/Bu sayfa için yetkiniz yok/)).toBeVisible();
    expect(api.find('GET', path)).toHaveLength(0);
    expect(screen.queryByLabelText('OpenAI API anahtarı')).toBeNull();
  });

  it('anahtar değişmeden özellik bazında kredi ve model seçimini onayla kaydeder', async () => {
    const actor = userEvent.setup();
    const { api } = show('ADMIN');
    await actor.click(await screen.findByLabelText(/Kurulum asistanında yapay zekâyı/));
    expect(screen.queryByText(/şube/i)).toBeNull();
    expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
    await actor.click(screen.getByLabelText('Menü okuma · Mini'));
    const price = screen.getByLabelText('Menü okuma · Mini kredi tutarı');
    fireEvent.change(price, { target: { value: '10001' } });
    expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
    fireEvent.change(price, { target: { value: '9' } });
    await actor.click(screen.getByText('Ayarları kaydet'));
    const prompt = within(await screen.findByRole('dialog'));
    expect(api.find('PUT', path)).toHaveLength(0);
    await actor.click(prompt.getByText('Onayla ve kaydet'));
    expect(await screen.findByText('Yapay zekâ ayarları kaydedildi.')).toBeVisible();
    const req = api.find('PUT', path)[0];
    expect(req.headers['X-Platform-Session']).toBe('psess');
    expect(req.body).toEqual({ enabled: true, revision: 4,
      models: [modelBody[0], { ...modelBody[1], enabled: true, credits: 9 }, modelBody[2]] });
  });

  it('anahtar olmadan kapalı hizmetin kataloğunu düzenler, hizmeti açmak için anahtar ister', async () => {
    const actor = userEvent.setup();
    show('ADMIN', { ['GET ' + path]: { ...settings, source: 'none', configured: false, hint: null } });
    await actor.click(await screen.findByLabelText('Menü okuma · Mini'));
    expect(screen.getByText('Ayarları kaydet')).toBeEnabled();
    await actor.click(screen.getByLabelText(/Kurulum asistanında yapay zekâyı/));
    expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
    expect(screen.getByText(/Hizmeti açmak için API anahtarı/)).toBeVisible();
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
    expect(api.find('PUT', path)[0].body).toEqual({ enabled: false, revision: 4, models: modelBody, apiKey: demoKey });
    expect(field).toHaveValue('');
    expect(document.body.textContent).not.toContain(demoKey);
    expect(JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain(demoKey);
  });

  it('eski sürümle yapılan güncellemeyi tekrarlamaz', async () => {
    const actor = userEvent.setup();
    show('ADMIN', { ['PUT ' + path]: reply(409, { message: 'Hata ' + demoKey }) });
    await actor.click(await screen.findByLabelText('Kurulum rehberi · Mini'));
    await actor.click(screen.getByText('Ayarları kaydet'));
    await actor.click(within(await screen.findByRole('dialog')).getByText('Onayla ve kaydet'));
    expect(await screen.findByText(/başka bir oturumda değişti/)).toBeVisible();
    expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
    expect(document.body.textContent).not.toContain(demoKey);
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
