import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accountSummary, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const path = '/platform/ai-settings';
const settings = {
  configured: true, hint: '••••abcd', enabled: false, revision: 4, source: 'environment',
  providers: [
    { id: 'openai', configured: true, hint: '••••abcd', enabled: true, source: 'environment' },
    { id: 'claude', configured: false, hint: null, enabled: false, source: 'none' },
    { id: 'gemini', configured: false, hint: null, enabled: false, source: 'none' },
  ],
  models: [
    { provider: 'openai', id: 'gpt-4.1-mini', label: 'Mini', feature: 'guide', credits: 1, enabled: false },
    { provider: 'openai', id: 'gpt-4.1-mini', label: 'Mini', feature: 'extract', credits: 3, enabled: false },
    { provider: 'openai', id: 'gpt-image-1.5:medium', label: 'Image', feature: 'style', credits: 7, enabled: false },
  ],
};
const modelBody = settings.models;
const providers = settings.providers.map(({ id, enabled }) => ({ id, enabled }));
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
    await actor.click(await screen.findByLabelText(/Müşterilere yapay zekâyı aç/));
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
      providers, models: [modelBody[0], { ...modelBody[1], enabled: true, credits: 9 }, modelBody[2]] });
  });

  it('anahtar olmadan kapalı hizmetin kataloğunu düzenler, hizmeti açmak için anahtar ister', async () => {
    const actor = userEvent.setup();
    show('ADMIN', { ['GET ' + path]: { ...settings, providers: settings.providers.map(p => ({ ...p, enabled: false, configured: false, source: 'none', hint: null })) } });
    await actor.click(await screen.findByLabelText('Menü okuma · Mini'));
    expect(screen.getByText('Ayarları kaydet')).toBeEnabled();
    await actor.click(screen.getByLabelText(/Müşterilere yapay zekâyı aç/));
    expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
    expect(screen.getByText(/Hizmeti açmak için kayıtlı/)).toBeVisible();
    await actor.click(screen.getByLabelText('OpenAI bağlantısını etkinleştir'));
    expect(screen.getByText(/OpenAI bağlantısı için API anahtarı/)).toBeVisible();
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
    expect(api.find('PUT', path)[0].body).toEqual({ enabled: false, revision: 4, models: modelBody, providers: [{ ...providers[0], apiKey: demoKey }, ...providers.slice(1)] });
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
    expect(await screen.findByText(/model bilgilerine erişim doğrulandı/)).toBeVisible();
    expect(api.find('POST', path + '/test')[0].body).toEqual({ provider: 'openai', model: 'gpt-4.1-mini',revision:4 });
    await actor.click(screen.getByText('Anahtarı kaldır'));
    expect(api.find('PUT', path)).toHaveLength(0);
    await actor.click(screen.getByText('Ayarları kaydet'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/Anahtar kaldırılır/)).toBeVisible();
    await actor.click(dialog.getByText('Onayla ve kaydet'));
    await waitFor(() => expect(api.find('PUT', path)).toHaveLength(1));
    expect(api.find('PUT', path)[0].body).toMatchObject({
      providers: [{ id:'openai', enabled:false, remove:true }, ...providers.slice(1)],
    });
    expect(api.find('DELETE', path)).toHaveLength(0);
  });

  it('sağlayıcı anahtarını doğru alana bağlar ve diğer bağlantıların anahtarlarını göndermez', async () => {
    const actor = userEvent.setup();
    const { api } = show('ADMIN');
    const key = 'sk-ant-' + 'A'.repeat(34);
    const claude = await screen.findByLabelText('Claude API anahtarı');
    fireEvent.change(screen.getByLabelText('OpenAI API anahtarı'), { target: { value:key } });
    expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('OpenAI API anahtarı'), { target: { value:'' } });
    fireEvent.change(claude, { target: { value:key } });
    await actor.click(screen.getByLabelText('Claude bağlantısını etkinleştir'));
    await actor.click(screen.getByText('Ayarları kaydet'));
    expect(document.body.textContent).not.toContain(key);
    await actor.click(within(await screen.findByRole('dialog')).getByText('Onayla ve kaydet'));
    await waitFor(() => expect(api.find('PUT', path)).toHaveLength(1));
    expect(api.find('PUT', path)[0].body).toEqual({ enabled:false, revision:4, models:modelBody,
      providers:[providers[0], {id:'claude', enabled:true, apiKey:key}, providers[2]] });
    expect(claude).toHaveValue('');
    expect(JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain(key);
  });

  it('yeni Gemini modelini menü okuma kataloğuna kapalı ekler, seçilen krediyi kaydeder', async () => {
    const actor = userEvent.setup();
    const { api } = show('ADMIN');
    await actor.click(await screen.findByText('Model ekle'));
    const dialog = within(await screen.findByRole('dialog'));
    await actor.click(dialog.getByLabelText('Sağlayıcı'));
    await actor.click(await screen.findByRole('option', { name:'Gemini' }));
    await actor.click(dialog.getByLabelText('Kullanım alanı'));
    await actor.click(await screen.findByRole('option', { name:'Menü okuma' }));
    fireEvent.change(dialog.getByLabelText('Model kimliği'), { target: { value:'claude-test' } });
    fireEvent.change(dialog.getByLabelText('Müşteriye görünen ad'), { target: { value:'Hızlı' } });
    expect(dialog.getByText('Kataloğa ekle')).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Model kimliği'), { target: { value:'gemini-test' } });
    fireEvent.change(dialog.getByLabelText('Yeni model kredi tutarı'), { target: { value:'8' } });
    await actor.click(dialog.getByText('Kataloğa ekle'));
    expect(screen.getByLabelText('Menü okuma · Hızlı')).not.toBeChecked();
    await actor.click(screen.getByText('Ayarları kaydet'));
    await actor.click(await screen.findByText('Onayla ve kaydet'));
    await waitFor(() => expect(api.find('PUT', path)).toHaveLength(1));
    expect(api.find('PUT', path)[0].body).toMatchObject({ models:[...modelBody,
      {id:'gemini-test', feature:'extract', label:'Hızlı', credits:8, provider:'gemini', enabled:false}] });
  });
});

