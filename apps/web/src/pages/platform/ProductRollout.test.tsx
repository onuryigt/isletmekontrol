import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { ProductRollout } from './ProductRollout';

const api = vi.hoisted(()=>({get:vi.fn(),post:vi.fn()}));
vi.mock('./platformApi',()=>({usePlatform:()=>api}));

const path='/platform/product-rollout/QR_MENU';
const account={id:'firma-1',name:'Örnek Firma',branch_count:2};
const item={key:'QR_MENU',label:'QR menü',kind:'integration' as const,category:'Menü',description:'Standart açıklama',
  version:'1.0.0',status:'available' as const,requires:['POS'],monthlyKurus:null,open:true};
const branch={branchId:'sube-1',name:'Merkez',eligible:true,revision:3,activeRevision:1,previousRevision:0,
  description:'İlk metin',previousDescription:'Eski açıklama',updatedAt:null};
const branchB={...branch,branchId:'sube-2',name:'Sahil',eligible:false};
const status={key:item.key,publishedRevision:2,description:'Yeni metin',ready:true,items:[branch,branchB],history:[]};
const reason='Pilot şubede açıklama güncellemesi';
const button=(name:string)=>screen.getByRole('button',{name});
const edit=(field:string,value:string)=>fireEvent.change(screen.getByLabelText(field),{target:{value}});
const buttons=(name='Merkez')=>within(screen.getByRole('region',{name}));
beforeEach(()=>vi.resetAllMocks());

async function load(result:unknown=status) {
  api.get.mockResolvedValueOnce({items:[account],total:1}).mockResolvedValueOnce(result);
  render(<ProductRollout item={item} disabled={false} publishedRevision={2}/>);
  expect(api.get).not.toHaveBeenCalled();
  fireEvent.click(button('Şube dağıtımı'));
  fireEvent.click(await screen.findByRole('button',{name:'Örnek Firma şubelerini aç'}));
  await screen.findByRole('region',{name:'Merkez'});
  expect(api.get).toHaveBeenLastCalledWith(path+'?accountId=firma-1');
}
it('onaysız üründe veya kilitli stüdyoda hesapları yüklemez',()=>{
  const view=render(<ProductRollout item={item} disabled={false} publishedRevision={null}/>);
  expect(button('Şube dağıtımı')).toBeDisabled();
  view.rerender(<ProductRollout item={item} disabled publishedRevision={2}/>);
  expect(button('Şube dağıtımı')).toBeDisabled();
  expect(api.get).not.toHaveBeenCalled();
});
it('tek şubeyi seçer, açıklama ve gerekçe sonrası bir kez uygular, geçmişi gösterir',async()=>{
  await load();
  expect(buttons('Sahil').getByRole('button',{name:'Onaylı metni uygula'})).toBeDisabled();
  edit('Şube ara','Merkez');
  expect(screen.queryByRole('region',{name:'Sahil'})).toBeNull();
  fireEvent.click(button('Onaylı metni uygula'));
  expect(screen.getByText('İlk metin')).toBeVisible();
  expect(screen.getByText('Yeni metin')).toBeVisible();
  const confirm=button('Değişikliği onayla');
  edit('Dağıtım gerekçesi','Kısa');
  expect(confirm).toBeDisabled();
  expect(api.post).not.toHaveBeenCalled();
  edit('Dağıtım gerekçesi',reason);
  api.post.mockResolvedValueOnce({...status,items:[{...branch,revision:4,activeRevision:2,description:status.description},branchB],
    history:[{branchId:branch.branchId,activeRevision:2,reason,actor:'Yönetici',action:'activate',createdAt:'2026-12-01T12:00:00Z',revision:4}]});
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await screen.findByText(/Merkez için market açıklaması güncellendi/);
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith(path,{action:'activate',accountId:account.id,branchId:branch.branchId,revision:3,publishedRevision:2,reason});
  expect(button('Onaylı metni uygula')).toBeDisabled();
  fireEvent.click(button('Dağıtım geçmişi'));
  expect(screen.getByText(/Pilot şubede/)).toBeVisible();
});
it('önceki sürüm sıfır olsa da önizler, vazgeçince hiçbir değişiklik yapmaz',async()=>{
  await load({...status,ready:false});
  expect(buttons().getByRole('button',{name:'Onaylı metni uygula'})).toBeDisabled();
  fireEvent.click(buttons().getByRole('button',{name:'Önceki metne dön'}));
  expect(screen.getByText('Eski açıklama')).toBeVisible();
  fireEvent.click(button('Vazgeç'));
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(buttons().getByRole('button',{name:'Önceki metne dön'}));
  api.post.mockResolvedValueOnce({...status,items:[{...branch,activeRevision:0,revision:4}]});
  edit('Dağıtım gerekçesi',reason);
  fireEvent.click(button('Değişikliği onayla'));
  await screen.findByText(/Sürüm 0 kullanılıyor/);
  expect(api.post).toHaveBeenCalledWith(path,expect.objectContaining({action:'rollback',branchId:'sube-1',publishedRevision:2}));
});
it('kapalı şube için yalnız katalog metnine dönüşe izin verir, çakışmada yenilemeden tekrar göndermez',async()=>{
  await load();
  expect(buttons('Sahil').getByRole('button',{name:'Önceki metne dön'})).toBeDisabled();
  fireEvent.click(buttons('Sahil').getByRole('button',{name:'Katalog metnine dön'}));
  expect(screen.getByText('Standart açıklama')).toBeVisible();
  api.post.mockRejectedValueOnce(new ApiError(409,'Şube değişti.'));
  edit('Dağıtım gerekçesi',reason);
  fireEvent.click(button('Değişikliği onayla'));
  await screen.findByText(/Sürüm değişti/);
  expect(api.post).toHaveBeenCalledWith(path,expect.objectContaining({branchId:'sube-2',action:'reset'}));
  expect(screen.queryByRole('button',{name:'Katalog metnine dön'})).toBeNull();
  api.get.mockResolvedValueOnce({...status,publishedRevision:4});
  fireEvent.click(button('Durumu yenile'));
  await waitFor(()=>expect(buttons().getByRole('button',{name:'Onaylı metni uygula'})).toBeDisabled());
  expect(screen.getByText(/Onaylı sürüm değişti/)).toBeVisible();
  expect(api.post).toHaveBeenCalledTimes(1);
});
