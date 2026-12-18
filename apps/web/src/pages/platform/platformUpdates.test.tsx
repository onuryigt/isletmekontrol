import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, accountSummary, type FakeRequest, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const apiPath = '/platform/pos-rollout';
const url = '/yonetim/guncellemeler';
const terminal = {
  terminalId:'kasa-01', accountId:ACCOUNT_ID, branchId:BRANCH_ID,
  version:'pilot-1', health:'error', enabled:true, lastSeenAt:'2020-01-01T10:15:00Z',
};
const summary = {total:1,recent:0,errors:0};
const policy = {
  revision:3,stage:'pilot',pilotAccountIds:[ACCOUNT_ID],targetVersion:'pilot-2',
  flags:{releaseBanner:true,setupHints:false,queueStatus:false},
};
const state = {...policy,summary,versions:[{version:'pilot-1',...summary}],updatedAt:null};

function show(role: 'ADMIN'|'SUPPORT', extra:Record<string,Route>={}) {
  return renderApp(url, {token:'tok', routes:{
    'GET /me':{user,accounts:[accountSummary(ownerAccess())]},
    'GET /platform/me':{isPlatformAdmin:true,role,twoFactorEnabled:true,sessionMinutes:120},
    ['GET '+apiPath]:state,
    ['GET '+apiPath+'/terminals']:{items:[terminal],total:1,page:1,pageSize:50},
    ['PUT '+apiPath]:(req: FakeRequest)=>({...state,...req.body,revision:4}),
    ...extra,
  }});
}
beforeEach(()=>sessionStorage.setItem(PLATFORM_SESSION_KEY,JSON.stringify({token:'psess',expiresAt:new Date(Date.now()+60000).toISOString()})));
afterEach(()=>sessionStorage.clear());