it('kayıtlı anahtarın modellerini listeler, seçilen pahalı modele fiyatına göre kredi önerir', async () => {
  const actor = userEvent.setup();
  const { api } = show('ADMIN', { ['POST ' + path + '/models']: { ok: true, code: 'OK', models: [
    { id: 'gpt-6-luna', suggested: { guide: 1, extract: 1, assistant: 0.5 } },
    { id: 'gpt-6.3-astra', suggested: { guide: 25, extract: 100, assistant: 4 } },
    { id: 'gpt-9-yeni', suggested: null },
  ] } });
  await actor.click(await screen.findByText('Model ekle'));
  const dialog = within(await screen.findByRole('dialog'));
  expect(await dialog.findByText(/3 model bulundu/)).toBeVisible();
  expect(api.find('POST', path + '/models')[0].body).toEqual({ provider: 'openai' });
  await actor.click(dialog.getByLabelText('Model kimliği'));
  await actor.click(await screen.findByRole('option', { name: 'gpt-6.3-astra' }));
  expect(dialog.getByLabelText('Yeni model kredi tutarı')).toHaveValue('25');
  await actor.click(dialog.getByLabelText('Kullanım alanı'));
  await actor.click(await screen.findByRole('option', { name: 'Asistan ve belge okuma' }));
  expect(dialog.getByLabelText('Yeni model kredi tutarı')).toHaveValue('4');
  await actor.click(dialog.getByText('Kataloğa ekle'));
  const cost = screen.getByLabelText('Asistan ve belge okuma · gpt-6.3-astra kredi tutarı');
  fireEvent.change(cost, { target: { value: '1' } });
  expect(screen.getByText(/önerilen: ×4/)).toBeVisible();
  fireEvent.change(cost, { target: { value: '4' } });
  await actor.click(screen.getByLabelText('Asistan ve belge okuma · gpt-6.3-astra'));
  await actor.click(screen.getByText('Ayarları kaydet'));
  await actor.click(await screen.findByText('Onayla ve kaydet'));
  await waitFor(() => expect(api.find('PUT', path)).toHaveLength(1));
  expect((api.find('PUT', path)[0].body as { models: unknown[] }).models.at(-1)).toEqual(
    { id: 'gpt-6.3-astra', feature: 'assistant', label: 'gpt-6.3-astra', credits: 4, provider: 'openai', enabled: true });
});

