import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { Report } from '../../pos/drawer/Report';
import type { Stats } from '../../pos/drawer/types';

const signedIn = { token: 'oturum', accountId: ACCOUNT_ID };
const range = { fromDay: '2024-02-26', toDay: '2024-03-01' };
function page(slug: string, filters: string[], over: object = {}, delayed = false) {
  const entry = { slug, filters, title:'Deneme raporu', description:'', group:'Deneme' };
  const result = { ...entry, range, columns:[{ key:'name',label:'Ad',kind:'text' }], rows:[{ name:'Örnek' }], ...over };
  return renderApp('/panel/satis-raporlari/' + slug + '?branchId=' + BRANCH_ID, {
    ...signedIn,
    routes: {
      ...signedInRoutes(ownerAccess()),
      'GET /sales-reports': [entry, { ...entry, slug: 'tables-none' }],
      'GET /sales-reports/options': { today: '2024-03-01', tables: [] },
      'GET /sales-reports/tables-none': { ...result, slug: 'tables-none' },
      'GET /sales-reports/tables-none/export': 'örnek',
      ['GET /sales-reports/' + slug]: delayed ? () => new Promise(() => {}) : result,
      ['GET /sales/' + ACCOUNT_ID]: () => new Promise(() => {}),
    },
  });
}

