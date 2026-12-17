import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuAdmin } from '../../../lib/pos';
import { SetupWizard } from './SetupWizard';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../../lib/session', () => ({
  useSession: () => ({ accountId: 'account', api }), useAccess: () => ({}),
}));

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
