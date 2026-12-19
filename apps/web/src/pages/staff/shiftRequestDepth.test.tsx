import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Shift } from '../../api/types';
import { addDays } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { changeEffect, diffText, swapNote } from './shiftRequestInsights';

const at = (days: number, hour: number) => {
  const d = addDays(new Date(), days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};
const shift: Shift = { id: 's1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe Yılmaz', startsAt: at(2, 9), endsAt: at(2, 17), note: null } as Shift;
const routes = (extra: Record<string, unknown> = {}) => ({ ...signedInRoutes(staffAccess()), 'GET /shifts': [shift], 'GET /shift-requests/mine': [], ...extra });

describe('değişiklik iste derinliği', () => {
  it('süre farkı metinleri', () => {
    const mine = { startsAt: '2026-12-15T09:00:00Z', endsAt: '2026-12-15T17:00:00Z' };
    expect(changeEffect(mine, { startsAt: '2026-12-15T11:00:00Z', endsAt: '2026-12-15T17:00:00Z' })).toBe('Vardiyanız 6 sa olur (şimdi 8 sa, 2 sa kısalır).');
    expect(changeEffect(mine, { startsAt: '2026-12-15T09:00:00Z', endsAt: '2026-12-15T18:30:00Z' })).toBe('Vardiyanız 9,5 sa olur (şimdi 8 sa, 1,5 sa uzar).');
    expect(changeEffect(mine, { startsAt: '2026-12-15T10:00:00Z', endsAt: '2026-12-15T18:00:00Z' })).toBe('Vardiyanız 8 sa olur (şimdi 8 sa, süre aynı kalır).');
    expect(diffText(0)).toBe('aynı süre');
    expect(swapNote(mine, { startsAt: '2026-12-16T12:00:00Z', endsAt: '2026-12-16T18:00:00Z' })).toBe('6 sa, −2 sa');
  });

  it('saat değişince etkisini, takasta süre farkını gösterir', async () => {
    renderApp('/m/vardiya/talep?vardiya=s1', {
      token: 'tok',
      accountId: ACCOUNT_ID,
      routes: routes({ 'GET /shift-requests/options': { colleagues: [], shifts: [{ id: 's2', membershipId: 'm-2', personName: 'Can Demir', startsAt: at(3, 9), endsAt: at(3, 18) }] } }),
    });
    expect(await screen.findByText('Kadıköy · 8 sa')).toBeInTheDocument();
    expect(screen.queryByLabelText('Değişikliğin etkisi')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Yeni başlangıç'), { target: { value: '11:00' } });
    expect(screen.getByLabelText('Değişikliğin etkisi')).toHaveTextContent('Vardiyanız 6 sa olur (şimdi 8 sa, 2 sa kısalır).');
    await userEvent.click(screen.getByRole('button', { name: 'Takas' }));
    expect(await screen.findByRole('radio', { name: /Can Demir · .* · 9 sa, \+1 sa$/ })).toBeInTheDocument();
  });
});

it('çok sayıda aday varsa çalışanı isim veya şubeyle filtreler, gizlenen seçimi bırakmaz',async()=>{
  const colleagues=Array.from({length:8},(_,i)=>({membershipId:'m'+i,fullName:'Kişi '+i,branchName:i===0?'Moda':'Kadıköy',otherBranch:i===0}));
  renderApp('/m/vardiya/talep?vardiya=s1',{token:'tok',accountId:ACCOUNT_ID,routes:routes({
    'GET /shift-requests/options':{colleagues,shifts:[]},
  })});
  await userEvent.click(await screen.findByRole('button',{name:'Devret'}));
  const input=await screen.findByLabelText('İsim veya şube ara');
  await userEvent.type(input,'moda');
  expect(screen.getAllByRole('radio')).toHaveLength(1);
  await userEvent.click(screen.getByRole('radio',{name:/Kişi 0/}));
  await userEvent.clear(input);
  expect(screen.getByRole('radio',{name:/Kişi 0/})).not.toBeChecked();
});
