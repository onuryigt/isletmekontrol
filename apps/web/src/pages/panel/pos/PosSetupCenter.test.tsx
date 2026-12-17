import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { MyAccess } from '../../../api/types';
import { POS_PATHS } from '../../../lib/posPanel';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const other='66666666-6666-4666-8666-666666666666';
const path=(branch:string)=>'/pos/onboarding/'+branch+'/readiness';
function app(step:string, hub:boolean, wrong=false, branchQuery='&sube='+BRANCH_ID, single=false, paused=false, market=true) {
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
    ...signedInRoutes(access),
    ['GET /pos/onboarding/'+BRANCH_ID+'/field']:{branchId:BRANCH_ID,items:[trial]},
    ['GET /pos/onboarding/'+other+'/field']:{branchId:other,items:[trial]},
    ['PUT /pos/onboarding/'+BRANCH_ID+'/field']:{branchId:BRANCH_ID,items:[{...trial,status:'passed',revision:1}]},
    'GET /me/branches':single?[branch]:[branch,{...branch,id:other,name:'Bahçe'}],
    ['GET '+path(BRANCH_ID)]:{...report,branchId:wrong?other:BRANCH_ID},
    ['GET '+path(other)]:{...report,branchId:other,readyForTrial:true,checks:report.checks.filter(c=>c.key!=='catalog')},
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
