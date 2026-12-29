import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type FloorView } from '../../lib/posFloor';
import { LanguageScope } from './terminalLanguage';
import { FloorScreen } from './FloorScreen';

describe('masa araması', () => {
  it('arama bölüm değiştirince kapanır ve filtre yüzünden saklanan masayı geri getirir', () => {
    const floor = { areas: ['Salon', 'Bahçe'].map((name,i) => ({
      id: name, name, colorRules: [], fixtures: [], showPlan: false, tables: [{id:name,name:'Masa ' + (i+1),tickets:[], dirtyAt:null}],
    })), quickTickets: [] } as unknown as FloorView;
    const onTable = vi.fn();
    render(<FloorScreen floor={floor} loading={false} error={null} now={Date.now} settings={DEFAULT_SETTINGS} membershipId="a" onRetry={vi.fn()} onTable={onTable} onTicket={vi.fn()} onClean={vi.fn()} />);
    const search = screen.getByRole('textbox', { name: /Masa ara/ });
    fireEvent.change(search, { target:{ value:'Masa 1' } });
    fireEvent.click(screen.getByRole('tab',{name:/Bahçe/}));
    expect(search).toHaveValue('');
    fireEvent.keyDown(search,{key:'Enter'});
    expect(onTable).not.toHaveBeenCalled();
    fireEvent.change(search, { target:{ value:'Masa 1' } });
    const tools = screen.getByRole('button',{name:'Görünüm ve filtreler'});
    fireEvent.click(tools);
    fireEvent.click(screen.getByRole('button',{name:'Dolu · 0'}));
    expect(screen.getByText('Eşleşen masaları filtre gizliyor.')).toBeVisible();
    fireEvent.click(tools);
    fireEvent.click(screen.getByRole('button',{name:'Masa filtresini kaldır'}));
    expect(screen.getByRole('button',{name:/^Salon, Masa 1,/})).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Masa aramasını temizle'}));
    expect(search).toHaveValue('');
  });

  it('Enter yalnız süzgeçte görünen tek masayı açar', () => {
    const ticket = { id: 'ticket', openedAt: new Date().toISOString(), total: 100, lock: null };
    const tables = [
      { id: '1', name: 'Masa 1', tickets: [ticket], dirtyAt: null },
      { id: '2', name: 'Masa 2', tickets: [], dirtyAt: null },
    ];
    const area = { id: 'a', name: 'Salon', tables, colorRules: [], fixtures: [], showPlan: false };
    const floor = { areas: [area], quickTickets: [] } as unknown as FloorView;
    const onTable = vi.fn();
    render(<FloorScreen floor={floor} loading={false} error={null} now={Date.now} settings={DEFAULT_SETTINGS} membershipId="m" onRetry={() => {}} onTable={onTable} onTicket={() => {}} onClean={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Masalar' })).toBeInTheDocument();
    const search = screen.getByRole('textbox', { name: /Masa ara/ });
    fireEvent.click(screen.getByRole('button', { name: 'Görünüm ve filtreler' }));
    expect(screen.getByText(/1\/2 dolu/)).toHaveTextContent('Açık hesap');
    expect(screen.getByRole('button', { name: 'Salon planı' })).toBeEnabled();
    fireEvent.change(search, { target: { value: 'Masa' } });
    fireEvent.click(screen.getByRole('button', { name: /^Boş · 1$/ }));
    expect(screen.queryByRole('button', { name: /^Salon, Masa 1,/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Salon, Masa 2,/ })).toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onTable).toHaveBeenCalledOnce();
    expect(onTable).toHaveBeenCalledWith(tables[1], area);
  });
});

describe('masa taşı kısayolu', () => {
  it('çevrimdışı kullanılamaz, kilitli veya birden fazla adisyonlu masadan işlem başlatmaz', () => {
    const ticket = { id: 't', number: 12, openedAt: new Date().toISOString(), total: 100, lock: null };
    const tables = [
      { id: '1', name: 'Masa 1', tickets: [{ ...ticket, lock: { membershipId: 'other', expiresAt: new Date(Date.now() + 60000).toISOString() } }] },
      { id: '2', name: 'Masa 2', tickets: [{ ...ticket, id: 't2' }, { ...ticket, id: 't3' }] },
    ];
    const floor = { areas: [{ id: 'a', name: 'Salon', tables, colorRules: [], fixtures: [], showPlan: false }], quickTickets: [] } as unknown as FloorView;
    const moves = { canMove: true, canMerge: true, onDrop: vi.fn() };
    const props = { floor, loading: false, error: null, now: Date.now, settings: DEFAULT_SETTINGS, membershipId: 'm', onRetry: vi.fn(), onTable: vi.fn(), onTicket: vi.fn(), onClean: vi.fn() };
    const { rerender } = render(<FloorScreen {...props} moves={moves} />);
    expect(screen.getByRole('button', { name: 'Masa taşı' })).toBeDisabled();
    const onMove = vi.fn();
    rerender(<FloorScreen {...props} moves={{ ...moves, onMove }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Masa taşı' }));
    const modal = within(screen.getByRole('dialog', { name: 'Hangi masa taşınsın?' }));
    expect(modal.getByRole('button', { name: /Masa 1 Başka kullanıcıda/ })).toBeDisabled();
    expect(modal.getByRole('button', { name: /Masa 2 Adisyondan taşıyın/ })).toBeDisabled();
    fireEvent.click(modal.getByRole('button', { name: 'Vazgeç' }));
    expect(onMove).not.toHaveBeenCalled();
    expect(props.onTable).not.toHaveBeenCalled();
  });
});

it('şubede gün sonu alındığında uyarır, sonraki iş gününde uyarı kalkar', () => {
  const props = { loading: false, error: null, now: Date.now, settings: DEFAULT_SETTINGS, membershipId: 'm',
    onRetry: vi.fn(), onTable: vi.fn(), onTicket: vi.fn(), onClean: vi.fn() };
  const floor = { areas: [], quickTickets: [], settingsVersion: '1', serverNow: new Date().toISOString() };
  const view = render(<FloorScreen {...props} floor={floor} />);
  expect(screen.queryByText(/Bu şubede iş günü kapandı/)).toBeNull();
  view.rerender(<FloorScreen {...props} floor={{ ...floor, dayClosed: true }} />);
  expect(screen.getByText(/Bu şubede iş günü kapandı/)).toBeVisible();
  view.rerender(<FloorScreen {...props} dayStatusStale floor={{ ...floor, dayClosed: true }} />);
  expect(screen.queryByText(/Bu şubede iş günü kapandı/)).toBeNull();
  expect(screen.getByText(/Son kontrolde iş günü kapalıydı/)).toBeVisible();
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Yenile' }));
  expect(props.onRetry).toHaveBeenCalledOnce();
  view.rerender(<FloorScreen {...props} floor={{ ...floor, dayClosed: false }} />);
  expect(screen.queryByText(/Son kontrolde iş günü kapalıydı/)).toBeNull();
  expect(screen.queryByText(/Bu şubede iş günü kapandı/)).toBeNull();
});

describe('salon klavyesi', () => {
  const floor = { areas: ['İç salon', 'Teras'].map((name, i) => ({
    id: name, name, colorRules: [], fixtures: [], showPlan: false,
    tables: [{ id: name, name: 'Masa ' + (i + 1), tickets: [], dirtyAt: null }],
  })), quickTickets: [] } as unknown as FloorView;
  it.each([
    ['tr', 'Bölümler'], ['en', 'Sections'], ['nl', 'Secties'], ['ru', 'Зоны'],
    ['uz', 'Bo‘limlar'], ['pl', 'Sekcje'], ['ro', 'Secțiuni'], ['sr', 'Zone'],
  ] as const)('%s dilinde bölüm sekmelerinin erişilebilir adı çevrilir', (language, name) => {
    render(<LanguageScope.Provider value={{ id: 'floor', languages: [language] }}>
      <FloorScreen floor={floor} loading={false} error={null} now={Date.now}
        settings={DEFAULT_SETTINGS} membershipId="floor" onRetry={vi.fn()} onTable={vi.fn()}
        onTicket={vi.fn()} onClean={vi.fn()} />
    </LanguageScope.Provider>);
    expect(screen.getByRole('tablist', { name })).toBeVisible();
  });
  it('terminal açılış bölümü son salondan önce gelir, yenileme elle seçilen salonu bozmaz', () => {
    const member = 'start-area';
    sessionStorage.setItem('ik.pos.area.' + member, 'İç salon');
    const show = (data: FloorView | null) => <FloorScreen floor={data} loading={!data} error={null}
      now={Date.now} settings={DEFAULT_SETTINGS} membershipId={member}
      onRetry={vi.fn()} onTable={vi.fn()} onTicket={vi.fn()} onClean={vi.fn()} />;
    const { rerender } = render(show(null));
    rerender(show({ ...floor, startAreaId: 'Teras' }));
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Teras');
    fireEvent.click(screen.getByRole('tab', { name: /İç salon/ }));
    rerender(show({ ...floor, startAreaId: 'Teras' }));
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('İç salon');
    sessionStorage.removeItem('ik.pos.area.' + member);
  });
  it.each([null, 'silinmiş'])('terminal açılış bölümü %s ise hatırlanan geçerli salonu kullanır', startAreaId => {
    sessionStorage.setItem('ik.pos.area.fallback', 'Teras');
    render(<FloorScreen floor={{ ...floor, startAreaId }} loading={false} error={null} now={Date.now}
      settings={DEFAULT_SETTINGS} membershipId="fallback" onRetry={vi.fn()} onTable={vi.fn()} onTicket={vi.fn()} onClean={vi.fn()} />);
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Teras');
    sessionStorage.removeItem('ik.pos.area.fallback');
  });
  function salon(member: string) {
    const onTable = vi.fn();
    const view = (myTablesTab: boolean) => <FloorScreen floor={floor} loading={false} error={null}
      now={Date.now} settings={{ ...DEFAULT_SETTINGS, myTablesTab }} membershipId={member}
      onRetry={vi.fn()} onTable={onTable} onTicket={vi.fn()} onClean={vi.fn()} />;
    return { ...render(view(true)), view, onTable };
  }
  it('tek sekme durağı ve oklarla bölüm değişir, son bölümden başa dönülür', () => {
    salon('arrows');
    const [first, second, mine] = screen.getAllByRole('tab');
    expect(second.tabIndex).toBe(-1);
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(second, { key: 'End' });
    expect(mine).toHaveFocus();
    fireEvent.keyDown(mine, { key: 'ArrowRight' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'ArrowLeft' });
    expect(mine).toHaveFocus();
    fireEvent.keyDown(mine, { key: 'Home' });
    expect(first).toHaveFocus();
  });
  it('benim masalarım kapatılırsa gizli bölümde takılı kalmaz', () => {
    const { rerender, view } = salon('hidden');
    fireEvent.click(screen.getByRole('tab', { name: /Benim masalarım/ }));
    rerender(view(false));
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('İç salon');
  });
  it('yazı tamamlanırken ve tuş basılıyken Enter masa açmaz', () => {
    const { onTable } = salon('ime');
    const input = screen.getByRole('textbox', { name: /Masa ara/ });
    fireEvent.change(input, { target: { value: '2' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', repeat: true });
    expect(onTable).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onTable).toHaveBeenCalledOnce();
  });
});

it('ödeme çakışması masada görünür ve adisyon seçimine taşınır', () => {
  const ticket = { id:'t', number:3, paymentConflict:true, total:8000, itemCount:2, openedAt:new Date().toISOString() };
  const table = { id:'m', name:'Masa 1', state:'OPEN', tickets:[ticket], dirtyAt:null };
  const floor = { areas:[{id:'a',name:'Salon',colorRules:[],fixtures:[],showPlan:false,tables:[table]}],quickTickets:[] } as unknown as FloorView;
  const onTable = vi.fn();
  render(<FloorScreen floor={floor} loading={false} error={null} now={Date.now} settings={DEFAULT_SETTINGS} membershipId="a" onRetry={vi.fn()} onTable={onTable} onTicket={vi.fn()} onClean={vi.fn()} />);
  const card = screen.getByRole('button', { name: /^Masa 1, Açık,.*Ödeme · Çakışma/ });
  expect(within(card).getByText('Ödeme · Çakışma')).toBeVisible();
  expect(screen.getByRole('button', { name: /^Adisyon #3, Masa 1,.*Ödeme · Çakışma/ })).toBeVisible();
  fireEvent.click(card);
  expect(onTable.mock.calls[0][0].tickets[0].paymentConflict).toBe(true);
});