describe('A15 · satış raporları', () => {
  it('D·P12/03 tüketimde 366 gün sorgu ve dosya engeli', async () => {
    const { api } = renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=personel&bas=2024-01-01&bit=2024-12-31', {
      ...signedIn, routes: {
        ...signedInRoutes({ ...ownerAccess(), modules: { POS: true } }),
        'GET /me/branches': [{ id: BRANCH_ID, businessId: BUSINESS_ID, name:'Şube', businessName:'Deneme' }],
      },
    });
    expect(await screen.findByText(/en fazla 365 gün/)).toBeInTheDocument();
    expect(api.find('GET', '/pos-admin/reports/staff-consumption')).toHaveLength(0);
  });

  it.each([['D·R1/03','removed','2024-03-30','2024-03-31'],['D·R2/07','price-changes','2024-12-30','2024-12-31'],['D·R4/13','discounts','2024-12-30','2024-12-31']])('%s son gün geçerli', async (_, slug, last, over) => {
    page(slug,['range']);
    const button = await screen.findByText('Tarihi uygula');
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value:'2024-01-01' } });
    fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value:last } });
    expect(button).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value:over } });
    expect(button).toBeDisabled();
  });

  it.each([['D·R2/06','price-changes','Dönemi seçin','Değişikliği bulun'],['X-R15/27','items','Kalemleri daraltın','Gönderimi kontrol edin']])('%s sayfa rehberi', async (_, slug, first, second) => {
    page(slug,['range','q']);
    await userEvent.click(await screen.findByRole('button',{name:'Rehber · 1 dk'}));
    const step = await screen.findByRole('dialog',{name:first});
    await userEvent.click(within(step).getByRole('button',{name:'İleri'}));
    expect(await screen.findByRole('dialog',{name:second})).toBeInTheDocument();
  });

  it('D·R4/12 indirim özeti yüklenirken beş iskelet kart', async () => {
    page('discounts',[],{},true);
    expect((await screen.findByRole('group',{name:'İndirim kartları yükleniyor'})).children).toHaveLength(5);
  });

  it('D·R7/10 panelde ciro başlığından iki yönde sıralama', async () => {
    page('staff-matrix',[],{ columns:[{ key:'staff',label:'Personel',kind:'text' },{ key:'total',label:'Ciro',kind:'money' }],
      rows:[{ staff:'Bir',total:125 },{ staff:'İki',total:1500 }] });
    const table = within(await screen.findByRole('table',{name:'Deneme raporu'}));
    const header = table.getByRole('button',{name:/Ciro/});
    await userEvent.click(header);
    expect(table.getAllByRole('row')[1]).toHaveTextContent('İki');
    await userEvent.click(header);
    expect(table.getAllByRole('row')[1]).toHaveTextContent('Bir');
  });

  it('D·R7/10 terminalde personel özeti ve ayrıntısı bağımsız sıralanır', async () => {
    const staff = ['Bir','İki'].map((name,i) => ({name,percent:50,quantity:1,total:100 + i,receipts:1,items:1,average:100,perReceipt:1,treat:0,waste:0,discount:0}));
    render(<Report data={{ staff, staffDetail:staff, categories:[], operations:[], cards:[], timezone:'UTC', average:0,
      from:'2024-01-01T00:00:00Z',to:'2024-01-02T00:00:00Z' } as unknown as Stats}/>);
    await userEvent.click(screen.getByRole('button',{name:'Personel'}));
    const summary = within(screen.getByRole('table',{name:'Personel'}));
    const detail = within(screen.getByRole('table',{name:'Personel ayrıntısı'}));
    await userEvent.click(summary.getByRole('button',{name:/Tutar/}));
    expect(summary.getAllByRole('row')[1]).toHaveTextContent('İki');
    expect(detail.getAllByRole('row')[1]).toHaveTextContent('Bir');
    await userEvent.click(detail.getByRole('button',{name:/Ciro/}));
    expect(detail.getAllByRole('row')[1]).toHaveTextContent('İki');
    expect(staff[0].name).toBe('Bir');
  });

  it('X-R00/12–17 çift takvim, ay ve yıl seçimi, iki ok, iki uç dahil artık gün', async () => {
    const { api } = page('removed',['range']);
    await waitFor(() => expect(screen.getByLabelText('Başlangıç')).toHaveValue(range.fromDay));
    await userEvent.click(screen.getByText('Çift takvim'));
    const left = () => within(screen.getByRole('group',{name:'Şubat 2024'}));
    expect(screen.getByRole('group',{name:'Mart 2024'})).toBeInTheDocument();
    await userEvent.click(left().getByLabelText('Önceki ay'));
    await userEvent.click(within(screen.getByRole('group',{name:'Ocak 2024'})).getByLabelText('Sonraki ay'));
    await userEvent.selectOptions(left().getByLabelText('Yıl'),'2023');
    const old = within(screen.getByRole('group',{name:'Şubat 2023'}));
    await userEvent.selectOptions(old.getByLabelText('Ay'),'Aralık');
    expect(screen.getByRole('group',{name:'Ocak 2024'})).toBeInTheDocument();
    await userEvent.selectOptions(screen.getAllByLabelText('Yıl')[0],'2024');
    await userEvent.selectOptions(screen.getAllByLabelText('Ay')[0],'Şubat');
    await userEvent.click(screen.getByLabelText('2024-02-28'));
    await userEvent.click(screen.getByLabelText('2024-03-01'));
    expect(screen.getByText(/3 gün seçili/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('Tarihi uygula'));
    await waitFor(() => expect(api.find('GET','/sales-reports/removed').at(-1)?.query.get('from')).toBe('2024-02-28'));
  });

  it('X-R04/16,17 grafikte 201. seriyi aramak tablonun toplamını değiştirmez', async () => {
    const series = Array.from({length:201}, (_, i) => ({ name:'Seri '+(i+1),values:[i] }));
    page('matrix',[],{ chart:{kind:'number',labels:['Gün'],series},columns:[{key:'label',label:'Kategori',kind:'text'},{key:'total',label:'Adet',kind:'number'}],
      rows:[{label:'Örnek',total:123}],totals:{total:123} });
    const search = await screen.findByLabelText('Grafikte seri ara');
    fireEvent.change(search,{ target:{ value:'Seri 201' } });
    expect(screen.getByText(/1 \/ 201 seri/)).toBeInTheDocument();
    expect(screen.getByRole('img',{name:'Deneme raporu'})).toHaveTextContent('Seri 201');
    expect(screen.getByRole('table',{name:'Deneme raporu'})).toHaveTextContent('Toplam123');
  });

  it('X-R05/26 önceki güne göre artış ve azalış ayrı renk ve ok taşır', async () => {
    page('days-side',[],{ columns:['a','b','c'].map(k => ({key:'d_'+k,label:k,kind:'rowkind'})),
      rows:[{ section:'Kategori',d_a:100,d_b:200,d_c:150,_kind:'money' }] });
    const up = await screen.findByLabelText('Artış');
    const down = screen.getByLabelText('Azalış');
    expect(getComputedStyle(up.parentElement!).color).not.toBe(getComputedStyle(down.parentElement!).color);
  });

  it('X-R08/12,16,20,21,27 geçmişin günleri, kartları, durum rozeti ve yalnız gel-al sorgusu', async () => {
    const { api } = page('table-history',['range','table'],{ range:{fromDay:'2024-02-27',toDay:'2024-03-01'},
      cards:[{ key:'today',label:'Bugün',value:1,kind:'number' },{ key:'products',label:'Ürün sayısı',value:5,kind:'number' }],
      columns:[{key:'status',label:'Durum',kind:'text'}],rows:[{status:'Açık'}] });
    expect((await screen.findByText('Açık')).closest('.MuiChip-root')).toBeInTheDocument();
    expect(screen.getByRole('group',{name:'Özet'})).toHaveTextContent('Bugün');
    expect(screen.getByRole('group',{name:'Özet'})).toHaveTextContent('Ürün sayısı');
    expect(screen.getByLabelText('Başlangıç')).toHaveValue('2024-02-27');
    await userEvent.click(screen.getByRole('tab',{name:/Take Away/}));
    await waitFor(() => expect(api.find('GET','/sales-reports/tables-none').at(-1)?.query.get('orderType')).toBe('TAKEAWAY'));
    const q = Object.fromEntries(api.find('GET','/sales-reports/tables-none').at(-1)!.query);
    for (const [name,format] of [['CSV','csv'],['Excel','xlsx']]) {
      const button = screen.getByRole('button',{name});
      await waitFor(() => expect(button).toBeEnabled());
      await userEvent.click(button);
      await waitFor(() => expect(Object.fromEntries(api.find('GET','/sales-reports/tables-none/export').at(-1)!.query)).toEqual({...q,format}));
    }
  });

  it('masa geçmişi bütün zamanlar: masa seçilince açılır, tarih gönderilmez, dosyaya da gider; eski sunucuda yoktur', async () => {
    const user = userEvent.setup();
    const entry = { slug:'table-history', filters:['range','table'], title:'Masa geçmişi', description:'', group:'Salon', allTime:true };
    const routes = (row: object) => ({
      ...signedInRoutes(ownerAccess()),
      'GET /sales-reports': [row],
      'GET /sales-reports/options': { today:'2024-03-01', tables:[{ value:'m1', label:'Masa 1' }] },
      'GET /sales-reports/table-history': { ...entry, range:{ fromDay:'2022-05-01', toDay:'2024-03-01' }, columns:[{ key:'name',label:'Ad',kind:'text' }], rows:[{ name:'Örnek' }] },
      'GET /sales-reports/table-history/export': 'örnek',
    });
    const url = '/panel/satis-raporlari/table-history?from=2024-02-01&to=2024-03-01';
    const first = renderApp(url, { ...signedIn, routes: routes(entry) });
    expect(await screen.findByRole('checkbox',{name:'Bütün zamanlar (önce masa seçin)'})).toBeDisabled();
    first.unmount();
    const { api, unmount } = renderApp(url + '&table=m1', { ...signedIn, routes: routes(entry) });
    await user.click(await screen.findByRole('checkbox',{name:'Bütün zamanlar'}));
    await waitFor(() => expect(Object.fromEntries(api.find('GET','/sales-reports/table-history').at(-1)!.query)).toEqual({ table:'m1', allTime:'yes' }));
    expect(screen.queryByLabelText('Başlangıç')).toBeNull();
    const csv = screen.getByRole('button',{name:'CSV'});
    await waitFor(() => expect(csv).toBeEnabled());
    await user.click(csv);
    await waitFor(() => expect(Object.fromEntries(api.find('GET','/sales-reports/table-history/export').at(-1)!.query)).toEqual({ table:'m1', allTime:'yes', format:'csv' }));
    await user.click(screen.getByRole('checkbox',{name:'Bütün zamanlar'}));
    expect(await screen.findByLabelText('Başlangıç')).toBeInTheDocument();
    unmount();
    const { allTime: _, ...oldEntry } = entry;
    const old = renderApp(url + '&table=m1&allTime=yes', { ...signedIn, routes: routes(oldEntry) });
    expect(await screen.findByText('Örnek')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox',{name:/Bütün zamanlar/})).toBeNull();
    expect(old.api.find('GET','/sales-reports/table-history').every(c => !c.query.has('allTime'))).toBe(true);
  });

  it('X-R13/09–10 karşılaştırma alanları sunucunun iki gününü sırasıyla gösterir', async () => {
    page('day-compare',['day','day2'],{ columns:[{key:'a',label:'2024-02-23',kind:'rowkind'},{key:'b',label:'2024-03-01',kind:'rowkind'}],
      rows:[{a:125,b:150,_kind:'money'}] });
    await waitFor(() => expect(screen.getByLabelText('Gün')).toHaveValue('2024-02-23'));
    expect(screen.getByLabelText('Karşılaştırılan gün')).toHaveValue('2024-03-01');
  });

  it('X-R15/23–26 belirsiz gönderim ayrı süzülür, fişsiz taslakta göz yoktur', async () => {
    const { api } = page('items',[],{columns:[{key:'receipt',label:'Fiş no',kind:'text'},{key:'kitchen',label:'Mutfak',kind:'text'}],
      rows:[{receipt:'11',kitchen:'Gönderim bilgisi yok',deleted:true,_saleId:ACCOUNT_ID},{receipt:'Taslak 12',kitchen:'Mutfağa gönderilmeden silindi',deleted:true}]});
    expect((await screen.findByText('Mutfağa gönderilmeden silindi')).closest('.MuiChip-root')).toBeInTheDocument();
    expect(screen.getAllByRole('button',{name:/Adisyon ayrıntısı/})).toHaveLength(1);
    await userEvent.click(screen.getByRole('checkbox',{name:'Gönderim bilgisi yok'}));
    expect(api.find('GET','/sales-reports/items').at(-1)?.query.get('unknownKitchen')).toBe('yes');
    await userEvent.click(screen.getByRole('button',{name:/Adisyon ayrıntısı/}));
    await waitFor(() => expect(api.find('GET','/sales/'+ACCOUNT_ID)).toHaveLength(1));
  });
});
