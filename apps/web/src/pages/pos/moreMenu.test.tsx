import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MoreMenu, PosShellContext } from './PosShell';

type Shell = NonNullable<Parameters<typeof PosShellContext.Provider>[0]['value']>;
const show = (shell: Partial<Shell>) => <PosShellContext.Provider value={shell as Shell}><MoreMenu /></PosShellContext.Provider>;
const rows = () => screen.getAllByRole('menuitem').map((r) => r.textContent);
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));

it('menü açıkken yetki gelirse satırlar yerinde kalır; yeni satır sonraki açılışta çıkar', () => {
  const [first, now] = [vi.fn(), vi.fn()];
  const { rerender } = render(show({ onDrawer: first }));
  open();
  const before = rows();
  expect(before).toContain('Kasa ve vardiya');
  rerender(show({ onDrawer: now, onHistory: vi.fn(), onLimits: vi.fn() }));
  expect(rows()).toEqual(before);
  // Basılan satır güncel işi yapar.
  fireEvent.click(screen.getByRole('menuitem', { name: 'Kasa ve vardiya' }));
  expect(now).toHaveBeenCalledWith('cash');
  expect(first).not.toHaveBeenCalled();
  open();
  expect(rows()).toContain('Önceki adisyonlar');
});

it('menü açıkken yetkisi kalkan satır yerinde kapanır, basılınca iş yapmaz', () => {
  const history = vi.fn();
  const { rerender } = render(show({ onHistory: history, onDrawer: vi.fn() }));
  open();
  const before = rows();
  rerender(show({ onDrawer: vi.fn() }));
  expect(rows()).toEqual(before);
  const row = screen.getByRole('menuitem', { name: 'Önceki adisyonlar' });
  expect(row).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(row);
  expect(history).not.toHaveBeenCalled();
});
