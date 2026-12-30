import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { MyAccess } from '../../../api/types';
import { VIEW_KEY } from '../../../lib/session';
import { POS_TERMINAL_KEY } from '../../../lib/posTerminal';
import { POS_PATHS } from '../../../lib/posPanel';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const other='66666666-6666-4666-8666-666666666666';
const path=(branch:string)=>'/pos/onboarding/'+branch+'/readiness';
function app(step:string, hub:boolean, wrong=false, branchQuery='&sube='+BRANCH_ID, single=false, paused=false, market=true, extra: Record<string, unknown> = {}) {
  const owner=ownerAccess();
  const access:MyAccess={...owner,permissions:{...owner.permissions,ACCOUNT_MANAGE:market?'ACCOUNT':undefined,POS_MANAGE:'ACCOUNT',POS_HUB_MANAGE:hub?'ACCOUNT':undefined},modules:{POS:true,POS_HUB:hub}};
  const branch={id:BRANCH_ID,name:'Merkez',businessId:BUSINESS_ID,businessName:'Deneme'};
  const report={
    branchId:BRANCH_ID,businessId:BUSINESS_ID,checkedAt:'2025-05-04T12:15:24Z',readyForTrial:false,readyForLive:false,
    checks:[
      ...(paused?[{key:'customers',title:'GoPOS müşteri ve adres aktarımı',detail:'Bağlantı durdu.',status:'blocked',marketPaused:true,required:false}]:[]),
      {key:'business',title:'Şube ayarları',status:'configured',detail:'Şube açık',required:true},
      {key:'catalog',title:'Katalog',status:'missing',detail:'Ürün ekleyin',required:true},
      {key:'fiscal',title:'ÖKC',status:'blocked',detail:'Fiziksel test gerekli',required:false},
    ],
  };
  const trial={key:'login',title:'Kasa erişimi',required:true,revision:0,status:'pending',checkedAt:null};
  return renderApp(POS_PATHS.setup+'?adim='+step+branchQuery,{token:'tok',accountId:ACCOUNT_ID,routes:{
    ...signedInRoutes(access), ...extra,
    ['GET /pos/onboarding/'+BRANCH_ID+'/field']:{branchId:BRANCH_ID,items:[trial]},
    ['GET /pos/onboarding/'+other+'/field']:{branchId:other,items:[trial]},
    ['PUT /pos/onboarding/'+BRANCH_ID+'/field']:{branchId:BRANCH_ID,items:[{...trial,status:'passed',revision:1,checkedAt:'2026-01-01T12:01:00Z'}]},
    'GET /me/branches':single?[branch]:[branch,{...branch,id:other,name:'Bahçe'}],
    ['GET '+path(BRANCH_ID)]:{...report,branchId:wrong?other:BRANCH_ID},
    ['GET '+path(other)]:{...report,branchId:other,readyForTrial:true,checks:report.checks.map(c=>c.key==='catalog'?{...c,status:'configured'}:c).concat(['staff','terminals','payments'].map(key=>({key,title:key,status:'configured',required:true,detail:'Tamam'})))},
  }});
}
describe('Kasa kurulum merkezi',()=>{
  it.each([true,false])('Market duraklatmasında müşteri yüklemesini kapatır, satış aktarımı ayrı kalır, Market yetkisi %s', async market=>{
    app('aktarim',true,false,'&sube='+BRANCH_ID,true,true,market);
    expect(await screen.findByText(/Market’te duraklatıldı/)).toBeVisible();
    expect(screen.queryByRole('button',{name:'Müşterileri içe aktar'})).toBeNull();
    expect(screen.getByRole('link',{name:'Kasa bağla'})).toBeVisible();
    const link=screen.queryByRole('link',{name:'Şube Market’ini aç'});
    if (market) expect(link).toHaveAttribute('href','/panel/market?sube='+BRANCH_ID);
    else expect(link).toBeNull();
  });
  it.each(['&sube='+other, '&sube=gecersiz', '&sube=', '&sube='+BRANCH_ID+'&sube='+other])(
    'yanlış veya belirsiz şube adresinde tek yetkili şubeye kendiliğinden geçmez (%s)',async query=>{
      const user=userEvent.setup();
      const {api}=app('prova',true,false,query,true);
      const choose=await screen.findByRole('button',{name:'Deneme · Merkez'});
      expect(api.find('GET',path(BRANCH_ID))).toHaveLength(0);
      expect(api.find('GET',path(other))).toHaveLength(0);
      await user.click(choose);
      expect(await screen.findByText('Şube açık')).toBeVisible();
      expect(screen.getByTestId('location')).toHaveAttribute('data-search','?sube='+BRANCH_ID);
    }
  );
  it('şube belirtilmezse tek yetkili şubeyi adımı kaybetmeden adrese sabitler',async()=>{
    const {api}=app('prova',true,false,'',true);
    expect(await screen.findByRole('combobox',{name:'Kasa erişimi'})).toBeVisible();
    expect(screen.getByTestId('location')).toHaveAttribute('data-search','?adim=prova&sube='+BRANCH_ID);
    expect(api.find('GET',path(BRANCH_ID))).toHaveLength(1);
  });
  it('şube belirtilmeden aktarım istenirse önce şube seçtirir ve aktarımı açar',async()=>{
    const user=userEvent.setup();
    const {api}=app('aktarim',true,false,'');
    await user.click(await screen.findByRole('combobox',{name:'Şube'}));
    expect(api.find('GET',path(BRANCH_ID))).toHaveLength(0);
    await user.click(screen.getByRole('option',{name:'Bahçe'}));
    expect(await screen.findByRole('link',{name:'Kasa bağla'})).toHaveAttribute('href','/panel/kasa-merkezi?sube='+other+'&aktar=gopos');
    expect(screen.getByTestId('location')).toHaveAttribute('data-search','?sube='+other+'&adim=aktarim');
  });
  it('geçerli adres listede ikinci sıradaki şubeyi doğrudan açar',async()=>{
    const {api}=app('prova',true,false,'&sube='+other);
    expect(await screen.findByRole('button',{name:'Provaya geç'})).toBeVisible();
    expect(api.find('GET',path(BRANCH_ID))).toHaveLength(0);
    expect(api.find('GET',path(other))).toHaveLength(1);
    expect(screen.getByRole('link',{name:'Satış ekranını önizle'})).toHaveAttribute('href',POS_PATHS.catalog+'?isletme='+BUSINESS_ID+'&gorunum=onizleme&sube='+other);
  });
  it('yetki yenilenince açık şube kaybolursa diğer şubede provaya devam etmez',async()=>{
    const user=userEvent.setup();
    const mount=vi.spyOn(QueryClient.prototype,'mount');
    const {api}=app('prova',true,false,'');
    const cache=mount.mock.instances[0] as unknown as QueryClient;
    mount.mockRestore();
    await user.click(await screen.findByRole('combobox',{name:'Şube'}));
    await user.click(screen.getByRole('option',{name:'Bahçe'}));
    expect(await screen.findByRole('button',{name:'Provaya geç'})).toBeVisible();
    const before=api.find('GET',path(BRANCH_ID)).length;
    act(()=>{cache.setQueryData(['pos-units',ACCOUNT_ID,'/me/branches?permission=POS_MANAGE'],[
      {id:BRANCH_ID,name:'Merkez',businessId:BUSINESS_ID,businessName:'Deneme'},
    ]);});
    expect(await screen.findByRole('button',{name:'Deneme · Merkez'})).toBeVisible();
    expect(api.find('GET',path(BRANCH_ID))).toHaveLength(before);
    expect(screen.queryByRole('button',{name:'Provaya geç'})).toBeNull();
  });
  it('şube hazırlığını okur, ilk eksik ayara gider, sorguyu tekrarlar',async()=>{
    const user=userEvent.setup();
    const {api}=app('isletme',true);
    expect(await screen.findByText('Şube açık')).toBeVisible();
    await user.click(screen.getByRole('button',{name:'İlk eksiğe git'}));
    expect(await screen.findByText('Ürün ekleyin')).toBeVisible();
    expect(screen.getByRole('link',{name:'Menü asistanı'})).toHaveAttribute('href',POS_PATHS.catalog+'?isletme='+BUSINESS_ID+'&kurulum=1&sube='+BRANCH_ID);
    await user.click(screen.getByRole('button',{name:'Yeniden kontrol et'}));
    await waitFor(()=>expect(api.find('GET',path(BRANCH_ID))).toHaveLength(2));
    expect(screen.getByText(/Canlı satış onayı yok/)).toBeVisible();
  });
  it.each([true,false])('GoPOS yetkisine göre aktarım kısayolları, yetki %s',async hub=>{
    app('aktarim',hub);
    expect(await screen.findByRole('button',{name:'Müşterileri içe aktar'})).toBeVisible();
    const link=screen.queryByRole('link',{name:'Kasa bağla'});
    if(hub) expect(link).toHaveAttribute('href','/panel/kasa-merkezi?sube='+BRANCH_ID+'&aktar=gopos');
    else expect(link).toBeNull();
  });
  it('şube değişince manuel işaretler taşınmaz, canlıya geçiş sunulmaz',async()=>{
    const user=userEvent.setup();
    app('prova',true);
    const check=await screen.findByRole('checkbox',{name:/Ürün fiyatı/});
    await user.click(check);
    expect(check).toBeChecked();
    await user.click(screen.getByRole('combobox',{name:'Şube'}));
    await user.click(screen.getByRole('option',{name:'Bahçe'}));
    await user.click(await screen.findByRole('button',{name:'Provaya geç'}));
    expect(await screen.findByRole('checkbox',{name:/Ürün fiyatı/})).not.toBeChecked();
    expect(screen.getByText(/Canlı satış onayı yok/)).toBeVisible();
  });
  it('şube sonucunu sunucu onayından sonra gösterir, temel testi atlatmaz',async()=>{
    const user=userEvent.setup();
    const {api}=app('prova',true);
    await user.click(await screen.findByRole('combobox',{name:'Kasa erişimi'}));
    expect(screen.queryByRole('option',{name:'Kullanılmıyor'})).toBeNull();
    await user.click(screen.getByRole('option',{name:'Başarılı'}));
    expect(await screen.findByText('1 başarılı')).toBeVisible();
    expect(api.find('PUT','/pos/onboarding/'+BRANCH_ID+'/field')).toHaveLength(1);
  });
  it('farklı şubeye ait cevapları göstermez',async()=>{
    app('isletme',true,true);
    expect(await screen.findByText(/Şube bilgileri doğrulanamadı/)).toBeVisible();
    expect(screen.queryByText('Şube açık')).toBeNull();
  });
});