describe('Kasa güncellemeleri',()=>{
  it('destek rolü duraklatamaz, eski raporları görür ve sayfalayabilir',async()=>{
    const actor=userEvent.setup();
    const {api}=show('SUPPORT',{['GET '+apiPath+'/terminals']:(req:FakeRequest)=>{
      const page=Number(req.query.get('page'));
      return {items:[{...terminal,terminalId:'T'+page}],page,pageSize:50,total:51};
    }});
    const table=within(await screen.findByRole('table',{name:'Terminal raporları'}));
    expect(table.getByText('Hata')).toBeVisible();
    expect(table.getByText(/Eski rapor/)).toBeVisible();
    expect(table.getByText('pilot-1')).toBeVisible();
    expect(screen.queryByText('Dağıtımı düzenle')).toBeNull();
    expect(screen.queryByText('Dağıtımı duraklat')).toBeNull();
    await actor.click(screen.getByText('Sonraki'));
    expect(await screen.findByText('T2')).toBeVisible();
    expect(api.find('GET',apiPath+'/terminals')[1].headers['X-Platform-Session']).toBe('psess');
    expect(api.find('PUT',apiPath)).toHaveLength(0);
  });
  it('duraklatma onaylanana kadar istekte bulunmaz ve taslak değişikliğini göndermez',async()=>{
    const actor=userEvent.setup();
    const {api}=show('ADMIN');
    await actor.click(await screen.findByText('Dağıtımı düzenle'));
    await actor.clear(screen.getByLabelText('Hedef sürüm'));
    await actor.click(screen.getByText('Dağıtımı duraklat'));
    const dialog=within(await screen.findByRole('dialog'));
    expect(api.find('PUT',apiPath)).toHaveLength(0);
    await actor.click(dialog.getByText('Duraklat'));
    expect(await screen.findByText(/Dağıtım ayarı kaydedildi/)).toBeVisible();
    const req=api.find('PUT',apiPath)[0];
    expect(req.headers['X-Platform-Session']).toBe('psess');
    expect(req.body).toEqual({...policy,stage:'paused'});
    expect(screen.queryByText('Dağıtımı duraklat')).toBeNull();
  });
  it('pilot hesabı aratır, aşama atlamaz ve bayrakları onaylatır',async()=>{
    const actor=userEvent.setup();
    const {api}=show('ADMIN',{
      ['GET '+apiPath]:{...state,pilotAccountIds:[],stage:'paused'},
      'GET /platform/accounts':{items:[{id:ACCOUNT_ID,name:'Karaali'}],total:1,offset:0,limit:10},
    });
    await actor.click(await screen.findByText('Dağıtımı düzenle'));
    await actor.click(screen.getByRole('combobox',{name:'Dağıtım aşaması'}));
    expect(screen.getByRole('option',{name:'Tüm hesaplar'})).toHaveAttribute('aria-disabled','true');
    await actor.click(screen.getByRole('option',{name:'Pilot hesaplar'}));
    expect(screen.getByText('Değişiklikleri incele')).toBeDisabled();
    await actor.type(screen.getByLabelText('Hesap veya işletme adı'),'Karaali');
    await actor.click(screen.getByText('Ara'));
    await actor.click(await screen.findByText('Ekle'));
    await actor.click(screen.getByLabelText('Kuyruk durumu'));
    await actor.click(screen.getByText('Değişiklikleri incele'));
    await actor.click(within(await screen.findByRole('dialog')).getByText('Ayarı kaydet'));
    await waitFor(()=>expect(api.find('PUT',apiPath)).toHaveLength(1));
    expect(api.find('PUT',apiPath)[0].body).toEqual({...policy,flags:{...policy.flags,queueStatus:true}});
  });
  it('güncel pilot onayı yokken kapsamı kilitler, yenilendikten sonra yalnızca sınanan ayarı genişletir',async()=>{
    const actor=userEvent.setup();
    let ready=false;
    const {api}=show('ADMIN',{['GET '+apiPath]:()=>({...state,readiness:{ready,pilotsReady:Number(ready),pilotsTotal:1,errors:0}})});
    await actor.click(await screen.findByText('Dağıtımı düzenle'));
    expect(screen.getByText(/Sağlıklı pilot hesaplar 0\/1/)).toBeVisible();
    const stages=()=>screen.getByRole('combobox',{name:'Dağıtım aşaması'});
    const next=()=>screen.getByRole('option',{name:/%10/});
    await actor.click(stages());
    expect(next()).toHaveAttribute('aria-disabled','true');
    await actor.keyboard('{Escape}');
    ready=true;
    await actor.click(screen.getByText('Yenile'));
    await screen.findByText('Kapsam genişletilebilir');
    await actor.click(screen.getByLabelText('Kuyruk durumu'));
    await actor.click(stages());
    expect(next()).toHaveAttribute('aria-disabled','true');
    await actor.keyboard('{Escape}');
    await actor.click(screen.getByLabelText('Kuyruk durumu'));
    await actor.click(stages());
    await actor.click(next());
    expect(screen.getByLabelText('Kuyruk durumu')).toBeDisabled();
    expect(screen.getByLabelText('Hedef sürüm')).toBeDisabled();
    expect(screen.queryByLabelText('Hesap veya işletme adı')).toBeNull();
    await actor.click(screen.getByText('Değişiklikleri incele'));
    await actor.click(within(await screen.findByRole('dialog')).getByText('Ayarı kaydet'));
    await waitFor(()=>expect(api.find('PUT',apiPath)[0].body).toEqual({...policy,stage:'10'}));
  });
  it('kapsamdaki hata tüm hesaplara geçişi engeller, duraklatma açık kalır',async()=>{
    const actor=userEvent.setup();
    show('ADMIN',{['GET '+apiPath]:{...state,stage:'10',readiness:{ready:false,pilotsReady:1,pilotsTotal:1,errors:1}}});
    await actor.click(await screen.findByText('Dağıtımı düzenle'));
    expect(screen.getByText(/Kapsamdaki hatalı cihazlar 1/)).toBeVisible();
    expect(screen.getByText('Dağıtımı duraklat')).toBeEnabled();
    await actor.click(screen.getByRole('combobox',{name:'Dağıtım aşaması'}));
    expect(screen.getByRole('option',{name:'Tüm hesaplar'})).toHaveAttribute('aria-disabled','true');
    await actor.click(screen.getByRole('option',{name:'Pilot hesaplar'}));
    expect(screen.getByLabelText('Hedef sürüm')).toBeEnabled();
  });
  it('eşzamanlı değişiklikte yeni ayarın üzerine yazmaz',async()=>{
    const actor=userEvent.setup();
    let revision=3;
    const {api}=show('ADMIN',{
      ['GET '+apiPath]:()=>({...state,revision}),
      ['PUT '+apiPath]:()=>{revision++;return reply(409,{message:'Çakışma'});},
    });
    await actor.click(await screen.findByText('Dağıtımı düzenle'));
    await actor.click(screen.getByLabelText('Kuyruk durumu'));
    await actor.click(screen.getByText('Değişiklikleri incele'));
    await actor.click(within(await screen.findByRole('dialog')).getByText('Ayarı kaydet'));
    expect(await screen.findByText(/Başka bir yönetici/)).toBeVisible();
    expect(screen.getByText('Değişiklikleri incele')).toBeDisabled();
    expect(api.find('PUT',apiPath)).toHaveLength(1);
  });
});
