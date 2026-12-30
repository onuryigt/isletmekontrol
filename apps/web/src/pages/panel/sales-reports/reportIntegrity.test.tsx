import { ThemeProvider } from '@mui/material/styles';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { makeTheme } from '../../../theme';
import { datePresets, reportQs, type SalesReport } from '../../../lib/salesReports';
import { ReportComparison, ReportSelection } from './ReportComparison';

const signedIn = { token: 'oturum', accountId: ACCOUNT_ID };
const from = '2026-01-02';
const qs = 'from=' + from + '&to=2026-01-05&branchId=' + BRANCH_ID;
function page(slug: string, filters: string[], over: Partial<SalesReport> = {}) {
  const entry = { slug, filters, title:'Deneme raporu', description:'', group:'Deneme' };
  return renderApp('/panel/satis-raporlari/'+slug+'?'+qs, {
    ...signedIn,
    routes: {
      ...signedInRoutes(ownerAccess()),
      'GET /sales-reports': [entry],
      'GET /sales-reports/options': { categories:['Alt','Başka'], platforms:['Deneme'], methods:[],optionGroups:[{value:BRANCH_ID,label:'Sıcaklık'}] },
      'GET /sales-reports/ledger/export': 'dosya',
      'GET /sales-reports/items/export': 'dosya',
      ['GET /sales-reports/'+slug]: { ...entry, columns:[{key:'name',label:'Ad',kind:'text'}], rows:[{name:'Deneme'}], ...over },
    },
  });
}