describe('Kurulumdan kasa açma', () => {
  const checks = ['business','catalog','staff','terminals','payments'].map(key => ({
    key,title:key,status:'configured',required:true,detail:'Tamam',
  }));
  const ready = {branchId:BRANCH_ID,businessId:BUSINESS_ID,readyForTrial:true,readyForLive:false,checkedAt:'2026-01-01T12:00:00Z',checks};
  const paired = {id:'terminal',businessId:BUSINESS_ID,branchId:BRANCH_ID,status:'PAIRED'};
  const home = {terminal:{...paired,accountId:ACCOUNT_ID,name:'Deneme terminali',businessName:'Deneme',branchName:'Merkez',timezone:'Europe/Istanbul',currency:'TRY'},staff:[{membershipId:'test',name:'Deneme çalışanı',locked:false,initials:'DÇ'}],settings:{role:'CASHIER',settings:{quickSales:true}}};
  function launch(overrides: Record<string,unknown> = {}) {
    const owner = ownerAccess();
    const access:MyAccess = {...owner, permissions:{...owner.permissions,POS_SELL:'ACCOUNT',POS_MANAGE:'ACCOUNT'},modules:{POS:true}};
    return renderApp(POS_PATHS.setup+'?adim=prova&sube='+BRANCH_ID, {token:'panel',accountId:ACCOUNT_ID,routes:{
      ...signedInRoutes(access),
      'GET /me/branches':[{id:BRANCH_ID,name:'Merkez',businessId:BUSINESS_ID,businessName:'Deneme'}],
      ['GET '+path(BRANCH_ID)]:ready,
      'GET /pos/terminals':[paired],
      'GET /pos/terminal':home,
      ...overrides,
    }});
  }
  it.each([
    {checks:checks.slice(0,-1)}, {readyForTrial:false}, {checks:[]},
  ])('eksik ayarlarla provayı onaylamaz, kasayı açmaz ($checks)', async patch => {
    launch({['GET '+path(BRANCH_ID)]:{...ready,...patch}});
    expect(await screen.findByText(/Temel ayarların tümü doğrulanamadı/)).toBeVisible();
    expect(screen.queryByText('Provaya geç')).toBeNull();
    expect(screen.queryByText('Kasayı aç')).toBeNull();
    expect(screen.queryByText(/Temel kasa ayarları tamam/)).toBeNull();
  });
  it('aynı kontrolü iki kez saymaz', async () => {
    launch({['GET '+path(BRANCH_ID)]:{...ready,checks:[...checks,checks[0]]}});
    expect(await screen.findByText(/Şube bilgileri doğrulanamadı/)).toBeVisible();
    expect(screen.queryByText('Kasayı aç')).toBeNull();
  });
  it('eşlenmemiş tarayıcıda şubeye özel eşleme sayfasına yönlendirir', async () => {
    const {api}=launch();
    await userEvent.click(await screen.findByRole('button',{name:'Kasayı aç'}));
    expect(await screen.findByRole('link',{name:'Terminal ve PIN'})).toHaveAttribute('href',POS_PATHS.terminals+'?sube='+BRANCH_ID);
    expect(api.find('GET','/pos/terminal')).toHaveLength(0);
  });
  it('başka şubeye ait terminalde provayı açmaz, cihaz ve panel kimliklerini ayrı tutar', async () => {
    localStorage.setItem(POS_TERMINAL_KEY,'ipt_test');
    const {api}=launch({'GET /pos/terminals':[{...paired,branchId:other}]});
    await userEvent.click(await screen.findByRole('button',{name:'Kasayı aç'}));
    expect(await screen.findByText(/Bu cihaz seçili şubeyle eşleşmiyor/)).toBeVisible();
    const device=api.find('GET','/pos/terminal')[0];
    const panel=api.find('GET','/pos/terminals')[0];
    expect(device.headers.Authorization).toBe('Bearer ipt_test');
    expect(device.headers['X-Account-Id']).toBeUndefined();
    expect(device.headers['X-Pos-Account-Id']).toBe(ACCOUNT_ID);
    expect(panel.headers.Authorization).toBe('Bearer panel');
    expect(panel.query.get('branchId')).toEqual(BRANCH_ID);
    expect(localStorage.getItem(POS_TERMINAL_KEY)).toBe('ipt_test');
  });
  it('açmadan hemen önce güncel ayarları kontrol eder', async () => {
    localStorage.setItem(POS_TERMINAL_KEY,'ipt_test');
    let reads=0;
    launch({['GET '+path(BRANCH_ID)]:()=>reads++ ? {...ready,readyForTrial:false} : ready});
    await userEvent.click(await screen.findByRole('button',{name:'Kasayı aç'}));
    expect(await screen.findByText(/Temel ayarların tümü doğrulanamadı/)).toBeVisible();
    expect(screen.getByTestId('location')).toHaveTextContent(POS_PATHS.setup);
  });
  it('şube ve cihaz bilgileri aynı görünse bile farklı hesaptaki personeli açmaz', async()=>{
    localStorage.setItem(POS_TERMINAL_KEY,'ipt_test');
    launch({'GET /pos/terminal':{...home,terminal:{...home.terminal,accountId:'different'}}});
    await userEvent.click(await screen.findByRole('button',{name:'Kasayı aç'}));
    expect(await screen.findByText(/Bu cihaz seçili şubeyle eşleşmiyor/)).toBeVisible();
    expect(screen.getByTestId('location')).toHaveTextContent(POS_PATHS.setup);
  });
  it('PIN olmadan kasaya geçmez',async()=>{
    localStorage.setItem(POS_TERMINAL_KEY,'ipt_test');
    launch({'GET /pos/terminal':{...home,staff:[]}});
    await userEvent.click(await screen.findByRole('button',{name:'Kasayı aç'}));
    expect(await screen.findByText(/giriş yapabilen personel yok/)).toBeVisible();
  });
  it('eşleme ve satış rolü doğruysa kasaya geçer',async()=>{
    localStorage.setItem(POS_TERMINAL_KEY,'ipt_test');
    launch();
    await userEvent.click(await screen.findByRole('button',{name:'Kasayı aç'}));
    expect(await screen.findByText(/Merkez · Deneme terminali/,{}, {timeout:12000})).toBeVisible();
    expect(screen.getByTestId('location').textContent).toBe(POS_PATHS.screen);
  });
  it('salt okunur görünümden cihaz açma veya prova raporunu indirme sunmaz',async()=>{
    sessionStorage.setItem(VIEW_KEY,JSON.stringify({token:'view',accountId:ACCOUNT_ID,accountName:'Örnek',expiresAt:new Date(Date.now()+60000).toISOString(),sessionId:'v'}));
    try{
      launch();
      expect(await screen.findByRole('heading',{name:'Kasa provası'})).toBeVisible();
      expect(screen.queryByText('Kasayı aç')).toBeNull();
      expect(screen.queryByText('Kontrol raporunu indir')).toBeNull();
    }finally{sessionStorage.removeItem(VIEW_KEY);}
  });
});

