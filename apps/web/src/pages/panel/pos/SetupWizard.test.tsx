import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuAdmin } from '../../../lib/pos';
import { ApiError } from '../../../api/client';
import { SetupWizard } from './SetupWizard';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../../lib/session', () => ({
  useSession: () => ({ accountId: 'account', api }), useAccess: () => ({}),
}));

const source = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock('./SetupSource', async (load) => {
  const real = await load<typeof import('./SetupSource')>();
  return { SetupSource: (p: Parameters<typeof real.SetupSource>[0]) => <>
    <real.SetupSource {...p}/>
    <button onClick={() => p.onDraft(source.items as Parameters<typeof p.onDraft>[0], [])}>Taslak gelsin</button>
  </> };
});

const menu: MenuAdmin = {
  business: { id:'owner', name:'Fırın', currency:'TRY' }, canEditCatalog:true,
  branches:[{id:'a', name:'İskele', editable:true}, {id:'b', name:'Çarşı', editable:true}],
  productCategories:[], categories:[], items:[],
};

function mount(initialBranch: string, data = menu) {
  const client = new QueryClient();
  const view = render(<SetupWizard menu={data} initialBranch={initialBranch} close={vi.fn()}/>, {
    wrapper: ({children}) => <MemoryRouter><QueryClientProvider client={client}>{children}</QueryClientProvider></MemoryRouter>,
  });
  return (id: string, current = data) => view.rerender(<SetupWizard menu={current} initialBranch={id} close={vi.fn()}/>);
}

