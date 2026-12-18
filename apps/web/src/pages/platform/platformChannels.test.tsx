import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { accountSummary, ownerAccess, reply, Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const mail = {
  revision: 4, source: 'panel', driver: 'resend', configured: true, from: 'info@firma.com', replyTo: '', user: '',
  secretSet: true, notifications: false,
};
const sms = { ...mail, driver: 'netgsm', user: 'smsuser', from: 'FIRMA' };

function renderChannels(extra: Record<string, Route> = {}, role = 'ADMIN') {
  sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: new Date(Date.now() + 60_000).toISOString() }));
  return renderApp('/yonetim/iletisim', { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    'GET /platform/channels': { mail, sms },
    'GET /platform/support-mail-settings': { revision: 0, managed: false, teamEmail: '', replyAddress: '', driver: 'none', secretConfigured: false },
    ...extra,
  } }).api;
}
afterEach(() => sessionStorage.clear());

async function open(name: 'SMS' | 'E-posta', button = 'Düzenle') {
  const section = await screen.findByRole('region', { name });
  await userEvent.click(within(section).getByRole('button', { name: button }));
  return within(await screen.findByRole('dialog'));
}

describe('iletişim kanalları', () => {
  it.each(['SUPPORT', 'OPERATIONS'])('%s kanal yapılandırmasını okuyamaz', async (role) => {
    const api = renderChannels({}, role);
    expect(await screen.findByText('Bu sayfa için yetkiniz yok.')).toBeVisible();
    expect(api.find('GET', '/platform/channels')).toHaveLength(0);
  });

  it('kayıtlı anahtarı tekrar göndermeden bildirimleri açar ve yeni sürümü kullanır', async () => {
    const api = renderChannels({ 'PUT /platform/channels/mail': { ...mail, revision: 5, notifications: true } });
    const dialog = await open('E-posta');
    expect(dialog.getByLabelText('API anahtarı')).toHaveValue('');
    await userEvent.click(dialog.getByLabelText(/Bildirim ve özetleri/));
    expect(dialog.getByText('Gözden geçir')).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Değişiklik nedeni'), { target: { value: 'Bildirim açma' } });
    await userEvent.click(dialog.getByText('Gözden geçir'));
    expect(api.find('PUT', '/platform/channels/mail')).toHaveLength(0);
    await userEvent.click(dialog.getByText('Onayla ve kaydet'));
    await screen.findByText('E-posta ayarları kaydedildi.');
    expect(api.find('PUT', '/platform/channels/mail')[0].body).toEqual({
      revision: 4, driver: 'resend', from: mail.from, replyTo: '', user: '', notifications: true, reason: 'Bildirim açma',
    });
    expect(screen.getByText('Firma paneli · Sürüm 5')).toBeInTheDocument();
  });

  it('sağlayıcı değişirken anahtar ister, onayda ve hata iletisinde gizler', async () => {
    renderChannels({ 'PUT /platform/channels/mail': reply(409, { message: 'gizli-anahtar' }) });
    const dialog = await open('E-posta');
    await userEvent.selectOptions(dialog.getByLabelText('Sağlayıcı'), 'postmark');
    fireEvent.change(dialog.getByLabelText('Değişiklik nedeni'), { target: { value: 'Altyapı değişimi' } });
    expect(dialog.getByText('Gözden geçir')).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('API anahtarı'), { target: { value: 'gizli-anahtar' } });
    await userEvent.click(dialog.getByText('Gözden geçir'));
    expect(dialog.queryByText(/gizli-anahtar/)).toBeNull();
    await userEvent.click(dialog.getByText('Onayla ve kaydet'));
    await dialog.findByText(/Başka bir yönetici/);
    expect(dialog.queryByText(/gizli-anahtar/)).toBeNull();
    expect(dialog.getByLabelText('API anahtarı')).toHaveValue('');
  });

  it('telefon doğrulamasını kapatırken uyarı verir ve bağlantı bilgilerini taşımaz', async () => {
    const api = renderChannels({ 'PUT /platform/channels/sms': { ...sms, revision: 5, driver: 'none', configured: false } });
    const dialog = await open('SMS');
    fireEvent.change(dialog.getByLabelText('Netgsm kullanıcı kodu'), { target: { value: 'yeni' } });
    fireEvent.change(dialog.getByLabelText('Değişiklik nedeni'), { target: { value: 'Gönderimi durdur' } });
    expect(dialog.getByText('Gözden geçir')).toBeDisabled();
    await userEvent.selectOptions(dialog.getByLabelText('Sağlayıcı'), 'none');
    await userEvent.click(dialog.getByText('Gözden geçir'));
    expect(dialog.getByText('Telefon doğrulaması kapatılacak.')).toBeVisible();
    await userEvent.click(dialog.getByText('Onayla ve kaydet'));
    await screen.findByText('SMS ayarları kaydedildi.');
    expect(api.find('PUT', '/platform/channels/sms')[0].body).toEqual({
      revision: 4, driver: 'none', user: '', from: '', replyTo: '', notifications: false, reason: 'Gönderimi durdur',
    });
  });

  it('test SMS ücret uyarısından sonra açık onayla tek istek gönderir', async () => {
    const api = renderChannels({ 'POST /platform/channels/sms/test': { ok: true } });
    const dialog = await open('SMS', 'Test gönder');
    await userEvent.type(dialog.getByLabelText('Alıcı telefonu'), '0555 100 20 30');
    await userEvent.click(dialog.getByText('Gözden geçir'));
    expect(dialog.getByText(/ücret alabilir/)).toBeVisible();
    expect(api.find('POST', '/platform/channels/sms/test')).toHaveLength(0);
    await userEvent.click(dialog.getByText('Onayla ve gönder'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.find('POST', '/platform/channels/sms/test').map((r) => r.body)).toEqual([{ to: '905551002030' }]);
  });

  it('okunamayan SMS ayarını kapalı açar ve doğrulama sınırını yeni anahtarla birlikte kaydeder', async () => {
    const api = renderChannels({
      'GET /platform/channels': { mail, sms: { ...sms, unreadable: true } },
      'PUT /platform/channels/sms': { ...sms, dailyLimit: 123, revision: 5 },
    });
    expect(await screen.findByText(/Kayıtlı yapılandırma okunamadı/)).toBeInTheDocument();
    const dialog = await open('SMS');
    expect(dialog.getByLabelText('Sağlayıcı')).toHaveValue('none');
    await userEvent.selectOptions(dialog.getByLabelText('Sağlayıcı'), 'netgsm');
    fireEvent.change(dialog.getByLabelText('Değişiklik nedeni'), { target: { value: 'Erişim yenileme' } });
    expect(dialog.getByText('Gözden geçir')).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Netgsm API parolası'), { target: { value: 'yeni-parola' } });
    for (const value of ['0', '-1', '3.5', '100001']) {
      fireEvent.change(dialog.getByLabelText('Günlük doğrulama sınırı'), { target: { value } });
      expect(dialog.getByText('Gözden geçir')).toBeDisabled();
    }
    fireEvent.change(dialog.getByLabelText('Günlük doğrulama sınırı'), { target: { value: '123' } });
    await userEvent.click(dialog.getByText('Gözden geçir'));
    await userEvent.click(dialog.getByText('Onayla ve kaydet'));
    await screen.findByText('SMS ayarları kaydedildi.');
    expect(api.find('PUT', '/platform/channels/sms')[0].body).toMatchObject({ dailyLimit: 123, secret: 'yeni-parola' });
  });

  it('anahtarın işlem nedenine kaydedilmesini engeller ve kapatıldığında taslağı temizler', async () => {
    const api = renderChannels();
    const dialog = await open('E-posta');
    fireEvent.change(dialog.getByLabelText('API anahtarı'), { target: { value: 'kasa-gizli' } });
    fireEvent.change(dialog.getByLabelText('Değişiklik nedeni'), { target: { value: 'Yeni kasa-gizli' } });
    expect(dialog.getByText('Gözden geçir')).toBeDisabled();
    await userEvent.click(dialog.getByText('Vazgeç'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const reopened = await open('E-posta');
    expect(reopened.getByLabelText('API anahtarı')).toHaveValue('');
    expect(reopened.getByLabelText('Değişiklik nedeni')).toHaveValue('');
    expect(api.find('PUT', '/platform/channels/mail')).toHaveLength(0);
  });
});
