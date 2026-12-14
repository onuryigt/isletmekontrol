import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../lib/posFloor';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const path = '/pos/areas/alan';
const layout = path + '/layout';
const table = { id:'bir',name:'Masa 1',shape:'RECT',x:0,y:0,w:1,h:1,rotation:0,seats:4,openTickets:0 };
async function salon() {
  const branch = { id: BRANCH_ID, name:'Şube', businessId: BUSINESS_ID, businessName:'Deneme' };
  const area = { id:'alan',name:'Teras',sortOrder:0,gridCols:5,gridRows:3,showPlan:true,colorRules:null,fixtures:[],
    layoutVersion:1,archived:false,updatedAt:'2024-01-02T09:00:00Z',tables:[table] };
  const { api } = renderApp('/panel/satis-ekrani/salon', { token:'oturum', accountId:ACCOUNT_ID, routes:{
    ...signedInRoutes({ ...ownerAccess(), permissions:{ ...ownerAccess().permissions, POS_MANAGE:'ACCOUNT', POS_SELL:'ACCOUNT' }, modules:{ POS:true } }),
    'GET /me/branches':[branch],
    'GET /pos/floor-plan':{ branch, defaultColorRules:DEFAULT_SETTINGS.colorRules, areas:[area] },
    ['PUT '+layout]:(r: FakeRequest) => ({ ...area,...r.body,layoutVersion:2 }),
    ['PATCH '+path]:(r: FakeRequest) => Object.assign(area, r.body),
  } });
  const grid = await screen.findByRole('grid');
  const cell = (x: number, y: number) => within(grid).getByRole('gridcell',{ name:`Hücre, sütun ${x}, satır ${y}` });
  const save = screen.getByRole('button',{name:'Kaydet'});
  return { api, grid, cell, save };
}

describe('A02 · bölüm ve kroki', () => {
  it('C·P3-03/23 bölüm rehberi listeden yerleştirme ve kayda gider', async () => {
    await salon();
    await userEvent.click(screen.getByText('Bölüm rehberi · 3 dk'));
    for (const name of ['Bölümün masaları','Masayı konumlandırın','Aksesuar yerleştirin','Krokiyi yayınlayın']) {
      const step = await screen.findByRole('dialog',{name});
      await userEvent.click(within(step).getByRole('button',{name:name === 'Krokiyi yayınlayın' ? 'Bitir' : 'İleri'}));
    }
  });

  it('C·P3-04/03,15,16 boş hücreler okla okunur, aksesuar iptal edilirse geçmiş değişmez', async () => {
    const { cell,grid,save,api } = await salon();
    await userEvent.click(screen.getByLabelText('Hücre seçerek yerleştir'));
    const fixture = screen.getByRole('button',{name:'Şemsiye ekle'});
    await userEvent.click(fixture);
    expect(save).toBeDisabled();
    expect(within(grid).queryByRole('gridcell',{name:/Şemsiye/})).toBeNull();
    await userEvent.click(screen.getByText('Yerleştirmeyi iptal et'));
    expect(screen.getByLabelText('Geri al')).toBeDisabled();
    await userEvent.click(fixture);
    fireEvent.focus(cell(2,1));
    fireEvent.keyDown(cell(2,1), {key:'ArrowDown'});
    await userEvent.keyboard('{ArrowRight}');
    expect(cell(3,2)).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(within(grid).getByRole('gridcell',{name:/Şemsiye, 3. sütun 2. satır/})).toBeInTheDocument();
    await userEvent.click(save);
    await waitFor(() => expect(api.find('PUT',layout)[0].body.fixtures[0]).toMatchObject({kind:'UMBRELLA',x:2,y:1}));
  });

  it('C·P3-04/17,18 masayı arşivlemeden bekletir, hücre listesinden aynı kimlikle bağlar, geri alır', async () => {
    const { api, grid,cell,save } = await salon();
    fireEvent.focus(within(grid).getByRole('gridcell',{name:/^Masa 1,/}));
    await userEvent.click(await screen.findByText('Masayı beklemeye al'));
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByRole('button',{name:'Masa 1 yerleştir'}));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByText('Yerleşmemiş masalar (1)')).toBeInTheDocument();
    await userEvent.click(cell(4,2));
    await userEvent.click(screen.getByRole('combobox',{name:/Hücreye masa bağla/}));
    await userEvent.click(await screen.findByRole('option',{name:'Masa 1'}));
    expect(save).toBeEnabled();
    await userEvent.click(screen.getByLabelText('Geri al'));
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByLabelText('Yinele'));
    await userEvent.click(save);
    await waitFor(() => expect(api.find('PUT',layout)[0].body.tables).toEqual([expect.objectContaining({id:'bir',x:3,y:1})]));
  });

  it('C·P3-04/16,18 yeni bekleyen masayı çiple yerleştirir, Escape ve vazgeç sunucuya yazmaz', async () => {
    const { cell,save,api } = await salon();
    await userEvent.click(screen.getByText('Bekleyen masa ekle'));
    const chip = screen.getByRole('button',{name:'Masa 2 yerleştir'});
    await userEvent.click(chip);
    fireEvent.keyDown(chip,{key:'Escape'});
    expect(screen.queryByText('Yerleştirmeyi iptal et')).toBeNull();
    await userEvent.click(chip);
    await userEvent.click(cell(2,3));
    expect(save).toBeEnabled();
    await userEvent.click(screen.getByText('Vazgeç'));
    expect(save).toBeDisabled();
    expect(api.find('PUT',layout)).toHaveLength(0);
  });

  it('C·P3-04/17 hücre listesinde yerleşmiş masanın seçimi kopya üretmez', async () => {
    const { cell,save,api } = await salon();
    await userEvent.click(cell(3,2));
    await userEvent.click(screen.getByRole('combobox',{name:/Hücreye masa bağla/}));
    await userEvent.click(await screen.findByRole('option',{name:/Masa 1 · sütun 1, satır 1/}));
    await userEvent.click(save);
    await waitFor(() => expect(api.find('PUT',layout)[0].body.tables).toEqual([expect.objectContaining({id:'bir',x:2,y:1})]));
  });

  it('C·P3-04/36 üst çubuk bölümün aynı kroki ayarını kaydeder', async () => {
    const { api } = await salon();
    await userEvent.click(screen.getByLabelText('POS’ta tasarım modu'));
    await waitFor(() => expect(api.find('PATCH',path)[0].body).toEqual({showPlan:false}));
  });
});
