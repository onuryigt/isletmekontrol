import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CourierShifts } from './CourierShifts';
import type { Board, Client } from './types';

// Ekranda henüz karşılığı olmayan sunucu davranışları. Düzeltme gelene kadar bilerek kırmızıdır.
const shift = { id: 'v', membershipId: 'm', name: 'Deniz', active: 0, daily: 3, cash: 15050, closedAt: null, canHandOver: true };
const board = { staff: [{ membershipId: 'm', name: 'Deniz' }], branch: { assign: true }, couriers: [shift], canManage: true };

async function start(first: object, answer: object, after: object) {
  let latest = first as Board;
  const post = vi.fn().mockImplementation(async () => { latest = after as Board; return answer; });
  const api = { post, get: vi.fn() } as unknown as Client;
  function Till() {
    const [data, setData] = useState(latest);
    return <CourierShifts board={data} api={api} courier={false} membershipId="yonetici" visible stale={false}
      onFatal={() => false} readLatest={async () => { setData(latest); return latest; }} />;
  }
  render(<Till />);
  fireEvent.click(screen.getByRole('button', { name: 'Nakdi devret ve kapat' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByText('Devri onayla'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  return post;
}

it('daha önce devredilmiş vardiyayı yeni nakit gibi göstermez', async () => {
  await start(board, { ...shift, closedAt: '2026-01-01T10:00:00Z', alreadyClosed: true }, { ...board, couriers: [] });
  const status = await screen.findByText(/daha önce/);
  expect(status).toBeVisible();
  expect(status).toHaveTextContent('₺150,50');
});

it('tekrar yanıtında kuryenin yeni vardiyasındaki aynı tutarı alınmış saymaz', async () => {
  await start(board, { ...shift, closedAt: '2026-01-01T10:00:00Z', alreadyClosed: true }, { ...board, couriers: [{ ...shift, id: 'yeni' }] });
  expect(await screen.findByText(/daha önce/)).toBeVisible();
  // Kuryede ikinci bir ₺150,50 var; "yeniden nakit almayın" burada yanlış yönlendirir.
  expect(screen.queryByText(/nakit almayın/i)).toBeNull();
  expect(screen.getByRole('button', { name: 'Nakdi devret ve kapat' })).toBeEnabled();
});

it('kurye listesinden çıkan kişinin açık vardiyası da devredilir', async () => {
  const removed = { ...board, staff: [] };
  const post = await start(removed, { ...shift, closedAt: '2026-01-01T10:00:00Z' }, { ...removed, couriers: [] });
  expect(post).toHaveBeenCalledWith('/shift/close', { membershipId: 'm', shiftId: 'v', expectedCash: 15050 });
  expect(screen.queryByRole('button', { name: 'Vardiya aç' })).toBeNull();
});
