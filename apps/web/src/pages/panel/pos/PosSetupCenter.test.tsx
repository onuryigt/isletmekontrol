import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { MyAccess } from '../../../api/types';
import { POS_PATHS } from '../../../lib/posPanel';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const other='66666666-6666-4666-8666-666666666666';
const path=(branch:string)=>'/pos/onboarding/'+branch+'/readiness';
function app(step:string, hub:boolean, wrong=false) {
  const owner=ownerAccess();
  const access:MyAccess={...owner,permissions:{...owner.permissions,POS_MANAGE:'ACCOUNT',POS_HUB_MANAGE:hub?'ACCOUNT':undefined},modules:{POS:true,POS_HUB:hub}};
  const branch={id:BRANCH_ID,name:'Merkez',businessId:BUSINESS_ID,businessName:'Deneme'};
  const report={
    branchId:BRANCH_ID,businessId:BUSINESS_ID,checkedAt:'2025-05-04T12:15:24Z',readyForTrial:false,readyForLive:false,
    checks:[
      {key:'business',title:'Şube ayarları',status:'configured',detail:'Şube açık',required:true},
      {key:'catalog',title:'Katalog',status:'missing',detail:'Ürün ekleyin',required:true},
      {key:'fiscal',title:'ÖKC',status:'blocked',detail:'Fiziksel test gerekli',required:false},
    ],
  };
  const trial={key:'login',title:'Kasa erişimi',required:true,revision:0,status:'pending',checkedAt:null};
  return renderApp(POS_PATHS.setup+'?adim='+step+'&sube='+BRANCH_ID,{token:'tok',accountId:ACCOUNT_ID,routes:{
    ...signedInRoutes(access),
    ['GET /pos/onboarding/'+BRANCH_ID+'/field']:{branchId:BRANCH_ID,items:[trial]},
    ['GET /pos/onboarding/'+other+'/field']:{branchId:other,items:[trial]},
    ['PUT /pos/onboarding/'+BRANCH_ID+'/field']:{branchId:BRANCH_ID,items:[{...trial,status:'passed',revision:1}]},
    'GET /me/branches':[branch,{...branch,id:other,name:'Bahçe'}],
    ['GET '+path(BRANCH_ID)]:{...report,branchId:wrong?other:BRANCH_ID},
    ['GET '+path(other)]:{...report,branchId:other,readyForTrial:true,checks:report.checks.filter(c=>c.key!=='catalog')},
  }});
}
describe('Kasa kurulum merkezi',()=>{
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
