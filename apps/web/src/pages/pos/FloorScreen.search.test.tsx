import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type FloorView } from '../../lib/posFloor';
import { FloorScreen } from './FloorScreen';

describe('masa araması', () => {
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
    expect(screen.getByRole('button', { name: 'Kroki' })).toBeEnabled();
    const search = screen.getByRole('textbox', { name: /Masa ara/ });
    fireEvent.click(screen.getByRole('button', { name: 'Görünüm ve filtreler' }));
    expect(screen.getByText(/1\/2 dolu/)).toHaveTextContent('Açık hesap');
    fireEvent.change(search, { target: { value: 'Masa' } });
    fireEvent.click(screen.getByRole('button', { name: /^Boş · 1$/ }));
    expect(screen.queryByRole('button', { name: /^Salon, Masa 1,/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Salon, Masa 2,/ })).toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onTable).toHaveBeenCalledOnce();
    expect(onTable).toHaveBeenCalledWith(tables[1], area);
  });
});
