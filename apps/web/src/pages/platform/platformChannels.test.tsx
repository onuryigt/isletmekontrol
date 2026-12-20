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
    expect(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Değişiklik nedeni'), { target: { value: 'Bildirim açma' } });
    await userEvent.click(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ }));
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
    expect(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('API anahtarı'), { target: { value: 'gizli-anahtar' } });
    await userEvent.click(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ }));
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
    expect(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ })).toBeDisabled();
    await userEvent.selectOptions(dialog.getByLabelText('Sağlayıcı'), 'none');
    await userEvent.click(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ }));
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
    await userEvent.click(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ }));
    expect(dialog.getByText(/ücret alabilir/)).toBeVisible();
    expect(api.find('POST', '/platform/channels/sms/test')).toHaveLength(0);
    await userEvent.click(dialog.getByText('Onayla ve gönder'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.find('POST', '/platform/channels/sms/test').map((r) => r.body)).toEqual([{ to: '905551002030', revision: 4 }]);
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
    expect(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Netgsm API parolası'), { target: { value: 'yeni-parola' } });
    for (const value of ['0', '-1', '3.5', '100001']) {
      fireEvent.change(dialog.getByLabelText('Günlük doğrulama sınırı'), { target: { value } });
      expect(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ })).toBeDisabled();
    }
    fireEvent.change(dialog.getByLabelText('Günlük doğrulama sınırı'), { target: { value: '123' } });
    await userEvent.click(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ }));
    await userEvent.click(dialog.getByText('Onayla ve kaydet'));
    await screen.findByText('SMS ayarları kaydedildi.');
    expect(api.find('PUT', '/platform/channels/sms')[0].body).toMatchObject({ dailyLimit: 123, secret: 'yeni-parola' });
  });

  it('anahtarın işlem nedenine kaydedilmesini engeller ve kapatıldığında taslağı temizler', async () => {
    const api = renderChannels();
    const dialog = await open('E-posta');
    fireEvent.change(dialog.getByLabelText('API anahtarı'), { target: { value: 'kasa-gizli' } });
    fireEvent.change(dialog.getByLabelText('Değişiklik nedeni'), { target: { value: 'Yeni kasa-gizli' } });
    expect(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ })).toBeDisabled();
    await userEvent.click(dialog.getByText('Vazgeç'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const reopened = await open('E-posta');
    expect(reopened.getByLabelText('API anahtarı')).toHaveValue('');
    expect(reopened.getByLabelText('Değişiklik nedeni')).toHaveValue('');
    expect(api.find('PUT', '/platform/channels/mail')).toHaveLength(0);
  });

  it('SMTP taslağı onayla test edilir, gönderici değişmeden parola onayda görünmez', async () => {
    const api = renderChannels({ 'POST /platform/channels/mail/test': { ok: true },
      'PUT /platform/channels/mail': { ...mail, driver: 'smtp', smtpHost: 'smtp.firma.com', smtpPort: 465, revision: 5 } });
    const dialog = await open('E-posta');
    const set = (name: string, value: string) => fireEvent.change(dialog.getByLabelText(name), { target: { value } });
    set('Sağlayıcı', 'smtp');
    set('SMTP sunucusu', '127.0.0.1');
    set('Bağlantı noktası ve güvenlik', '465');
    set('SMTP kullanıcı adı', 'posta@firma.com');
    set('SMTP parolası', 'sifre1');
    expect(dialog.getByRole('button', { name: 'Deneme gönder' })).toBeDisabled();
    set('SMTP sunucusu', 'smtp.firma.com');
    expect(dialog.getByLabelText('SMTP parolası')).toHaveValue('');
    set('SMTP parolası', 'sifre2');
    await userEvent.click(dialog.getByRole('button', { name: 'Deneme gönder' }));
    set('Alıcı e-postası', 'test@firma.com');
    await userEvent.click(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ }));
    expect(dialog.getByText(/ücret alabilir/)).toBeVisible();
    expect(dialog.queryByText(/sifre2/)).toBeNull();
    expect(api.find('POST', '/platform/channels/mail/test')).toHaveLength(0);
    await userEvent.click(dialog.getByText('Onayla ve gönder'));
    expect(await dialog.findByText(/Ayarlar henüz kaydedilmedi/)).toBeVisible();
    const body = { revision: 4, driver: 'smtp', smtpHost: 'smtp.firma.com', smtpPort: 465, user: 'posta@firma.com',
      from: mail.from, replyTo: '', secret: 'sifre2', notifications: false };
    expect(api.find('POST', '/platform/channels/mail/test')[0].body).toEqual({
      to: 'test@firma.com', revision: 4, draft: { ...body, reason: 'Taslak testi' },
    });
    expect(api.find('PUT', '/platform/channels/mail')).toHaveLength(0);
    set('Değişiklik nedeni', 'Kurumsal e-posta');
    await userEvent.click(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ }));
    expect(dialog.queryByText(/sifre2/)).toBeNull();
    await userEvent.click(dialog.getByText('Onayla ve kaydet'));
    await screen.findByText('E-posta ayarları kaydedildi.');
    expect(api.find('PUT', '/platform/channels/mail')[0].body).toEqual({ ...body, reason: 'Kurumsal e-posta' });
  });

  it('HTTPS SMS yolunu, başlık ve yanıt eşleşmesini denetler, Basic dışında eski kullanıcı bilgisini temizler', async () => {
    const api = renderChannels({ 'PUT /platform/channels/sms': { ...sms, user: '', driver: 'http_sms', revision: 5 } });
    const dialog = await open('SMS');
    const set = (name: string, value: string) => fireEvent.change(dialog.getByLabelText(name), { target: { value } });
    set('Sağlayıcı', 'http_sms');
    set('Değişiklik nedeni', 'SMS altyapısı');
    set('Kimlik doğrulama', 'basic');
    set('API kullanıcı adı', 'testuser');
    set('API parolası', 'test-password');
    set('Kimlik doğrulama', 'api-key');
    expect(dialog.queryByLabelText('API kullanıcı adı')).toBeNull();
    expect(dialog.getByLabelText('API anahtarı')).toHaveValue('');
    for (const url of ['http://sms.firma.com', 'https://localhost', 'https://sms.firma.com?token=test', 'https://x:pwd@sms.firma.com']) {
      set('HTTPS adresi', url);
      set('API anahtarı', 'secret');
      expect(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ })).toBeDisabled();
    }
    set('HTTPS adresi', 'https://sms.firma.com/send');
    set('API anahtarı', 'secret');
    set('Numara biçimi', '+');
    set('Mesaj alanı', 'to');
    expect(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ })).toBeDisabled();
    set('Mesaj alanı', 'body');
    set('Yanıttaki durum alanı', 'status');
    set('Başarı değeri', 'accepted');
    await userEvent.click(dialog.getByRole('button', { name: /^(Kaydet|Gönder)$/ }));
    expect(dialog.queryByText(/secret/)).toBeNull();
    await userEvent.click(dialog.getByText('Onayla ve kaydet'));
    await screen.findByText('SMS ayarları kaydedildi.');
    expect(api.find('PUT', '/platform/channels/sms')[0].body).toEqual({
      revision: 4, driver: 'http_sms', endpoint: 'https://sms.firma.com/send', auth: 'api-key', user: '', secret: 'secret',
      from: 'FIRMA', toField: 'to', textField: 'body', fromField: 'from', successField: 'status', successValue: 'accepted',
      numberFormat: '+', dailyLimit: 500, notifications: false, replyTo: '', reason: 'SMS altyapısı',
    });
  });
});

