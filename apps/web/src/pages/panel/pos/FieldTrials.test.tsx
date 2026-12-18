import userEvent from '@testing-library/user-event';
import {screen, waitFor} from '@testing-library/react';
import {describe, expect, it} from 'vitest';
import type {MyAccess} from '../../../api/types';
import {POS_PATHS} from '../../../lib/posPanel';
import {ACCOUNT_ID,BRANCH_ID,BUSINESS_ID,ownerAccess,signedInRoutes} from '../../../test/fakeApi';
import {renderApp} from '../../../test/render';

const path='/pos/onboarding/'+BRANCH_ID;
const before=[
  {key:'login',title:'Giriş kontrolü',required:true,revision:0,status:'pending',checkedAt:null},
  {key:'printer',title:'Fiş kontrolü',required:false,revision:1,status:'failed',checkedAt:'2026-01-01T12:00:00Z'},
];
const saved={...before[0],revision:1,status:'passed',checkedAt:'2026-01-01T12:01:00Z'};
const older={...before[1],revision:0,status:'pending',checkedAt:null};

function mount(items:typeof before, initial:unknown=before) {
  const owner=ownerAccess();
  const access:MyAccess={...owner,permissions:{...owner.permissions,POS_MANAGE:'ACCOUNT'},modules:{POS:true}};
  const branch={id:BRANCH_ID,businessId:BUSINESS_ID,businessName:'Deneme',name:'Merkez'};
  let reads=0;
  return renderApp(POS_PATHS.setup+'?adim=prova&sube='+BRANCH_ID,{token:'tok',accountId:ACCOUNT_ID,routes:{
    ...signedInRoutes(access),
    'GET /me/branches':[branch],
    ['GET '+path+'/readiness']:{branchId:BRANCH_ID,businessId:BUSINESS_ID,checkedAt:'2026-01-01T12:00:00Z',
      readyForLive:false,readyForTrial:true,checks:[{key:'business',title:'Şube',status:'configured',required:true,detail:'Açık'}]},
    ['GET '+path+'/field']:()=>({branchId:BRANCH_ID,items:reads++ === 0 ? initial : [saved,before[1]]}),
    ['PUT '+path+'/field']:{branchId:BRANCH_ID,items},
  }});
}

describe('Şube saha testleri',()=>{
  it.each([
    [{...saved,revision:0}], [{...saved,checkedAt:null}], [{...saved,key:'GETIR'}],
    [{...saved,key:'GETIR',stagePassed:false}], [{...saved,key:'TRENDYOL',stagePassed:'false'}],
    [before[0],before[0]], [{...before[0],status:'unused'}], [{...saved,checkedAt:'geçersiz tarih'}],
  ].map(items=>({items})))('tutarsız saha raporunu indirme ve düzenlemeye kapatır ($items)',async ({items})=>{
    const {api}=mount(before,items);
    expect(await screen.findByText(/Şube saha sonuçları okunamadı/)).toBeVisible();
    expect(screen.queryByText('Saha raporunu indir')).toBeNull();
    await userEvent.setup().click(screen.getByText('Sonuçları yenile'));
    expect(await screen.findByText('1 sorun')).toBeVisible();
    expect(api.find('PUT',path+'/field')).toHaveLength(0);
  });
  it('isteğe bağlı başarılı kontrol eksik zorunlu saha testini kapatmaz',async()=>{
    mount(before,[before[0],{...saved,key:'printer',required:false,title:'Fiş kontrolü'}]);
    expect(await screen.findByText('Zorunlu testler · 0/1 başarılı')).toBeVisible();
    expect(screen.getByText('1 başarılı')).toBeVisible();
  });
  it.each([
    {cause:'eksik madde',items:[saved]},
    {cause:'geriye giden sürüm',items:[saved,older]},
    {cause:'yinelenen madde',items:[saved,saved]},
  ])('yanıtta $cause varsa şubenin açık sorununu düşürmeden güncel durumu okur',async ({items})=>{
    const user=userEvent.setup();
    const {api}=mount(items);
    await user.click(await screen.findByRole('combobox',{name:'Giriş kontrolü'}));
    await user.click(screen.getByRole('option',{name:'Başarılı'}));
    await waitFor(()=>expect(api.find('GET',path+'/field')).toHaveLength(2));
    expect(await screen.findByText('1 başarılı')).toBeVisible();
    expect(screen.getByText('1 sorun')).toBeVisible();
    expect(api.find('PUT',path+'/field')).toHaveLength(1);
  });
});