it('fiyatı bilinmeyen modelde kredi girilmeden eklenmez; liste alınamazsa kimlik yazılabilir', async () => {
  const actor = userEvent.setup();
  show('ADMIN', { ['POST ' + path + '/models']: { ok: false, code: 'CLOSED', models: [] } });
  await actor.click(await screen.findByText('Model ekle'));
  const dialog = within(await screen.findByRole('dialog'));
  expect(await dialog.findByText(/Model listesi alınamadı: Bu sunucunun/)).toBeVisible();
  fireEvent.change(dialog.getByLabelText('Model kimliği'), { target: { value: 'gpt-9-yeni' } });
  fireEvent.change(dialog.getByLabelText('Müşteriye görünen ad'), { target: { value: 'Yeni' } });
  expect(dialog.getByText(/krediyi siz girin/)).toBeVisible();
  expect(dialog.getByText('Kataloğa ekle')).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Yeni model kredi tutarı'), { target: { value: '12' } });
  expect(dialog.getByText('Kataloğa ekle')).toBeEnabled();
});

it('kapalı bağlantıyı anahtar hatası gibi göstermez',async()=>{
  const actor=userEvent.setup();
  show('ADMIN',{['POST '+path+'/test']:{ok:false,code:'CLOSED'}});
  const card=within(await screen.findByRole('region',{name:'OpenAI bağlantısı'}));
  await actor.click(card.getByText('Model erişimini test et'));
  expect(await card.findByText(/Anahtar denenmedi, sorun anahtarınızda değil/)).toBeVisible();
});

it('önceki ayarın doğrulamasını ayırır ve model kimliği uyuşmazlığını gösterir',async()=>{
  const actor=userEvent.setup();
  show('ADMIN',{
    ['GET '+path]:{...settings,recentChecks:[{provider:'openai',model:'gpt-4.1-mini',revision:3,createdAt:'2026-06-01T10:20:00Z',code:'OK'}]},
    ['POST '+path+'/test']:{ok:false,code:'INVALID_RESPONSE'},
  });
  await actor.click(await screen.findByText(/Son kontroller/));
  expect(screen.getByText(/Eski ayar · Model bilgisi/)).toBeVisible();
  await actor.click(screen.getByText('Model erişimini test et'));
  expect(await screen.findByText('Beklenen model kimliği doğrulanamadı')).toBeVisible();
});