it('kayıtlı sunucuya geçişte onay, gerekçe ve geçerli kanal sürümü gerekir', async ()=>{
  const path='/platform/channel-profiles/mail';
  const profile={id:'c89f2b76-79d8-4574-893f-ef8320bc9486',name:'Yedek posta',driver:'smtp',from:'a@example.org',createdAt:'2026-12-10T13:00:00Z'};
  const action=path+'/'+profile.id+'/activate';
  const api=renderChannels({['GET '+path]:{items:[profile]},['POST '+action]:{...mail,revision:5}});
  fireEvent.click(await screen.findByRole('button',{name:'E-posta bağlantı profilleri'}));
  fireEvent.click(await screen.findByRole('button',{name:'Etkinleştir'}));
  const confirm=screen.getByRole('button',{name:'Geçişi onayla'});
  expect(confirm).toBeDisabled();
  expect(api.find('POST',action)).toHaveLength(0);
  const reason='Yedek posta sunucusuna geçiş';
  fireEvent.change(screen.getByLabelText('İşlem gerekçesi'),{target:{value:reason}});
  fireEvent.click(confirm);
  await screen.findByText(/Profil etkinleştirildi/);
  expect(api.find('POST',action)[0].body).toEqual({revision:4,reason});
});

describe('kayıtta telefon doğrulaması anahtarı', () => {
  const card = async () => within(await screen.findByRole('region', { name: 'Kayıtta telefon doğrulaması' }));

  it('varsayılan kapalı görünür; nedenle açılır ve yeni durum gösterilir', async () => {
    const api = renderChannels({
      'GET /platform/channels': { mail, sms, phoneVerification: { enabled: false, available: true, active: false } },
      'PUT /platform/channels/sms/verification': { enabled: true, available: true, active: true },
    });
    const c = await card();
    expect(c.getByText('Kapalı')).toBeInTheDocument();
    await userEvent.click(c.getByLabelText('Kayıtta telefon numarasını SMS ile doğrula'));
    expect(c.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    fireEvent.change(c.getByLabelText('Değişiklik nedeni'), { target: { value: 'Kayıtta SMS açılıyor' } });
    await userEvent.click(c.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(c.getByText('Açık')).toBeInTheDocument());
    expect(api.find('PUT', '/platform/channels/sms/verification')[0].body).toEqual({ enabled: true, reason: 'Kayıtta SMS açılıyor' });
  });

  it('SMS sağlayıcısı kapalıyken anahtar açılamaz', async () => {
    renderChannels({ 'GET /platform/channels': { mail, sms: { ...sms, driver: 'none', configured: false }, phoneVerification: { enabled: false, available: false, active: false } } });
    const c = await card();
    expect(c.getByLabelText('Kayıtta telefon numarasını SMS ile doğrula')).toBeDisabled();
    expect(c.getByText(/SMS sağlayıcısı kapalıyken bu ayar açılamaz/)).toBeInTheDocument();
  });

  it('deneme gönderiminde sunucunun anlaşılır nedenini gösterir', async () => {
    renderChannels({ 'POST /platform/channels/mail/test': reply(502, { code: 'CHANNEL_TEST_AUTH', message: 'Kimlik reddedildi. Kullanıcı adını ve parolayı kontrol edin.' }) });
    const dialog = await open('E-posta', 'Test gönder');
    await userEvent.type(dialog.getByLabelText('Alıcı e-postası'), 'deneme@firma.com');
    await userEvent.click(dialog.getByRole('button', { name: 'Gönder' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Onayla ve gönder' }));
    expect(await dialog.findByText(/Kimlik reddedildi/)).toBeInTheDocument();
  });
});

describe('gönderici ayarları penceresi düğmeleri', () => {
  it.each(['E-posta', 'SMS'] as const)('%s: birincil düğme kaydetmeyi anlatır, pasifken nedenini söyler', async (name) => {
    renderChannels();
    const dialog = await open(name);
    const save = dialog.getByRole('button', { name: 'Kaydet' });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(/değişiklik nedenini yazın/);
    expect(dialog.getByRole('button', { name: 'Deneme gönder' })).toBeEnabled();
    expect(dialog.queryByRole('button', { name: 'Gözden geçir' })).not.toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Değişiklik nedeni'), { target: { value: 'Gönderici güncellemesi' } });
    expect(save).toBeEnabled();
    expect(dialog.queryByRole('status')).not.toBeInTheDocument();
    await userEvent.click(save);
    expect(dialog.getByRole('button', { name: 'Onayla ve kaydet' })).toBeEnabled();
  });

  it('deneme gönderiminde alıcı yazılmadıkça nedeni gösterilir', async () => {
    renderChannels();
    const dialog = await open('E-posta');
    await userEvent.click(dialog.getByRole('button', { name: 'Deneme gönder' }));
    expect(dialog.getByRole('button', { name: 'Gönder' })).toHaveAccessibleDescription('Geçerli bir alıcı e-postası yazın.');
    expect(dialog.getByRole('button', { name: 'Ayarlara dön' })).toBeEnabled();
  });
});