describe('şubede kayıtlı kurulum', () => {
  const path = '/pos/setup/' + BRANCH_ID;
  const snapshot = (currentStep = 'BUSINESS', version = 1) => ({
    branchId: BRANCH_ID, businessId: BUSINESS_ID, version, currentStep, finishedAt: null,
    steps: ['BUSINESS','HOURS','MENU','TABLES','PAYMENT','TEAM','DEVICES','TRIAL'].map(key => ({
      key, relevant: key !== 'TABLES', required: ['BUSINESS','MENU','PAYMENT'].includes(key),
      ready: key !== 'HOURS', status: key === 'HOURS' ? 'DONE' : 'OPEN', help: 'Bilgi ' + key,
      answer: {}, summary: key === 'BUSINESS' ? { suggestedServices: ['counter'] } : {},
    })),
  });
  async function open(routes: Record<string, unknown>) {
    const { api } = app('isletme', true, false, '&sube='+BRANCH_ID, true, false, true, routes);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Kurulum sihirbazı' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Kurulum sihirbazı/ }));
    return { api, user, dialog };
  }
  it('bozulan adımdan ayarlara gidip aynı adıma döner, başka bir sıra numarası göstermez', async () => {
    const { user, dialog, api } = await open({ ['GET '+path]: snapshot('TRIAL') });
    await user.click(await dialog.findByRole('button', { name: 'Çalışma saatleri' }));
    expect(dialog.getByText('Bilgi HOURS')).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Ayarları düzenle' }));
    const nav = within(await screen.findByRole('navigation', { name: 'Kurulum adımları' }));
    expect(nav.queryByRole('button', { name: /^\d+\./ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Kuruluma devam et' }));
    const resumed = within(await screen.findByRole('dialog', { name: /Kurulum sihirbazı/ }));
    expect(await resumed.findByText('Bilgi HOURS')).toBeVisible();
    expect(api.find('GET', path)).toHaveLength(2);
    expect(api.find('PUT', path+'/steps/HOURS')).toHaveLength(0);
    await user.click(resumed.getByRole('button', { name: 'Kapat' }));
    expect(await screen.findByRole('button', { name: 'Kurulum sihirbazı' })).toBeVisible();
  });
  it('kaldığı adımı açar, hazır olmayan eski kaydı uyarır ve yalnız isteğe bağlı adımı atlar', async () => {
    const { api, user, dialog } = await open({
      ['GET '+path]: snapshot('HOURS'), ['POST '+path+'/steps/HOURS/skip']: snapshot('MENU', 2),
    });
    expect(await dialog.findByText('Bilgi HOURS')).toBeVisible();
    expect(dialog.getByText(/artık hazır değil/)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Atla' }));
    expect(await dialog.findByText('Bilgi MENU')).toBeVisible();
    expect(dialog.queryByRole('button', { name: 'Atla' })).toBeNull();
    expect(api.find('POST', path+'/steps/HOURS/skip')[0].body).toEqual({ version: 1 });
  });
  const week = (open: number, close: number) => Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: false, openMinute: open * 60, closeMinute: close * 60 }));
  const hoursPath = '/branches/' + BRANCH_ID + '/working-hours';
  const hours = (extra: object = {}) => ({
    branchId: BRANCH_ID, branchName: 'Merkez', businessName: 'Deneme', configured: false, days: week(9, 23), updatedAt: null,
    salesTarget: null, dayCutoffHour: null, suggestedCutoffHour: null, canEdit: true, ...extra,
  });
  function hoursStep(summary: object = {}, version = 1) {
    const data = snapshot('HOURS', version);
    return { ...data, steps: data.steps.map(s => s.key === 'HOURS' ? { ...s, status: 'OPEN', summary } : s) };
  }
  it('çalışma saatini adımın içinde öneriyle açar, bir günü hepsine uygular ve kaydedip sonraki adıma geçer', async () => {
    const { api, user, dialog } = await open({
      ['GET '+path]: hoursStep({ suggested: { openHour: 8, closeHour: 17 } }), ['GET '+hoursPath]: hours(),
      ['PUT '+hoursPath]: hours({ configured: true }), ['PUT '+path+'/steps/HOURS']: snapshot('MENU', 2),
    });
    const start = await dialog.findByLabelText('Pazartesi açılış');
    expect(start).toHaveValue('08:00');
    expect(dialog.getByLabelText('Pazar kapanış')).toHaveValue('17:00');
    await user.clear(start);
    await user.type(start, '10:30');
    await user.click(dialog.getByRole('button', { name: 'Pazartesi saatini her güne uygula' }));
    await user.click(dialog.getByRole('checkbox', { name: 'Pazar kapalı' }));
    expect(dialog.getByRole('button', { name: 'Kurulumu tamamla' })).toBeDisabled();
    await user.click(dialog.getByRole('button', { name: 'Kaydet ve devam et' }));
    expect(await dialog.findByText('Bilgi MENU')).toBeVisible();
    expect(api.find('PUT', hoursPath)[0].body).toEqual({ days: week(0, 17).map(d => ({ ...d, openMinute: 630, closed: d.weekday === 6 })) });
    expect(api.find('PUT', path+'/steps/HOURS')[0].body).toEqual({ version: 1 });
  });
  it('kayıtlı saat değişmediyse yeniden yazmaz, hatalı saati göndermez', async () => {
    const { api, user, dialog } = await open({
      ['GET '+path]: { ...hoursStep(), steps: hoursStep().steps.map(s => ({ ...s, ready: true })) },
      ['GET '+hoursPath]: hours({ configured: true }), ['PUT '+path+'/steps/HOURS']: snapshot('MENU', 2),
    });
    const close = await dialog.findByLabelText('Salı kapanış');
    await user.clear(close);
    await user.type(close, '09:00');
    await user.click(dialog.getByRole('button', { name: 'Kaydet ve devam et' }));
    expect(await dialog.findByText('Salı için açılış ve kapanış aynı olamaz.')).toBeVisible();
    expect(api.find('PUT', path+'/steps/HOURS')).toHaveLength(0);
    await user.clear(close);
    await user.type(close, '23:00');
    await user.click(dialog.getByRole('button', { name: 'Kaydet ve devam et' }));
    expect(await dialog.findByText('Bilgi MENU')).toBeVisible();
    expect(api.find('PUT', hoursPath)).toHaveLength(0);
  });
  it('şubeyi düzenleme yetkisi yoksa saatler değişmez, kayıtlı değilse adım atlanabilir', async () => {
    const { dialog } = await open({ ['GET '+path]: { ...hoursStep(), steps: hoursStep().steps }, ['GET '+hoursPath]: hours({ canEdit: false }) });
    expect(await dialog.findByLabelText('Pazartesi açılış')).toBeDisabled();
    expect(dialog.getByText('Bu şubenin saatlerini değiştirme yetkiniz yok.')).toBeVisible();
    expect(dialog.getByRole('button', { name: 'Kaydet ve devam et' })).toBeDisabled();
    expect(dialog.getByRole('button', { name: 'Atla' })).toBeEnabled();
  });
  it('çakışmada hizmet seçimini korur, yeni sürüme kendiliğinden yazmaz', async () => {
    let version = 1;
    const { api, user, dialog } = await open({
      ['GET '+path]: () => snapshot('BUSINESS', version),
      ['PUT '+path+'/steps/BUSINESS']: () => {
        if (version === 1) { version++; return reply(409, { code: 'SETUP_CHANGED', message: 'Değişti' }); }
        return snapshot('MENU', 3);
      },
    });
    await user.click(await dialog.findByRole('checkbox', { name: 'Paket servis' }));
    const save = () => dialog.getByRole('button', { name: 'Kaydet ve devam et' });
    await user.click(save());
    expect(await dialog.findByText(/başka bir ekranda değişti/)).toBeVisible();
    expect(dialog.getByRole('checkbox', { name: 'Paket servis' })).toBeChecked();
    expect(api.find('PUT', path+'/steps/BUSINESS')).toHaveLength(1);
    await user.click(save());
    expect(await dialog.findByText('Bilgi MENU')).toBeVisible();
    expect(api.find('PUT', path+'/steps/BUSINESS')[1].body).toEqual({ version: 2, services: ['counter','delivery'] });
  });
  it('zorunlu ödeme hazır değilse bitirmez ve masa adımını hizmete göre gizler', async () => {
    const data = snapshot('PAYMENT');
    data.steps.find(s => s.key === 'PAYMENT')!.ready = false;
    const { user, dialog } = await open({ ['GET '+path]: data });
    expect(await dialog.findByRole('button', { name: 'Kurulumu tamamla' })).toBeDisabled();
    expect(dialog.getByRole('button', { name: 'Kaydet ve devam et' })).toBeDisabled();
    await user.click(dialog.getByRole('combobox', { name: 'Adım' }));
    expect(await screen.findAllByRole('option')).toHaveLength(7);
    expect(screen.queryByRole('option', { name: /Salon ve masalar/ })).toBeNull();
  });
  it('bitirme ve tekrar açma sunucunun son sürümüyle yapılır', async () => {
    const { user, dialog, api } = await open({
      ['GET '+path]: snapshot('TRIAL'),
      ['POST '+path+'/finish']: { ...snapshot('TRIAL', 2), finishedAt: '2026-12-28T09:00:00Z' },
      ['POST '+path+'/reopen']: snapshot('PAYMENT', 3),
    });
    await user.click(await dialog.findByRole('button', { name: 'Kurulumu tamamla' }));
    await user.click(await dialog.findByRole('button', { name: 'Yeniden aç' }));
    expect(await dialog.findByText('Bilgi PAYMENT')).toBeVisible();
    expect(api.find('POST', path+'/finish')[0].body).toEqual({version: 1});
    expect(api.find('POST', path+'/reopen')[0].body).toEqual({version: 2});
  });
  it('başka şubenin cevabını göstermez veya kaydetmez', async () => {
    const { dialog } = await open({ ['GET '+path]: { ...snapshot(), branchId: other } });
    expect(await dialog.findByRole('button', { name: 'Tekrar dene' })).toBeVisible();
    expect(dialog.queryByText('Bilgi BUSINESS')).toBeNull();
    expect(dialog.queryByRole('button', { name: 'Kaydet ve devam et' })).toBeNull();
  });
});