describe('E14 rapor denetimleri', () => {
  it('D·S2/08–09 ve X-R16/09–10 aynı şube ve aralıkla açık adisyonlar ve iki dosya', async () => {
    const {api} = page('ledger',['range']);
    expect(await screen.findByRole('link',{name:'Açık adisyonlar'})).toHaveAttribute('href','/panel/satis-raporlari/open-checks?'+qs);
    expect(screen.getByText(/92 iş günü/)).toBeInTheDocument();
    for (const [name,slug] of [['Günlük rapor XLSX','ledger'],['Kalem listesi XLSX','items']]) {
      await userEvent.click(screen.getByRole('button',{name}));
      await waitFor(() => expect(api.find('GET','/sales-reports/'+slug+'/export')[0].query.toString()).toBe('format=xlsx&'+qs));
    }
  });

  it('fiş dökümünde 92 günü aşan hazır dönem sunulmaz', async () => {
    page('ledger-receipts',['range']);
    expect(await screen.findByText('Son 3 ay')).toBeInTheDocument();
    for (const name of ['Son 6 ay','Son 1 yıl','Son 2 yıl','Geçen yıl']) expect(screen.queryByText(name)).toBeNull();
    expect(screen.queryByText(/En fazla 366 gün/)).toBeNull();
  });

  it('X-R00/09–11,18–19,22–23 kayan dönemler, uygula ve temizle', async () => {
    const presets = datePresets(new Date(2024,2,31,12));
    expect(presets.filter(p => /^m\d/.test(p.key)).map(p => p.from)).toEqual(['2024-02-01','2024-01-01','2023-10-01','2023-04-01','2022-04-01']);
    const {api} = page('sell-counts',['range','channel']);
    await screen.findByText('Son 2 yıl');
    fireEvent.change(screen.getByLabelText('Başlangıç'),{target:{value:'2026-01-01'}});
    const last = () => api.find('GET','/sales-reports/sell-counts').at(-1)!.query;
    expect(last().get('from')).toBe(from);
    await userEvent.click(screen.getByText('Tarihi uygula'));
    await waitFor(() => expect(last().get('from')).toBe('2026-01-01'));
    await userEvent.click(screen.getByText('Tarihi temizle'));
    await waitFor(() => expect(last().has('from')).toBe(false));
  });

  it.each([
    ['option-sales', '2025-12-30', '2025-12-31'],
    ['product-options', '2025-12-30', '2025-12-31'],
    ['set-components', '2025-12-30', '2025-12-31'],
    ['option-groups', '2025-12-30', '2025-12-31'],
    ['sell-counts', '2025-12-31', '2026-01-01'],
    ['items', '2024-12-31', '2025-01-01'],
  ])('%s için son geçerli gün uygulanır, bir gün fazlası engellenir', async (slug, end, over) => {
    const { api } = page(slug, ['range']);
    const apply = await screen.findByText('Tarihi uygula');
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2024-01-01' } });
    fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value: over } });
    expect(apply).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value: end } });
    expect(apply).toBeEnabled();
    await userEvent.click(apply);
    await waitFor(() => expect(api.find('GET', '/sales-reports/' + slug).at(-1)!.query.get('to')).toBe(end));
  });

  it('kırılım seçilmediyse sunucunun kullandığı görünür; gün seçilince adrese yazılır ve sınır daralır', async () => {
    const { api } = page('matrix', ['range', 'dim', 'bucket'], { bucket: 'month', range: { fromDay: '2025-01-01', toDay: '2026-01-05' } });
    const pick = await screen.findByRole('combobox', { name: 'Sütunlar' });
    await waitFor(() => expect(pick).toHaveTextContent('Ay'));
    const apply = screen.getByText('Tarihi uygula');
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2023-01-01' } });
    expect(apply).toBeEnabled();
    await userEvent.click(pick);
    await userEvent.click(await screen.findByRole('option', { name: 'Gün' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/matrix').at(-1)!.query.get('bucket')).toBe('day'));
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2023-01-01' } });
    expect(apply).toBeDisabled();
  });

  it.each(['covers', 'matrix'])('%s günlük görünümde iki yıla açılır', async (slug) => {
    page(slug, ['range', 'dim', 'bucket'], { bucket: 'month', range: { fromDay: '2025-01-01', toDay: '2026-01-05' } });
    if (slug === 'matrix') {
      await userEvent.click(await screen.findByRole('combobox', { name: 'Satırlar' }));
      await userEvent.click(await screen.findByRole('option', { name: 'Ödeme tipi' }));
    }
    await userEvent.click(await screen.findByRole('combobox', { name: 'Sütunlar' }));
    await userEvent.click(await screen.findByRole('option', { name: slug === 'matrix' ? 'Gün' : 'Günlük' }));
    const apply = await screen.findByText('Tarihi uygula');
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2024-01-06' } });
    expect(apply).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2024-01-05' } });
    expect(apply).toBeDisabled();
  });

  it('kırılımı yazmayan eski sunucuda gün ve 92 gün sınırı kalır; masa raporu iki yıla açılır', async () => {
    const old = page('matrix', ['range', 'bucket']);
    expect(await screen.findByRole('combobox', { name: 'Sütunlar' })).toHaveTextContent('Gün');
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2025-01-01' } });
    expect(screen.getByText('Tarihi uygula')).toBeDisabled();
    old.unmount();
    page('tables', ['range']);
    const apply = await screen.findByText('Tarihi uygula');
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2024-01-06' } });
    expect(apply).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2024-01-05' } });
    expect(apply).toBeDisabled();
  });

  it('X-R01/17–19,26–27,30 POS ve Paket, platform ve çalışan süzgeçleri', async () => {
    const {api} = page('sell-counts',['channel']);
    const last = () => api.find('GET','/sales-reports/sell-counts').at(-1)!.query;
    await userEvent.click(await screen.findByRole('tab',{name:'POS'}));
    expect(last().get('segment')).toBe('pos');
    await userEvent.click(screen.getByLabelText('Paket satışlarını dahil et'));
    expect(last().has('segment')).toBe(false);
    await userEvent.click(screen.getByRole('tab',{name:'Paket'}));
    await userEvent.click(screen.getByLabelText('Platform'));
    await userEvent.click(await screen.findByRole('option',{name:'Deneme'}));
    await userEvent.click(screen.getByLabelText('Çalışan satışlarını hariç tut'));
    await userEvent.click(screen.getByLabelText('Silinmiş ürünleri göster'));
    expect(Object.fromEntries(last())).toMatchObject({segment:'delivery',platform:'Deneme',excludeStaff:'yes',deleted:'yes'});
  });

  it('X-R15/18–25 bağımsız süzgeçler ve gönderilmeden silinen kalem rozeti', async () => {
    const {api} = page('items',[],{columns:[{key:'kitchen',label:'Mutfak',kind:'text'}],rows:[{kitchen:'Mutfağa gönderilmeden silindi',deleted:true}]});
    expect(await screen.findByText('Mutfağa gönderilmeden silindi')).toBeInTheDocument();
    for (const [label,value] of [['Masaya eklenmedi','Evet'],['Onaylandı','Hayır']]) {
      await userEvent.click(screen.getByLabelText(label));
      await userEvent.click(await screen.findByRole('option',{name:value}));
    }
    expect(Object.fromEntries(api.find('GET','/sales-reports/items').at(-1)!.query)).toMatchObject({unposted:'yes',approved:'no'});
    expect(reportQs({treated:'yes',deleted:'yes',waste:'no',discounted:'no'})).toBe('treated=yes&discounted=no&deleted=yes&waste=no');
  });

  it('X-R02/06–09 ve X-R04/15 günlük sayfa, adetle tutar ve yedi günlük kısayol', async () => {
    const {api} = page('matrix',['minQty'],{columns:[{key:'b_2026-01-05',kind:'money',label:'5 Ocak'}],rows:[{'b_2026-01-05':500,'pair_b_2026-01-05':2}]});
    const table = await screen.findByRole('table',{name:'Deneme raporu'});
    expect(table).toHaveTextContent('₺5,002');
    await userEvent.click(screen.getByRole('tab',{name:'5 Ocak'}));
    await userEvent.click(screen.getByText('7 günlük ürün tablosu'));
    expect(Object.fromEntries(api.find('GET','/sales-reports/matrix').at(-1)!.query)).toMatchObject({from:'2025-12-30',to:'2026-01-05',dim:'product',bucket:'day',weekly:'yes'});
  });

  it('X-R04 çoklu kategoriyle adet seçilir, son kategori kaldırılınca veya ödeme tipine geçince temizlenir', async () => {
    const { api } = page('matrix', ['dim', 'measure', 'category']);
    const last = () => api.find('GET', '/sales-reports/matrix').at(-1)!.query;
    const select = async () => {
      await userEvent.click(await screen.findByText('Kategoriler · Tümü'));
      await userEvent.click(await screen.findByLabelText('Alt'));
      await userEvent.click(screen.getByText('Tamam'));
      await userEvent.click(screen.getByLabelText('Ölçü'));
      await userEvent.click(await screen.findByRole('option', { name: 'Adet' }));
      await waitFor(() => expect(Object.fromEntries(last())).toMatchObject({ categories: 'Alt', measure: 'quantity' }));
    };
    await select();
    await userEvent.click(screen.getByText(/^Kategoriler · 1/));
    await userEvent.click(screen.getByText('Temizle'));
    await userEvent.click(screen.getByText('Tamam'));
    await waitFor(() => expect(last().has('measure')).toBe(false));
    await select();
    await userEvent.click(screen.getByLabelText('Satırlar'));
    await userEvent.click(await screen.findByRole('option', { name: 'Ödeme tipi' }));
    await waitFor(() => expect(last().get('dim')).toBe('payment'));
    expect(last().has('categories')).toBe(false);
    expect(last().has('measure')).toBe(false);
  });

  it.each(['light', 'dark'] as const)('grafiğin zemini, metni, kılavuzu ve karşılaştırma renkleri SVG içinde saklanır (%s)', mode => {
    const theme = makeTheme(mode);
    const ds = theme.palette.ds;
    render(<ThemeProvider theme={theme}>
      <ReportComparison title="Satış" kind="number" labels={['A']} series={[{ name: 'Bu dönem', values: [2] }, { name: 'Önceki', values: [1] }, { name: 'Diğer', values: [3] }]}/>
    </ThemeProvider>);
    const svg = screen.getByRole('img', { name: 'Satış' });
    expect(svg).toHaveStyle({ backgroundColor: ds.surface });
    expect(svg).toHaveAttribute('fill', ds.ink);
    expect(svg.querySelector('line')).toHaveAttribute('stroke', ds.line);
    const colors = [...svg.querySelectorAll('g[fill]')].map(g => g.getAttribute('fill'));
    expect(colors.slice(0, 2)).toEqual([ds.series1, ds.series0]);
    expect(new Set(colors).size).toBe(3);
    expect([...svg.querySelectorAll('tspan')].map(t => t.getAttribute('fill'))).toEqual(colors);
  });

  it('X-R03/08–11, X-R04/07–09,16–17, X-R06/04–07 ve X-R11/01–05 çoklu seri, iki eksen, çizgi ve dosya', async () => {
    render(<ReportComparison title="Dağılım" kind="number" labels={['A','B']} series={[{name:'Adet',values:[1,2]},{name:'Ciro',axis:'right',values:[-10,300]}]}/>);
    const svg = screen.getByRole('img',{name:'Dağılım'});
    expect(svg.querySelectorAll('rect')).toHaveLength(4);
    expect(svg).toHaveTextContent('Ciro · sağ');
    await userEvent.click(screen.getByText('Çizgi'));
    expect(svg.querySelectorAll('polyline')).toHaveLength(2);
    await userEvent.click(screen.getByText('SVG'));
    await userEvent.click(screen.getByText('Çubuk'));
    expect(svg.querySelectorAll('rect')).toHaveLength(4);
  });

  it.each(['Kategoriler','Ödeme yöntemleri','Entegrasyonlar'])('X-R04/10–14, X-R10/09, X-R12/06–11 %s seçimi', async title => {
    const change = vi.fn();
    render(<ReportSelection title={title} options={['Alt','Başka']} parents={[{name:'Alt',parent:'Üst'}]} value="" onChange={change}/>);
    await userEvent.click(screen.getByText(title+' · Tümü'));
    await userEvent.type(screen.getByLabelText(title+' ara'),'Üst');
    await userEvent.click(screen.getByText('Tümünü seç'));
    expect(screen.getByLabelText('Alt')).toBeChecked();
    await userEvent.click(screen.getByText('Temizle'));
    await userEvent.click(screen.getByLabelText('Üst'));
    await userEvent.click(screen.getByText('Tamam'));
    expect(change).toHaveBeenCalledWith('Alt');
    await userEvent.click(screen.getByText(title+' · Tümü'));
    await userEvent.click(screen.getByText('Kapat'));
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('D·R6/06 X-R08/09–11,17–18 bölüm cirosu ve açma kapama', async () => {
    page('tables',[],{rows:[{name:'M1',section:'İç',net:300},{name:'M2',section:'İç',net:450}]});
    const group = (await screen.findByText(/İç · ₺7,50/)).closest('details')!;
    await userEvent.click(screen.getByText('Tüm bölümleri kapat'));
    expect(document.querySelector('details')?.open).toBe(false);
    await userEvent.click(screen.getByText('Tüm bölümleri aç'));
    expect(document.querySelector('details')?.open).toBe(true);
    expect(group).toHaveTextContent('M1');
  });

  it('B·R267/11–12 seçilebilir grupları tek tıkla işaretler', async () => {
    const {api} = page('option-sales',['optionGroups']);
    await userEvent.click(await screen.findByText('Tümünü seç'));
    await userEvent.click(screen.getByText('Kapat'));
    expect(api.find('GET','/sales-reports/option-sales').at(-1)!.query.get('optionGroups')).toBe(BRANCH_ID);
  });

  it('X-R05/09,23–24 seçili günler temizlenince önceki tablo kalkar', async () => {
    const {api} = page('days-side',['days']);
    await userEvent.click(await screen.findByLabelText('Arşivli kategorileri göster'));
    expect(api.find('GET','/sales-reports/days-side').at(-1)!.query.get('archived')).toBe('no');
    await userEvent.click(screen.getByText('Son 4 aynı gün'));
    await userEvent.click(screen.getByText('Günleri temizle'));
    expect(screen.getByText(/Karşılaştırmak için gün seçin/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('X-R09/08, X-R10/07–08 personel hücresinde pay ve menü süzgeci', async () => {
    const {api} = page('staff-matrix',[],{columns:[{key:'c_0',kind:'number',label:'Alt'}],rows:[{c_0:2,share_c_0:50}]});
    expect(await screen.findByText('%50,0')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Menü satışlarını dahil et'));
    expect(api.find('GET','/sales-reports/staff-matrix').at(-1)!.query.get('includeBundle')).toBe('no');
  });

  it('X-R13/07 aynı saate kadar anahtarı süreyi ekler ve kaldırır', async () => {
    const {api} = page('day-compare',['until']);
    await userEvent.click(await screen.findByLabelText('Aynı saate kadar'));
    expect(api.find('GET','/sales-reports/day-compare').at(-1)!.query.get('until')).toMatch(/^\d\d:\d\d$/);
    await userEvent.click(screen.getByLabelText('Aynı saate kadar'));
    expect(api.find('GET','/sales-reports/day-compare').at(-1)!.query.has('until')).toBe(false);
  });

  it('D·R3/06–07 ikram ve personel arasında dönem ve şube taşınır', async () => {
    page('treats',[]);
    expect(await screen.findByRole('link',{name:'Personel tüketimi'})).toHaveAttribute('href','/panel/satis-ekrani/odeme-raporlari?sekme=personel&bas=2026-01-02&bit=2026-01-05&sube='+BRANCH_ID);
  });

  it('X-L06/09–13 izinli e-postada arama, doğrulama, kampanya ve izin sütunları', async () => {
    const access = ownerAccess();
    const path = '/pos-admin/reports/loyalty-cards';
    const {api} = renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=sadakat-kartlari',{
      ...signedIn, routes:{
        ...signedInRoutes({...access, modules:{...access.modules,POS:true,LOYALTY:true}}),
        'GET /me/branches':[{id:BRANCH_ID,businessId:BUSINESS_ID,name:'Şube',businessName:'Deneme'}],
        ['GET '+path]:{rows:[{id:'1',customer:'Deneme',email:'kart@example.invalid',verified:'yes',campaign:'yes'},{id:'2',customer:'Başka',verified:'unknown',campaign:'unknown'}]},
      },
    });
    const table = await screen.findByRole('table',{name:'Sadakat kartları'});
    for (const label of ['İzin','E-posta','kart@example.invalid','Bilgi yok']) expect(table).toHaveTextContent(label);
    for (const label of ['E-posta doğrulaması','Kampanya izni']) {
      await userEvent.click(screen.getByLabelText(label));
      await userEvent.click(screen.getByRole('option',{name:'Evet'}));
    }
    fireEvent.change(screen.getByLabelText('Ad, kart veya izinli e-posta'),{target:{value:'kart@'}});
    await waitFor(() => expect(Object.fromEntries(api.find('GET',path).at(-1)!.query)).toMatchObject({q:'kart@',verified:'yes',campaign:'yes'}));
  });

  it('X-L05/08–12 sadakat hareketlerinin durumu ve telefon araması', async () => {
    const access = ownerAccess();
    const path = '/pos-admin/reports/loyalty-activity';
    const {api} = renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=sadakat-hareketleri&bas=2026-01-02&bit=2026-01-05',{
      ...signedIn, routes:{
        ...signedInRoutes({...access, modules:{...access.modules,POS:true,LOYALTY:true}}),
        'GET /me/branches':[{id:BRANCH_ID,businessId:BUSINESS_ID,name:'Şube',businessName:'Deneme'}],
        ['GET '+path]:{rows:[{id:'1',customer:'Deneme',status:'FAILED',kind:'Kullanım'},{id:'2',customer:'Deneme',status:'PENDING',kind:'Kullanım'}]},
      },
    });
    const table = await screen.findByRole('table',{name:'Sadakat hareketleri'});
    expect(table).toHaveTextContent('Beklemede');
    expect(table).toHaveTextContent('Reddedildi');
    await userEvent.click(screen.getByLabelText('Hareket durumu'));
    await userEvent.click(screen.getByRole('option',{name:'Reddedildi'}));
    for (const q of ['Deneme','0000']) {
      fireEvent.change(screen.getByLabelText('Müşteri adı veya telefon'),{target:{value:q}});
      await waitFor(() => expect(api.find('GET',path).at(-1)!.query.get('q')).toBe(q));
      expect(api.find('GET',path).at(-1)!.query.get('status')).toBe('FAILED');
    }
  });

  it('D·P13 ve X-L04/01–08 personel puanından ayrı sadakat defterinde arama ve fiş bağlantısı', async () => {
    const access = ownerAccess();
    const path = '/pos-admin/reports/loyalty-tickets';
    const {api} = renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=sadakat-adisyonlari&bas=2026-01-02&bit=2026-01-05',{
      ...signedIn, routes:{
        ...signedInRoutes({...access, modules:{...access.modules,POS:true}}),
        'GET /me/branches':[{id:BRANCH_ID,businessId:BUSINESS_ID,name:'Şube',businessName:'Deneme'}],
        ['GET '+path]:{rows:[{id:'t',ticketNumber:14,saleId:'f',createdAt:'2026-01-03T12:00:00Z',customer:'Kart sahibi',mode:'Puan',discount:150,refunded:50,amount:380}],totals:{amount:380,discount:150,netDiscount:100}},
      },
    });
    const table = await screen.findByRole('table',{name:'Sadakat adisyonları'});
    expect(screen.getByRole('tab',{name:'Personel puanıyla satışlar'})).toBeInTheDocument();
    for (const text of ['#14','Kart sahibi','Tarih','Puan','₺1,50','₺3,80']) expect(table).toHaveTextContent(text);
    expect(within(table).getByText('Fişi aç')).toHaveAttribute('href','/panel/fisler?fis=f');
    fireEvent.change(screen.getByLabelText('Müşteri veya adisyon no'),{target:{value:'Kart sahibi'}});
    await waitFor(() => expect(api.find('GET',path).at(-1)!.query.get('q')).toBe('Kart sahibi'));
  });
});

it('kanal satırında ve toplamda eksik oranı sıfır komisyondan ayırır', async () => {
  const missing = { commission: null, after: null, commissionMissing: 1 };
  page('channels', [], {
    columns: [{ key: 'label', kind: 'text', label: 'Kanal' }, { key: 'commission', kind: 'money', label: 'Komisyon' }, { key: 'after', kind: 'money', label: 'Kalan' }],
    rows: [{ label: 'Birinci', ...missing }, { label: 'İkinci', commission: 0, after: 300 }],
    totals: missing,
  });
  expect(await screen.findAllByText('Komisyon oranı girilmedi')).toHaveLength(4);
  expect(screen.getByText('İkinci').closest('tr')).toHaveTextContent('0,00');
});

it('ürün maliyeti isteğe bağlıdır, eksik reçeteyi doğru işletmeye bağlar ve filtreleri korur', async () => {
  const { api } = page('sell-counts', ['range','channel'], { costInfo: {
    state: 'OK', text: 'İki kalemden biri hesaplandı', coveredLines: 1, totalLines: 2,
    uncoveredRevenue: 12550, missingCount: 1, missing: [{
      name: 'Çay & Bal', businessId: BUSINESS_ID, productKey: null, reason: 'NO_RECIPE',
      revenue: 12550, ingredients: [], link: '/panel/stok/receteler',
    }],
  } });
  const last = () => api.find('GET','/sales-reports/sell-counts').at(-1)!.query;
  const toggle = await screen.findByRole('checkbox', { name: 'Maliyet ve kâr' });
  expect(last().has('cost')).toBe(false);
  expect(screen.queryByText('İki kalemden biri hesaplandı')).toBeNull();
  await userEvent.click(toggle);
  await waitFor(() => expect(last().get('cost')).toBe('yes'));
  expect(last().get('branchId')).toBe(BRANCH_ID);
  expect(last().get('from')).toBe(from);
  expect(await screen.findByText(/Kâr hesabına yalnızca/)).toBeVisible();
  await userEvent.click(screen.getByText(/Eksik ürünleri incele/));
  const recipe = await screen.findByRole('link', { name:'Reçeteye git' });
  const url = new URL((recipe as HTMLAnchorElement).href);
  expect(url.searchParams.get('isletme')).toBe(BUSINESS_ID);
  expect(url.searchParams.get('ara')).toBe('Çay & Bal');
  await userEvent.click(screen.getByRole('checkbox', { name:'Maliyet ve kâr' }));
  await waitFor(() => expect(last().has('cost')).toBe(false));
  expect(screen.queryByText(/Kâr hesabına yalnızca/)).toBeNull();
});

it('ürün maliyeti İngilizcede ağırlıklı ortalamayı son alış fiyatı olarak göstermez', async () => {
  const entry = { slug: 'sell-counts', filters: ['range','channel'], title:'Products', description:'', group:'Sales' };
  renderApp('/panel/satis-raporlari/sell-counts?' + qs + '&cost=yes', {
    ...signedIn, routes: {
      ...signedInRoutes({ ...ownerAccess(), language:'en' }),
      'GET /sales-reports': [entry],
      'GET /sales-reports/options': { categories:[], platforms:[], methods:[] },
      'GET /sales-reports/sell-counts': {
        ...entry, columns:[{key:'name',label:'Name',kind:'text'}], rows:[{name:'Coffee'}],
        costInfo:{state:'OK', method:'AVERAGE', byBranch:true, fallbackIngredients:3, text:'Şube ortalaması', coveredLines:2,
          totalLines:2, uncoveredRevenue:0, missingCount:0, missing:[]},
      },
    },
  });
  expect(await screen.findByText(/weighted average.*branch's own purchases.*Ingredients without an average: 3.*2\/2/i)).toBeVisible();
  expect(screen.queryByText(/Last purchase price/i)).toBeNull();
});
