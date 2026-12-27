import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RegisterWorkspace } from './RegisterWorkspace';
import { TopBar } from './TopBar';

afterEach(() => vi.unstubAllGlobals());

function setWidth(width: number) {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: width <= Number(media.match(/max-width:\s*([\d.]+)px/)?.[1]),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
}

it.each([
  [390, false, true],
  [768, false, true],
  [390, true, false],
  [1366, false, false],
] as const)('%i pikselde masa planı=%s iken son satışlar menüsü=%s', (width, floor, inMenu) => {
  setWidth(width);
  const recent = vi.fn();
  render(<RegisterWorkspace>
    <TopBar branchName="Merkez" terminalName="Ana kasa" staffName="Görevli" staffInitials="G"
      openCount={0} online onOpenTickets={vi.fn()} onRecent={recent} onLock={vi.fn()}
      hideTicketButtons={floor} search={<input />} menu={[{ label: 'Diğer', onClick: vi.fn() }]} />
  </RegisterWorkspace>);
  expect(document.querySelector('img[src="/icons/icon.svg"]')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
  const item = screen.queryByRole('menuitem', { name: 'Son satışlar' });
  if (inMenu) {
    expect(item).toBeVisible();
    fireEvent.click(item!);
    expect(recent).toHaveBeenCalledOnce();
  } else {
    expect(item).toBeNull();
  }
});

it.each([360, 390, 400, 412, 439, 440, 768])('%i pikselde açık adisyonlar yalnız bir yoldan erişilebilir', width => {
  setWidth(width);
  const open = vi.fn();
  render(<RegisterWorkspace>
    <TopBar branchName="Merkez" terminalName="Ana kasa" staffName="Görevli" staffInitials="G"
      openCount={2} online onOpenTickets={open} onRecent={vi.fn()} onLock={vi.fn()}
      search={<input />} menu={[{ label: 'Diğer', onClick: vi.fn() }]} />
  </RegisterWorkspace>);
  const name = 'Bekleyenler (2)';
  const direct = screen.queryByRole('button', { name });
  fireEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
  const item = screen.queryByRole('menuitem', { name });
  if (width < 440) {
    expect(direct).toBeNull();
    fireEvent.click(item!);
  } else {
    expect(item).toBeNull();
    fireEvent.click(direct!);
  }
  expect(open).toHaveBeenCalledOnce();
});

it('dar ekranda aynı adlı masalar için salonu ve tam adisyon bilgisini korur', () => {
  setWidth(390);
  render(<RegisterWorkspace>
    <TopBar branchName="Merkez" terminalName="Kasa" staffName="Görevli" staffInitials="G"
      openCount={2} online onOpenTickets={vi.fn()} onRecent={vi.fn()} onLock={vi.fn()}
      modeLabel="Masalar" trail={{ area: 'Teras', table: 'Masa 5', ticket: '#72' }}
      search={<input />} menu={[{ label: 'Diğer', onClick: vi.fn() }]} />
  </RegisterWorkspace>);
  expect(screen.getByRole('heading', { name: 'Masa 5' })).toBeVisible();
  const path = screen.getByRole('navigation', { name: 'Sayfa yolu' });
  expect(path).toHaveTextContent('Teras › Masa 5');
  expect(path).toHaveAttribute('title', 'Merkez › Kasa › Masalar › Teras › Masa 5 › #72');
});

it.each([390, 440])('%i pikselde kısmi bekleyen sayısı kesin sayı gibi gösterilmez', width => {
  setWidth(width);
  const open = vi.fn();
  render(<RegisterWorkspace>
    <TopBar branchName="Merkez" terminalName="Kasa" staffName="Görevli" staffInitials="G"
      openCount={99} openCountLimited online onOpenTickets={open} onRecent={vi.fn()} onLock={vi.fn()}
      search={<input />} menu={[{ label: 'Diğer', onClick: vi.fn() }]} />
  </RegisterWorkspace>);
  if (width < 440) fireEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
  fireEvent.click(screen.getByRole(width < 440 ? 'menuitem' : 'button', { name: 'Bekleyenler (99+)' }));
  expect(open).toHaveBeenCalledOnce();
});
