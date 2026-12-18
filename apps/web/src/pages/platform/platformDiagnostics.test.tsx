import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toApiError } from '../../api/client';
import { ACCOUNT_ID, accountSummary, type FakeRequest, ownerAccess, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const path='/platform/diagnostics';
const id='1234abcd-1111-4111-8111-111111111111';
function show(role:string) {
  let on=false;
  return renderApp('/yonetim/tanilama',{token:'tok',routes:{
    'GET /me':{user,accounts:[accountSummary(ownerAccess())]},
    'GET /platform/me':{isPlatformAdmin:true,role,twoFactorEnabled:true,sessionMinutes:120},
    'GET /platform/accounts':{items:[{id:ACCOUNT_ID,name:'Örnek Kafe'}],total:1},
    ['GET '+path]:()=>({
      windows:on?[{id,accountId:ACCOUNT_ID,start:Date.now(),until:Date.now()+5*60_000}]:[],
      now:Date.now(),maxWindows:10,maxEvents:200,slow:2000,instance:'xyz',databaseMs:12,uptime:120,
      counts:{requests:15,errors:1,slow:0,rejects:0},
      events:[{id,route:'/sales/:id',status:503,accountId:ACCOUNT_ID,at:Date.now(),code:'HTTP_503',ms:265,method:'GET',debug:false}],
    }),
    ['PUT '+path+'/debug']:(req:FakeRequest)=>{on=!!req.body.minutes;return {ok:true};},
  }});
}
beforeEach(()=>sessionStorage.setItem(PLATFORM_SESSION_KEY,JSON.stringify({token:'psess',expiresAt:new Date(Date.now()+60000).toISOString()})));
afterEach(()=>sessionStorage.clear());

describe('Sistem tanılama',()=>{
  it('destek numarasını 5xx yanıtında gösterir ve destek görevlisi olayı bulabilir',async()=>{
    const error=await toApiError(new Response('',{status:503,headers:{'X-Diagnostic-Id':id}}));
    expect(error.message).toContain('1234ABCD');
    const actor=userEvent.setup();
    const {api}=show('SUPPORT');
    const search=await screen.findByRole('searchbox',{name:/Destek no/});
    expect(screen.queryByText('Hesap ara')).toBeNull();
    await actor.type(search,'başka');
    expect(screen.queryByText('GET /sales/:id')).toBeNull();
    await actor.clear(search);
    await actor.type(search,'1234ABCD');
    await actor.click(screen.getByText('GET /sales/:id'));
    expect(screen.getByText('HTTP_503')).toBeVisible();
    expect(api.find('PUT',path+'/debug')).toHaveLength(0);
  });
  it('yönetici yalnızca onaydan sonra izleyebilir ve doğru oturumu kapatır',async()=>{
    const actor=userEvent.setup();
    const {api}=show('ADMIN');
    await actor.type(await screen.findByLabelText('Hesap veya işletme adı'),'Örnek');
    await actor.click(screen.getByText('Hesap ara'));
    await actor.click(await screen.findByText('İzlemeyi başlat'));
    const dialog=within(await screen.findByRole('dialog'));
    expect(api.find('PUT',path+'/debug')).toHaveLength(0);
    await actor.click(dialog.getByText('Başlat'));
    await actor.click(await screen.findByRole('button',{name:'Durdur'}));
    await waitFor(()=>expect(api.find('PUT',path+'/debug')).toHaveLength(2));
    const [start,stop]=api.find('PUT',path+'/debug');
    expect(start.headers['X-Platform-Session']).toBe('psess');
    expect(start.body).toEqual({accountId:ACCOUNT_ID,minutes:5,reason:'pos'});
    expect(stop.body).toEqual({accountId:ACCOUNT_ID,windowId:id,minutes:0,reason:'stop'});
  });
});