describe('Kurulum asistanı şube kapsamı', () => {
  beforeEach(() => {
    api.get.mockReset().mockResolvedValue({enabled:false, models:[]});
    api.post.mockReset();
  });

  it('bağlantıdaki şubeye erişilemiyorsa tek yetkili şubeye sessizce geçmez', async () => {
    const user = userEvent.setup();
    mount('b', {...menu, branches:[menu.branches[0]]});
    expect(screen.queryByText('Ürünleri elle gir')).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
    await user.click(screen.getByRole('combobox'));
    await user.click(screen.getByRole('option', {name:'İskele'}));
    expect(api.get).toHaveBeenCalledWith('/pos/onboarding/a/ai');
  });

  it('adres değişince önceki taslak ve yetki kalkınca kaydetme işlemi taşınmaz', async () => {
    const user = userEvent.setup();
    const update = mount('a');
    await user.click(screen.getByText('Ürünleri elle gir'));
    await user.type(screen.getByLabelText('Ürün adı'), 'Pide');
    update('b');
    expect(screen.queryByDisplayValue('Pide')).toBeNull();
    expect(screen.getByRole('combobox')).toHaveTextContent('Çarşı');
    await user.click(screen.getByText('Ürünleri elle gir'));
    update('b', {...menu, branches:[menu.branches[0]]});
    expect(screen.queryByText('1 ürünü kaydet')).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('ürün kaydından sonraki bağlantılar seçilen şube ve işletmeyi korur', async () => {
    const user = userEvent.setup();
    api.post.mockResolvedValue({items:[{id:'id',name:'Pide',category:'Fırın'}]});
    mount('b');
    await user.click(screen.getByText('Ürünleri elle gir'));
    await user.type(screen.getByLabelText('Ürün adı'), 'Pide');
    await user.type(screen.getByLabelText('Kategori'), 'Fırın');
    await user.type(screen.getByLabelText('Fiyat (TL)'), '120');
    await user.click(screen.getByRole('combobox', {name:'KDV'}));
    await user.click(screen.getByRole('option',{name:'%10'}));
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByText('1 ürünü kaydet'));
    await user.click(await screen.findByText('Kuruluma devam et'));
    expect(api.post).toHaveBeenCalledWith('/pos/onboarding/b/apply',expect.objectContaining({confirmed:true}));
    for (const link of screen.getAllByRole('link')) {
      const params = new URL((link as HTMLAnchorElement).href).searchParams;
      expect(params.get('sube')).toBe('b');
      expect(params.get('isletme')).toBe('owner');
    }
  });
});

describe('Kalabalık menü', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: 'Ürün ' + (i + 1), category: 'Pizzalar', description: '', price: 10000 }));
  const tax = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('combobox', { name: 'Tüm satırlara KDV uygula' }));
    await user.click(screen.getByRole('option', { name: '%10' }));
  };
  beforeEach(() => {
    api.get.mockReset().mockResolvedValue({ enabled: false, models: [] });
    api.post.mockReset();
  });

  it('bütün ürünler gezilir, başka kategorideki aynı ad kaydı kilitlemez', async () => {
    const user = userEvent.setup();
    source.items = [...many(28), { name: 'Ürün 1', category: 'French Fries', description: '', price: 47000 }];
    api.post.mockResolvedValue({ items: [{ id: 'id', name: 'Ürün 1', category: 'Pizzalar' }] });
    mount('a');
    await user.click(screen.getByText('Taslak gelsin'));
    expect(screen.getAllByText('1-25 / 29 ürün')).toHaveLength(2);
    await user.click(screen.getAllByText('Sonraki')[1]);
    expect(screen.getAllByText('26-29 / 29 ürün')).toHaveLength(2);
    expect(screen.getByDisplayValue('Ürün 1 (French Fries)')).toBeInTheDocument();
    await tax(user);
    expect(screen.queryByText(/düzeltme gerekiyor/)).toBeNull();
    await user.click(screen.getByText('29 ürünü kaydet'));
    expect(screen.getByText('Kaydetmek için yukarıdaki onay kutusunu işaretleyin.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByText('29 ürünü kaydet'));
    await screen.findByText('Kuruluma devam et');
    expect(api.post.mock.calls[0][1].items).toHaveLength(29);
  }, 30000);

  it('kaydet, düzeltilecek satırların alanına sırayla götürür', async () => {
    const user = userEvent.setup();
    source.items = [...many(27), { ...many(1)[0], price: 5000 }, { name: 'Fiyatsız', category: 'Diğer', description: '', price: null }];
    mount('a');
    await user.click(screen.getByText('Taslak gelsin'));
    await tax(user);
    expect(screen.getByText(/29 üründen 2 tanesinde/)).toBeInTheDocument();
    await user.click(screen.getByText('29 ürünü kaydet'));
    expect(screen.getAllByDisplayValue('Ürün 1')[0]).toHaveFocus();
    await user.click(screen.getByText('Sıradakine git'));
    expect(screen.getAllByLabelText('Fiyat (TL)')[3]).toHaveFocus();
    await user.click(screen.getByText('Sıradakine git'));
    expect(screen.getAllByDisplayValue('Ürün 1')[0]).toHaveFocus();
  }, 30000);

  it('sunucunun geri çevirdiği satırı gösterir, katalogdakileri topluca çıkarır', async () => {
    const user = userEvent.setup();
    source.items = many(3);
    api.post.mockRejectedValueOnce(new ApiError(409, 'Zaten var.', 'POS_ONBOARDING_ROWS', { rows: [{ row: 2, reason: 'NAME' }, { row: 3, reason: 'NAME' }] }));
    mount('a');
    await user.click(screen.getByText('Taslak gelsin'));
    await tax(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByText('3 ürünü kaydet'));
    expect(await screen.findAllByText(/katalogda veya arşivde zaten var/)).toHaveLength(2);
    expect(screen.getByDisplayValue('Ürün 2')).toHaveFocus();
    await user.click(screen.getByText('Katalogda olan 2 satırı çıkar'));
    expect(screen.getByText('1 ürünü kaydet')).toBeInTheDocument();
    expect(screen.queryByText(/düzeltme gerekiyor/)).toBeNull();
  }, 30000);
});
