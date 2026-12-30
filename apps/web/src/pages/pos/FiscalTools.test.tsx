import { fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../api/client';
import { afterEach, expect, it, vi } from 'vitest';
import { fmtRecordedMoney } from '../../lib/format';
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
  expect(post).toHaveBeenLastCalledWith('document/t',{taxId:'0123456789',kind:'INVOICE',officeId:'v',title:'Deneme cari',city:'Deneme ili',country:'Türkiye'});
});

it.each(['EUR', 'USD', 'TRY', undefined, null, '???'])('belge tutarı kayıtlı para birimi ile gösterilir (%s)', currency => {
  const row = { ...doc, currency };
  render(<DocumentList rows={[row]} />);
  expect(screen.getByText(/D-1/).textContent?.trim()).toBe('e-Arşiv · D-1 ' + fmtRecordedMoney(row.amount, currency));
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

it('X-05/03–08,17–22,25–28 · kişiyi ayrı kaydeder, adresi ve telefonu geri getirir, seçimi temizler', async () => {
  const identity = { taxId: '19090909018', businessCity: 'Deneme ili', taxpayer: false };
  const post = vi.fn(async (path: string, body: object) => path === 'buyer/save' ? { ...identity, saved: body } : identity);
  render(<BuyerForm id="t" open={false} offices={[{ ...offices[0], code: '00115' }]} post={post as Post} done={vi.fn()} />);
  const change = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  change('VKN / TCKN', identity.taxId);
  expect(await screen.findByLabelText('Şehir')).toHaveValue('Deneme ili');
  expect(screen.queryByLabelText(/Unvan/)).toBeNull();
  const save = screen.getByText('Alıcıyı ayrıca kaydet');
  expect(save).toBeDisabled();
  change(/^Ad /, 'Örnek');
  change('İkinci ad', 'İkinci');
  expect(save).toBeDisabled();
  change(/^Soyad/, 'Alıcı');
  change('Alıcı telefonu', '5000000000');
  expect(screen.getByLabelText('Alıcı telefonu')).toHaveValue('0500 000 00 00');
  change('E-posta', 'hatalı');
  expect(screen.getByText(/Geçerli bir e-posta/)).toBeVisible();
  expect(save).toBeDisabled();
  change('E-posta', 'test@example.invalid');
  change('İlçe', 'Deneme ilçesi');
  change('Ülke', 'Örnek ülke');
  change('Açık adres', 'Örnek adres');
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Vergi dairesi' }));
  fireEvent.click(screen.getByText('00115 · Deneme dairesi · v3'));
  fireEvent.click(save);
  expect(await screen.findByText(/Belge oluşturulmadı/)).toBeVisible();
  expect(post).toHaveBeenLastCalledWith('buyer/save', {
    taxId: identity.taxId, firstName: 'Örnek', middleName: 'İkinci', lastName: 'Alıcı', phone: '05000000000',
    email: 'test@example.invalid', district: 'Deneme ilçesi', city: 'Deneme ili', country: 'Örnek ülke', address: 'Örnek adres', officeId: 'v',
  });
  fireEvent.click(screen.getByText('Kayıtlı alıcıyı kaldır'));
  expect(screen.getByLabelText('VKN / TCKN')).toHaveValue('');
  expect(screen.queryByDisplayValue('Örnek adres')).toBeNull();
  expect(post).toHaveBeenCalledTimes(2);
});

it('X-05/05,08,28 · kayıtlı şirketin unvanını ve iletişim bilgilerini seçer', async () => {
  const post = vi.fn().mockResolvedValue({ taxId: '0123456789', taxpayer: true, saved: {
    title: 'Deneme işletmesi', phone: '05000000000', address: 'Örnek adres', email: 'test@example.invalid',
  } });
  render(<BuyerForm id="t" open={false} offices={offices} post={post as Post} done={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('VKN / TCKN'), { target: { value: '0123456789' } });
  expect(await screen.findByLabelText(/^Unvan/)).toHaveValue('Deneme işletmesi');
  expect(screen.getByLabelText('Açık adres')).toHaveValue('Örnek adres');
  expect(screen.getByLabelText('Alıcı telefonu')).toHaveValue('0500 000 00 00');
  expect(screen.getByText('e-Fatura')).toBeEnabled();
});

it('X-26/02 · yeni cihaz yanıtı sessiz köprünün altı saniyesini uzatmaz', async () => {
  vi.useFakeTimers();
  const post = vi.fn().mockResolvedValueOnce({ ...beat, bridgeOnline: true, bridgeRemainingMs: 6000 })
    .mockResolvedValueOnce({ ...beat, bridgeOnline: true, bridgeRemainingMs: 3000 }).mockRejectedValue(new Error('Kesildi'));
  const api = { fiscal: { post } } as unknown as PosApi;
  function Status() {
    const status = usePosShell()?.status;
    return <span>{status?.bridge} / {status?.device}</span>;
  }
  render(<PosShellContext.Provider value={{status:{internet:'ok',bridge:'none',device:'none'}}}>
    <FiscalBoundary api={api} live={live}><Status/></FiscalBoundary>
  </PosShellContext.Provider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(5999); });
  expect(screen.getByText('ok / ok')).toBeVisible();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByText('down / ok')).toBeVisible();
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(screen.getByText('down / down')).toBeVisible();
});

const company = { taxId: '0123456789', source: 'CUSTOMER', title: 'Deneme Lokantası', city: 'Deneme ili', taxOffice: 'Deneme dairesi' };
const individual = { taxId: '19090909018', source: 'CUSTOMER', firstName: 'Örnek', lastName: 'Kişi' };
function openBuyer(data: object, lookup = async (taxId: string) => ({ taxId, taxpayer: false })) {
  const post = vi.fn(async (path: string, body: { taxId: string }) =>
    path === 'heartbeat' ? beat : path === 'buyer' ? lookup(body.taxId) : doc);
  const get = vi.fn().mockResolvedValue({ documents: [], offices, ...data });
  const api = { fiscal: { post, get } } as unknown as PosApi;
  render(<FiscalBoundary api={api}><FiscalTools id="t" open={false}/></FiscalBoundary>);
  fireEvent.click(screen.getByText('ÖKC ve belge'));
  return { post, get };
}

it('birden çok alıcıda seçimden önce sorgulamaz, yalnız seçilenin belge alanlarını gönderir', async () => {
  const { post } = openBuyer({ buyer: individual, buyers: [individual, company] });
  const pick = await screen.findByRole('button', { name: /Deneme Lokantası/ });
  expect(pick).not.toHaveTextContent(company.taxId);
  expect(screen.getByLabelText('VKN / TCKN')).toHaveValue('');
  expect(post).not.toHaveBeenCalledWith('buyer', expect.anything());
  fireEvent.click(pick);
  expect(await screen.findByDisplayValue(company.title)).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith('buyer', { taxId: company.taxId });
  expect(post).not.toHaveBeenCalledWith('document/t', expect.anything());
  fireEvent.click(screen.getByRole('button', { name: 'e-Arşiv' }));
  expect(post).toHaveBeenCalledWith('document/t', {
    taxId: company.taxId, title: company.title, kind: 'ARCHIVE', city: company.city, officeId: 'v', country: 'Türkiye',
  });
});

it('belge yanıtı kaybolunca alıcı değişmez, yalnız belge listesi yenilenir', async () => {
  const { post, get } = openBuyer({ buyers: [company, individual] });
  fireEvent.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  await screen.findByDisplayValue(company.title);
  post.mockRejectedValueOnce(new ApiError(0, 'Yanıt yok'));
  get.mockRejectedValueOnce(new ApiError(0, 'Liste alınamadı'));
  get.mockResolvedValueOnce({ documents: [doc], offices, buyers: [individual] });
  fireEvent.click(screen.getByRole('button', { name: 'e-Arşiv' }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2), { timeout: 1000 });
  expect(screen.queryByLabelText('VKN / TCKN')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Yenile' }));
  expect(await screen.findByText(/D-1/)).toBeVisible();
  expect(screen.queryByText('Liste alınamadı')).toBeNull();
  expect(screen.queryByText('Yanıt yok')).toBeNull();
  expect(screen.queryByRole('button', { name: 'e-Arşiv' })).toBeNull();
  expect(post.mock.calls.filter(([p]) => p === 'document/t')).toHaveLength(1);
});

it('kesin belge reddi alıcı alanlarını silmez ve kendiliğinden istek göndermez', async () => {
  const { post, get } = openBuyer({ buyers: [company] });
  fireEvent.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  await screen.findByDisplayValue(company.title);
  post.mockRejectedValueOnce(new ApiError(422, 'Eksik adres'));
  fireEvent.click(screen.getByRole('button', { name: 'e-Arşiv' }));
  expect(await screen.findByText('Eksik adres')).toBeVisible();
  expect(screen.getByDisplayValue(company.title)).toBeVisible();
  expect(get).toHaveBeenCalledTimes(1);
});

it('geç dönen ilk sorgu ikinci alıcının bilgilerini değiştiremez', async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  openBuyer({ buyers: [company, individual] }, async taxId => {
    if (taxId === company.taxId) await pending;
    return { taxId, taxpayer: false };
  });
  fireEvent.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  fireEvent.click(screen.getByRole('button', { name: /Örnek Kişi/ }));
  expect(await screen.findByDisplayValue('Örnek')).toBeInTheDocument();
  await act(async () => release());
  expect(screen.getByLabelText('VKN / TCKN')).toHaveValue(individual.taxId);
  expect(screen.queryByDisplayValue(company.title)).toBeNull();
  expect(screen.getByLabelText('Şehir')).toHaveValue('');
});

it('tek alıcılı eski yanıttan sonra yeni açılışta kart yetkisi kalktıysa bilgi kalmaz', async () => {
  const user = userEvent.setup();
  const { get } = openBuyer({ buyer: company });
  await user.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  await screen.findByDisplayValue(company.title);
  await user.click(screen.getByText('Kapat'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  get.mockResolvedValueOnce({ documents: [], offices, buyer: null, buyers: [] });
  await user.click(screen.getByText('ÖKC ve belge'));
  expect(await screen.findByLabelText('VKN / TCKN')).toHaveValue('');
  expect(screen.queryByText(/Deneme Lokantası/)).toBeNull();
});

it('aynı vergi numaralı iki adresi ayırır ve önceki adresi yeni belgeye taşımaz', async () => {
  const { post } = openBuyer({ buyers: [
    { ...company, district: 'Bornova', address: 'Birinci sokak' },
    { ...company, district: 'Konak', address: 'İkinci sokak' },
  ] });
  fireEvent.click(await screen.findByRole('button', { name: /Bornova/ }));
  await screen.findByDisplayValue('Birinci sokak');
  fireEvent.click(screen.getByRole('button', { name: /Konak/ }));
  await screen.findByDisplayValue('İkinci sokak');
  expect(screen.queryByDisplayValue('Birinci sokak')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'e-Arşiv' }));
  expect(post).toHaveBeenCalledWith('document/t', expect.objectContaining({ district: 'Konak', address: 'İkinci sokak' }));
});

it('boş yetkili listede eski tek alıcıyı göstermeden elle girişe izin verir', async () => {
  const { post } = openBuyer({ buyer: company, buyers: [] });
  expect(await screen.findByLabelText('VKN / TCKN')).toHaveValue('');
  expect(screen.queryByText(/Deneme Lokantası/)).toBeNull();
  expect(post).not.toHaveBeenCalledWith('buyer', expect.anything());
  expect(screen.getByRole('button', { name: 'e-Arşiv' })).toBeDisabled();
});

it.each(['ARCHIVE', 'INVOICE'])('başarılı %s belgesinin alıcısı sonradan değiştirilemez, yeniden baskı açık kalır', async kind => {
  const { post } = openBuyer({ buyer: company, documents: [{ ...doc, kind }] });
  expect(await screen.findByText(/D-1/)).toBeVisible();
  expect(screen.queryByLabelText('VKN / TCKN')).toBeNull();
  expect(screen.queryByText(/Deneme Lokantası/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Fişi yazdır' })).toBeEnabled();
  expect(post).not.toHaveBeenCalledWith('document/t', expect.anything());
});

it.each([{ kind: 'ADDITION', status: 'OK' }, { kind: 'ARCHIVE', status: 'FAILED' }, { kind: 'INVOICE', status: 'VOID' }])(
  'önceki $kind $status ise ödenmiş adisyon için fatura seçilebilir', async previous => {
    openBuyer({ documents: [{ ...doc, ...previous }] });
    expect(await screen.findByLabelText('VKN / TCKN')).toBeVisible();
  });

it('başarılı belge yanıtı sonrası liste gecikse de ikinci alıcıyla tekrar düzenleme açılmaz', async () => {
  const { get } = openBuyer({ buyer: company });
  fireEvent.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  await screen.findByDisplayValue(company.title);
  get.mockResolvedValueOnce({ documents: [], offices, buyer: individual });
  fireEvent.click(screen.getByRole('button', { name: 'e-Arşiv' }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(screen.queryByLabelText('VKN / TCKN')).toBeNull();
  expect(screen.getByText(/D-1/)).toBeVisible();
});

it('yeniden deneme başarılıysa listedeki eski başarısız kayıt aynı numarayla tekrar teklif edilmez', async () => {
  const stale = { ...doc, status: 'FAILED', error: 'Önceki hata' };
  const { get } = openBuyer({ buyer: company, documents: [stale] });
  fireEvent.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  await screen.findByDisplayValue(company.title);
  fireEvent.click(screen.getByRole('button', { name: 'e-Arşiv' }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('Önceki hata')).toBeNull();
  expect(screen.getAllByText(/D-1/)).toHaveLength(1);
  expect(screen.queryByLabelText('VKN / TCKN')).toBeNull();
});

it('aynı firmanın fatura etiketini gösterir, alıcı etiketini ve kart bilgilerini belgeye göndermez', async () => {
  const { post } = openBuyer({ buyer: company, buyers: [
    { ...company, label: null, kind: 'VKN' },
    { ...company, label: 'Yazlık şube', kind: 'VKN', email: 'yaz@example.com' },
  ] });
  const choice = await screen.findByRole('button', { name: /Yazlık şube/ });
  expect(choice).not.toHaveTextContent(company.taxId);
  expect(choice).not.toHaveTextContent('yaz@example.com');
  fireEvent.click(choice);
  await screen.findByDisplayValue('yaz@example.com');
  fireEvent.click(screen.getByRole('button', { name: 'e-Arşiv' }));
  expect(post).toHaveBeenCalledWith('document/t', {
    taxId: company.taxId, kind: 'ARCHIVE', title: company.title, city: company.city,
    officeId: 'v', country: 'Türkiye', email: 'yaz@example.com',
  });
});

it('belge gönderilirken kapatıp açmak ikinci alıcı formunu açmaz', async () => {
  const { post } = openBuyer({ buyers: [company] });
  fireEvent.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  await screen.findByDisplayValue(company.title);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  post.mockImplementationOnce(async () => { await pending; return doc; });
  fireEvent.click(screen.getByRole('button', { name: 'e-Arşiv' }));
  fireEvent.click(screen.getByText('Kapat'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const button = screen.getByRole('button', { name: 'ÖKC ve belge' });
  expect(button).toBeDisabled();
  await act(async () => { release(); await pending; });
  expect(button).toBeEnabled();
  fireEvent.click(button);
  expect(await screen.findByText(/D-1/)).toBeVisible();
  expect(screen.queryByLabelText('VKN / TCKN')).toBeNull();
  expect(post.mock.calls.filter(([p]) => p === 'document/t')).toHaveLength(1);
});

it('alıcı sorgusu kesilince aynı alıcıyı yeniden yazmadan yalnız sorguyu tekrarlar', async () => {
  const lookup = vi.fn(async (taxId: string) => ({ taxId, taxpayer: false }))
    .mockRejectedValueOnce(new ApiError(0, 'Sorgu kesildi'));
  const { post } = openBuyer({ buyers: [company] }, lookup);
  fireEvent.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  expect(await screen.findByText('Sorgu kesildi')).toBeVisible();
  expect(screen.getByRole('button', { name: 'e-Arşiv' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }));
  expect(await screen.findByDisplayValue(company.title)).toBeVisible();
  expect(screen.queryByText('Sorgu kesildi')).toBeNull();
  expect(lookup.mock.calls).toEqual([[company.taxId], [company.taxId]]);
  expect(post.mock.calls.some(([path]) => path === 'buyer/save' || path.startsWith('document/'))).toBe(false);
});

it('belge başka alıcıya kesildiyse eski listeyle ikinci belge sunmaz, yalnız kaydı okur', async () => {
  const { post, get } = openBuyer({ buyers: [company] });
  fireEvent.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  await screen.findByDisplayValue(company.title);
  post.mockRejectedValueOnce(new ApiError(409, 'Belge başka alıcıya kesilmiş.', 'POS_DOCUMENT_BUYER'));
  get.mockResolvedValueOnce({ documents: [], offices, buyers: [company] });
  get.mockResolvedValueOnce({ documents: [doc], offices });
  fireEvent.click(screen.getByRole('button', { name: 'e-Arşiv' }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(screen.queryByLabelText('VKN / TCKN')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Yenile' }));
  expect(await screen.findByText(/D-1/)).toBeVisible();
  expect(screen.getByText('Belge başka alıcıya kesilmiş.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'e-Arşiv' })).toBeNull();
  expect(post.mock.calls.filter(([path]) => path === 'document/t')).toHaveLength(1);
});

function mountReceiptOptions() {
  const state = { ticketId: 't', state: 'READY', single: true, copy: false };
  const get = vi.fn().mockResolvedValue({ state, documents: [], offices });
  const write = vi.fn().mockResolvedValue({ ...state, single: false });
  const post = (path: string, body: unknown) => path === 'heartbeat'
    ? Promise.resolve({ ...beat, states: [state] }) : write(path, body);
  const api = { fiscal: { post, get } } as unknown as PosApi;
  render(<FiscalBoundary api={api}><FiscalTools id="t" open/></FiscalBoundary>);
  fireEvent.click(screen.getByText('ÖKC ve belge'));
  return { get, write, state };
}

it('fiş tercihi kaydedilirken ve güncel durum gelmeden ikinci komutu göndermez', async () => {
  const { get, write, state } = mountReceiptOptions();
  const single = await screen.findByLabelText('Tek mali fiş');
  const copy = screen.getByLabelText('Müşteri nüshası yazdır');
  let accept!: () => void;
  let refresh!: () => void;
  write.mockImplementationOnce(() => new Promise(resolve => { accept = () => resolve({ ...state, single: false }); }));
  get.mockImplementationOnce(() => new Promise(resolve => {
    refresh = () => resolve({ state: { ...state, single: false }, documents: [], offices });
  }));
  const user = userEvent.setup();
  await user.click(single);
  fireEvent.click(copy);
  expect(write).toHaveBeenCalledExactlyOnceWith('action/t', { action: 'OPTIONS', single: false });
  expect(single).toBeDisabled();
  expect(copy).toBeDisabled();
  await act(async () => accept());
  expect(copy).toBeDisabled();
  expect(screen.getByText('TSM’ye gönder')).toBeDisabled();
  await act(async () => refresh());
  expect(single).not.toBeChecked();
  expect(copy).toBeEnabled();
  await user.click(copy);
  expect(write).toHaveBeenLastCalledWith('action/t', { action: 'OPTIONS', copy: true });
});

it('fiş tercihi yenilenemezse eski değerle göndermez, Yenile yalnız okur', async () => {
  const { get, write, state } = mountReceiptOptions();
  const single = await screen.findByLabelText('Tek mali fiş');
  get.mockRejectedValueOnce(new ApiError(0, 'Tercih okunamadı'));
  get.mockResolvedValueOnce({ state: { ...state, single: false }, documents: [], offices });
  fireEvent.click(single);
  const refresh = await screen.findByRole('button', { name: 'Yenile' });
  expect(single).toBeDisabled();
  expect(screen.getByText('TSM’ye gönder')).toBeDisabled();
  fireEvent.click(refresh);
  await waitFor(() => expect(single).not.toBeChecked());
  expect(single).toBeEnabled();
  expect(write).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledTimes(3);
});

it('fiş tercihinin yanıtı kayıpsa aynı komutu tekrar önermeden güncel tercihi okur', async () => {
  const { get, write, state } = mountReceiptOptions();
  const copy = await screen.findByLabelText('Müşteri nüshası yazdır');
  write.mockRejectedValueOnce(new ApiError(0, 'Yanıt alınamadı'));
  get.mockResolvedValueOnce({ state: { ...state, copy: true }, documents: [], offices });
  fireEvent.click(copy);
  await screen.findByText('Yanıt alınamadı');
  expect(screen.queryByRole('button', { name: 'Yeniden dene' })).toBeNull();
  await waitFor(() => expect(copy).toBeChecked());
  expect(write).toHaveBeenCalledExactlyOnceWith('action/t', { action: 'OPTIONS', copy: true });
  expect(get).toHaveBeenCalledTimes(2);
});

it('fiş tercihi beklerken hazır alıcıyla e-Adisyon düzenlenmez', async () => {
  const state = { ticketId: 't', state: 'READY', single: true };
  const get = vi.fn().mockResolvedValue({ state, offices, documents: [], buyers: [company] });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const post = vi.fn(async (path: string) => {
    if (path === 'heartbeat') return beat;
    if (path === 'buyer') return { taxId: company.taxId, taxpayer: false };
    if (path === 'action/t') { await waiting; return { ...state, single: false }; }
    return doc;
  });
  const api = { fiscal: { post, get } } as unknown as PosApi;
  render(<FiscalBoundary api={api}><FiscalTools id="t" open/></FiscalBoundary>);
  fireEvent.click(screen.getByText('ÖKC ve belge'));
  fireEvent.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  await screen.findByDisplayValue(company.title);
  const send = screen.getByRole('button', { name: 'e-Adisyon' });
  expect(send).toBeEnabled();
  fireEvent.click(screen.getByLabelText('Tek mali fiş'));
  fireEvent.click(send);
  expect(post.mock.calls.some(([path]) => path === 'document/t')).toBe(false);
  expect(send).toBeDisabled();
  get.mockResolvedValueOnce({ state: { ...state, single: false }, offices, documents: [], buyers: [company] });
  await act(async () => { release(); await waiting; });
  expect(send).toBeEnabled();
});

it('kesintiden önceki geç yanıt güncel fiş kararını geri almaz', async () => {
  let finish!: () => void;
  const state = { ticketId: 't', state: 'READY', single: true };
  const get = vi.fn().mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ state, documents: [], offices });
  })).mockResolvedValue({ state: { ...state, single: false }, documents: [], offices });
  const post = vi.fn().mockResolvedValue(beat);
  const api = { fiscal: { post, get } } as unknown as PosApi;
  const view = (offline: boolean) => <FiscalBoundary api={api}><FiscalTools id="t" open offline={offline}/></FiscalBoundary>;
  const { rerender } = render(view(false));
  fireEvent.click(screen.getByText('ÖKC ve belge'));
  expect(get).toHaveBeenCalledTimes(1);
  rerender(view(true));
  expect(screen.getByText('İnternet gerekli')).toBeInTheDocument();
  expect(screen.queryByText('Yükleniyor…')).toBeNull();
  rerender(view(false));
  expect(await screen.findByLabelText('Tek mali fiş')).not.toBeChecked();
  await act(async () => finish());
  expect(screen.getByLabelText('Tek mali fiş')).not.toBeChecked();
  expect(get).toHaveBeenCalledTimes(2);
  expect(post.mock.calls.every(([path]) => path === 'heartbeat')).toBe(true);
});

it('fiş penceresi yeniden açıldığında güncel bilgi gelene kadar yükleme durumunu gösterir', async () => {
  const data = { state: beat.states[0], documents: [], offices };
  let finish!: (value: typeof data) => void;
  const pending = new Promise<typeof data>(resolve => { finish = resolve; });
  const get = vi.fn().mockResolvedValueOnce(data).mockReturnValueOnce(pending);
  const api = { fiscal: { post: async () => beat, get } } as unknown as PosApi;
  render(<FiscalBoundary api={api} live={live}><FiscalTools id="t" open/></FiscalBoundary>);
  fireEvent.click(await screen.findByText('ÖKC ve belge'));
  await screen.findByLabelText('Tek mali fiş');
  fireEvent.click(screen.getByText('Kapat'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByText('ÖKC ve belge'));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(screen.getByText('Yükleniyor…')).toBeInTheDocument();
  expect(screen.queryByLabelText('Tek mali fiş')).toBeNull();
  await act(async () => { finish(data); await pending; });
  expect(await screen.findByLabelText('Tek mali fiş')).toBeChecked();
  expect(screen.queryByText('Yükleniyor…')).toBeNull();
});

it('başka kasa adisyonu kapatınca eski alıcıyla e-Arşiv açmadan güncel belgeyi okur', async () => {
  let finish!: (value: object) => void;
  const pending = new Promise<object>(resolve => { finish = resolve; });
  const get = vi.fn().mockResolvedValueOnce({ documents: [], offices, buyer: company }).mockReturnValueOnce(pending);
  const post = vi.fn(async (path: string) => path === 'heartbeat' ? beat : { taxId: company.taxId, taxpayer: false });
  const api = { fiscal: { post, get } } as unknown as PosApi;
  const view = (open: boolean) => <FiscalBoundary api={api}><FiscalTools id="t" open={open}/></FiscalBoundary>;
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByText('ÖKC ve belge'));
  fireEvent.click(await screen.findByRole('button', { name: /Deneme Lokantası/ }));
  await screen.findByDisplayValue(company.title);
  expect(screen.getByRole('button', { name: 'e-Adisyon' })).toBeEnabled();
  rerender(view(false));
  expect(screen.queryByRole('button', { name: 'e-Arşiv' })).toBeNull();
  expect(screen.getByText('Yükleniyor…')).toBeInTheDocument();
  await act(async () => { finish({ documents: [doc], offices }); await pending; });
  expect(await screen.findByText(/D-1/)).toBeVisible();
  expect(screen.queryByLabelText('VKN / TCKN')).toBeNull();
  expect(post).not.toHaveBeenCalledWith('document/t', expect.anything());
});

it('açık adisyonun geç dönen gönderim hatası kapalı hesapta tekrar sunulmaz', async () => {
  let fail!: (error: Error) => void;
  const pending = new Promise<never>((_, reject) => { fail = reject; });
  const get = vi.fn().mockResolvedValue({ documents: [], offices });
  const post = vi.fn(async (path: string) => path === 'heartbeat' ? beat : pending);
  const api = { fiscal: { post, get } } as unknown as PosApi;
  const view = (open: boolean) => <FiscalBoundary api={api}><FiscalTools id="t" open={open}/></FiscalBoundary>;
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByText('ÖKC ve belge'));
  fireEvent.click(await screen.findByLabelText('Tek mali fiş'));
  expect(post).toHaveBeenCalledWith('action/t', expect.objectContaining({ action: 'OPTIONS' }));
  rerender(view(false));
  await act(async () => { fail(new ApiError(400, 'Eski ayar reddedildi')); await pending.catch(() => undefined); });
  expect(screen.queryByText('Yeniden dene')).toBeNull();
  expect(await screen.findByText('e-Arşiv')).toBeInTheDocument();
});

it('hesap tekrar açılırsa gecikmiş kapalı hesap yanıtı yeni e-Adisyon formunu değiştirmez', async () => {
  let finish!: (value: object) => void;
  const pending = new Promise<object>(resolve => { finish = resolve; });
  const get = vi.fn().mockResolvedValue({ documents: [], offices });
  const api = { fiscal: { post: async () => beat, get } } as unknown as PosApi;
  const view = (open: boolean) => <FiscalBoundary api={api}><FiscalTools id="t" open={open}/></FiscalBoundary>;
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByText('ÖKC ve belge'));
  await screen.findByText('e-Adisyon');
  get.mockReturnValueOnce(pending);
  rerender(view(false));
  expect(screen.getByText('Yükleniyor…')).toBeInTheDocument();
  rerender(view(true));
  await screen.findByText('e-Adisyon');
  await act(async () => { finish({ documents: [doc], offices, buyer: company }); await pending; });
  expect(get).toHaveBeenCalledTimes(3);
  expect(screen.queryByText(/D-1/)).toBeNull();
  expect(screen.queryByText(/Deneme Lokantası/)).toBeNull();
  expect(screen.getByText('e-Adisyon')).toBeVisible();
});
