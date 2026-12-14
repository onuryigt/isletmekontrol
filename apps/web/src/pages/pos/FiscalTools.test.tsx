import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { BuyerForm, DocumentList, FiscalBoundary, FiscalTools, Post } from './FiscalTools';
import type { PosApi } from './posApi';
import { PosShellContext, usePosShell } from './PosShell';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import type { MyAccess } from '../../api/types';

afterEach(()=>vi.useRealTimers());
const offices = [{id:'v',name:'Deneme dairesi',city:'Deneme ili',version:3}];
const doc = {id:'d',number:'D-1',ticketId:'t',kind:'ARCHIVE',status:'OK',ettn:'deneme-ettn',amount:2500,attempts:1};
it('sağlama anında uyarır, yalnız geçerli VKN için kayıtlı müşteri ile şehir ve daire gelir',async()=>{
  const user = userEvent.setup();
  const post = vi.fn().mockResolvedValueOnce({taxId:'0123456789',taxpayer:true,party:{name:'Deneme cari',city:'Deneme ili',taxOffice:'Deneme dairesi'}}).mockResolvedValue(doc);
  render(<BuyerForm id="t" open={false} offices={offices} post={post as Post} done={vi.fn()}/>);
  const input = screen.getByLabelText('VKN / TCKN');
  await user.type(input,'0123456780');
  expect(screen.getByText(/denetim hanesi tutmuyor/)).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  await user.type(input,'{Backspace}9');
  expect(await screen.findByDisplayValue('Deneme cari')).toBeInTheDocument();
  expect(screen.getByText(/Deneme dairesi · v3/)).toBeInTheDocument();
  await user.click(screen.getByText('e-Fatura'));
  expect(post).toHaveBeenLastCalledWith('document/t',{taxId:'0123456789',kind:'INVOICE',officeId:'v',name:'Deneme cari'});
});

it('ETTN ve başarısız belgenin çözüm metni görünür',()=>{
  render(<DocumentList rows={[doc,{...doc,id:'b',ettn:undefined,error:'Ne yapmalı? Bağlantıyı sınayın.'}]}/>);
  expect(screen.getByText('ETTN deneme-ettn')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Ne yapmalı?');
});

const beat = {enabled:true,mode:'auto',protocol:'TSM',brand:'Beko',manage:true,online:true,single:true,
  states:[{ticketId:'t',state:'SENT',owner:'Deneme kasa',number:'S-1'}]};
const live = {status:'live' as const,subscribe:()=>()=>undefined};
it('kilit sahibi, numara, tek fiş, Beko kontrolü ve TSM geri çekme aynı adisyonda',async()=>{
  const user = userEvent.setup();
  const post = vi.fn(async (path:string)=>path==='heartbeat'?beat:{state:'READY'});
  const api = {fiscal:{post,get:async()=>({state:beat.states[0],documents:[],offices})}} as unknown as PosApi;
  render(<FiscalBoundary api={api} live={live}><FiscalTools id="t" open/></FiscalBoundary>);
  expect(await screen.findByText(/ÖKC kilidi · Deneme kasa · S-1/)).toBeInTheDocument();
  await user.click(screen.getByText('ÖKC ve belge'));
  expect(await screen.findByLabelText('Tek mali fiş')).toBeChecked();
  expect(screen.getByText('Beko fiş kontrolü')).toBeInTheDocument();
  await user.click(screen.getByText('TSM’den geri çek'));
  expect(post).toHaveBeenCalledWith('action/t',{action:'CANCEL'});
});
it('son cihaz yanıtından altı saniye sonra terminal bağlantı uyarısı verir',async()=>{
  vi.useFakeTimers();
  const post = vi.fn().mockResolvedValueOnce(beat).mockRejectedValue(new Error('Kesildi'));
  const api = {fiscal:{post}} as unknown as PosApi;
  function Status(){return <span>{usePosShell()?.status?.device}</span>;}
  render(<PosShellContext.Provider value={{status:{internet:'ok',bridge:'none',device:'none'}}}>
    <FiscalBoundary api={api} live={live}><Status/></FiscalBoundary>
  </PosShellContext.Provider>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(5999);});
  expect(screen.getByText('ok')).toBeInTheDocument();
  await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
  expect(screen.getByText('down')).toBeInTheDocument();
});

it('panelde şube cihazı, gizli PIN, TSM, eksik departman ve eşleme kuyruğu görünür',async()=>{
  const user = userEvent.setup();
  const a = ownerAccess();
  const access = {...a,permissions:{...a.permissions,POS_MANAGE:'ACCOUNT'},modules:{POS:true}} as MyAccess;
  const path = '/pos/fiscal/'+BRANCH_ID;
  const data = {devices:[{id:'k',name:'Deneme terminal',protocol:'TSM',brand:'Beko',lastReceipt:'F-3',lastZ:'Z-7'}],
    offices,states:[{state:'UNMATCHED'}],groups:[{id:'g',name:'Özel',rateBp:1200,history:[]}],methods:[],profiles:[],items:[],tickets:[],documents:[],
    failures:[{id:'s',ticketId:'t',kind:'BYPASS',amount:500,status:'UNMATCHED',reason:'Kesinti denemesi'}],terminals:[]};
  const {api} = renderApp('/panel/satis-ekrani/mali',{token:'tok',accountId:ACCOUNT_ID,routes:{
    ...signedInRoutes(access),'GET /me/branches':[{id:BRANCH_ID,name:'Deneme',businessId:BUSINESS_ID,businessName:'Deneme'}],
    ['GET '+path]:data,['POST '+path+'/action/t']:{matched:true}}});
  expect(await screen.findByText(/Son fiş F-3/)).toBeInTheDocument();
  expect(screen.getByLabelText('Yönetici PIN')).toHaveAttribute('type','password');
  await user.click(screen.getByRole('tab',{name:'TSM'}));
  expect(screen.getByText(/Son eşitleme/)).toBeInTheDocument();
  await user.click(screen.getByRole('tab',{name:'KDV grupları'}));
  expect(screen.getByText('Departman eksik')).toBeInTheDocument();
  for (const rate of [10,20,1,0]) expect(screen.getByText('%'+rate+' ekle')).toBeEnabled();
  await user.click(screen.getByRole('tab',{name:'Eşleme'}));
  await user.click(screen.getByText('ÖKC’ye eşle'));
  await waitFor(()=>expect(api.find('POST',path+'/action/t')[0].body).toEqual({action:'MATCH'}));
});

it('TSM gönderimi bekleyen paketi tekrar yollar ve tek fiş tercihini kaydeder',async()=>{
  const user=userEvent.setup();
  const state={ticketId:'t',state:'RETRY',owner:'Deneme'};
  const post=vi.fn(async (path:string)=>path==='heartbeat'?{...beat,states:[state]}:{state:'SENT'});
  const api={fiscal:{post,get:async()=>({state,documents:[],offices})}} as unknown as PosApi;
  render(<FiscalBoundary api={api}><FiscalTools id="t" open/></FiscalBoundary>);
  await user.click(screen.getByText('ÖKC ve belge'));
  await user.click(await screen.findByLabelText('Tek mali fiş'));
  expect(post).toHaveBeenCalledWith('action/t',{action:'OPTIONS',single:false});
  await user.click(screen.getByText('TSM’ye yeniden gönder'));
  expect(post).toHaveBeenCalledWith('action/t',{action:'SEND'});
});