const connection = { id:'custom2', name:'Özel Bulut', baseUrl:'https://ai.example.com/v1', enabled:true };
const model = { provider:connection.id, id:'firma/model:7', feature:'guide', label:'Özel Asistan', credits:4, enabled:true };
const linked = { ...settings, providers:[...settings.providers, { ...connection, configured:true, source:'panel', hint:'••••8888' }], models:[...modelBody, model] };
const customKey = 'test-token-' + '8'.repeat(20);
const change = (label:string, value:string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('özel bağlantı ve sağlayıcıya özgü model ekler, protokolü, anahtarı ve hedefi doğrular', async () => {
  const actor = userEvent.setup();
  const { api } = show('ADMIN');
  await actor.click(await screen.findByText('Özel sağlayıcı ekle'));
  change('Sağlayıcı adı', connection.name);
  change('API temel adresi','https://ai.example.com/v1?key=test');
  change('Özel Bulut API anahtarı',customKey);
  expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
  change('API temel adresi',connection.baseUrl);
  expect(screen.getByLabelText('Özel Bulut API anahtarı')).toHaveValue('');
  expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
  change('Özel Bulut API anahtarı',customKey);
  await actor.click(screen.getByText('Model ekle'));
  const dialog = within(await screen.findByRole('dialog'));
  await actor.click(dialog.getByLabelText('Sağlayıcı'));
  await actor.click(await screen.findByRole('option',{name:connection.name}));
  change('Müşteriye görünen ad',model.label);
  change('Model kimliği','firma/../model');
  expect(dialog.getByText('Kataloğa ekle')).toBeDisabled();
  change('Model kimliği',model.id);
  change('Yeni model kredi tutarı','4');
  await actor.click(dialog.getByText('Kataloğa ekle'));
  await actor.click(screen.getByText('Ayarları kaydet'));
  expect(await screen.findByText(/Özel Bulut \(https/)).toBeVisible();
  expect(document.body.textContent).not.toContain(customKey);
  await actor.click(await screen.findByText('Onayla ve kaydet'));
  await waitFor(() => expect(api.find('PUT',path)).toHaveLength(1));
  expect(api.find('PUT',path)[0].body).toEqual({enabled:false, revision:4, providers:[...providers,
    {...connection,id:'custom1',enabled:false,apiKey:customKey}], models:[...modelBody,{...model,provider:'custom1',enabled:false}]});
});

it('asistan alanı seçiliyken özel sağlayıcıya geçince desteklenen alana döner', async () => {
  const actor = userEvent.setup();
  const { api } = show('ADMIN', { ['GET ' + path]: linked });
  await actor.click(await screen.findByText('Model ekle'));
  const dialog = within(await screen.findByRole('dialog'));
  await actor.click(dialog.getByLabelText('Kullanım alanı'));
  await actor.click(await screen.findByRole('option', { name: 'Asistan ve belge okuma' }));
  await actor.click(dialog.getByLabelText('Sağlayıcı'));
  await actor.click(await screen.findByRole('option', { name: connection.name }));
  expect(dialog.getByLabelText('Kullanım alanı')).toHaveTextContent('Kurulum rehberi');
  await actor.click(dialog.getByLabelText('Kullanım alanı'));
  expect(screen.queryByRole('option', { name: 'Asistan ve belge okuma' })).toBeNull();
  await actor.click(await screen.findByRole('option', { name: 'Kurulum rehberi' }));
  change('Model kimliği', 'firma/yeni-model');
  change('Müşteriye görünen ad', 'Yeni');
  expect(dialog.getByText('Kataloğa ekle')).toBeDisabled();
  change('Yeni model kredi tutarı', '2');
  await actor.click(dialog.getByText('Kataloğa ekle'));
  await actor.click(screen.getByText('Ayarları kaydet'));
  await actor.click(await screen.findByText('Onayla ve kaydet'));
  await waitFor(() => expect(api.find('PUT', path)).toHaveLength(1));
  expect((api.find('PUT', path)[0].body as { models: object[] }).models.at(-1)).toEqual(
    { id: 'firma/yeni-model', label: 'Yeni', provider: connection.id, feature: 'guide', credits: 2, enabled: false });
});

it('özel bağlantıyı kayıtlı modelle sınar, adres değişikliğinde yeni anahtar gerektirir', async () => {
  const actor = userEvent.setup();
  const { api } = show('ADMIN', { ['GET ' + path]:linked });
  const card = within(await screen.findByRole('region', {name:'Özel Bulut bağlantısı'}));
  await actor.click(card.getByText('Model erişimini test et'));
  expect(await card.findByText(/model bilgilerine erişim doğrulandı/)).toBeVisible();
  expect(api.find('POST',path+'/test')[0].body).toEqual({provider:connection.id,model:model.id,revision:4});
  change('API temel adresi','https://new.example.com/v1');
  expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
  expect(card.getByText('Model erişimini test et')).toBeDisabled();
  change('Özel Bulut API anahtarı',customKey);
  expect(screen.getByText('Ayarları kaydet')).toBeEnabled();
  change('Sağlayıcı adı',customKey);
  expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
});

it('özel bağlantı kaldırmayı geri alır, onaylandığında modellerini de kaldırır', async () => {
  const actor = userEvent.setup();
  const { api } = show('ADMIN', { ['GET ' + path]:linked });
  await actor.click(await screen.findByText('Bağlantıyı kaldır'));
  expect(screen.queryByLabelText('Kurulum rehberi · Özel Asistan')).toBeNull();
  await actor.click(screen.getByText('Kaldırmayı geri al'));
  expect(screen.getByLabelText('Kurulum rehberi · Özel Asistan')).toBeChecked();
  expect(screen.getByText('Ayarları kaydet')).toBeDisabled();
  await actor.click(screen.getByText('Bağlantıyı kaldır'));
  await actor.click(screen.getByText('Ayarları kaydet'));
  expect(await screen.findByText(/Özel Asistan kaldırılır/)).toBeVisible();
  await actor.click(await screen.findByText('Onayla ve kaydet'));
  await waitFor(() => expect(api.find('PUT',path)).toHaveLength(1));
  expect(api.find('PUT',path)[0].body).toEqual({enabled:false,revision:4,providers:[...providers,
    {id:connection.id,enabled:false,remove:true}], models:modelBody});
});

it('beş özel bağlantı sınırını uygular, taslağı kaldırınca alanı yeniden açar', async () => {
  const { api } = show('ADMIN');
  const add = await screen.findByText('Özel sağlayıcı ekle');
  for (let i = 0; i < 5; i++) fireEvent.click(add);
  expect(add).toBeDisabled();
  expect(screen.getAllByLabelText('Sağlayıcı adı')).toHaveLength(5);
  fireEvent.click(screen.getAllByText('Taslağı kaldır')[2]);
  expect(add).toBeEnabled();
  fireEvent.click(screen.getByText('Değişiklikleri geri al'));
  expect(screen.queryByLabelText('Sağlayıcı adı')).toBeNull();
  expect(api.find('PUT', path)).toHaveLength(0);
});
