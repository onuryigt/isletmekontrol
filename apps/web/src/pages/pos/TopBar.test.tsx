import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RegisterWorkspace } from './RegisterWorkspace';
import { TopBar } from './TopBar';

afterEach(() => vi.unstubAllGlobals());

it.each([
  [390, false, true],
  [768, false, true],
  [390, true, false],
  [1366, false, false],
] as const)('%i pikselde masa planı=%s iken son satışlar menüsü=%s', (width, floor, inMenu) => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: width <= Number(media.match(/max-width:\s*([\d.]+)px/)?.[1]),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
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
