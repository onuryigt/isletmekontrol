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
      trail={{ area: "Teras", table: "Masa 8", ticket: "#42" }} openCount={0} online onOpenTickets={vi.fn()} onRecent={recent} onLock={vi.fn()}
      hideTicketButtons={floor} search={<input />} menu={[{ label: 'Diğer', onClick: vi.fn() }]} />
  </RegisterWorkspace>);
  expect(screen.getByRole("heading", { name: "Masa 8" })).toBeVisible();
  const path = screen.getByRole("navigation", { name: "Sayfa yolu" });
  expect(path).toHaveTextContent("Teras › Masa 8");
  expect(path.title).toContain("Teras › Masa 8 › #42");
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

it.each([439, 440])('%i pikselde eksik sayımın alt sınırı ve kesinleşen sayı ayrılır', width => {
  setWidth(width);
  const open = vi.fn();
  const bar = (limited: boolean) => <RegisterWorkspace>
    <TopBar branchName="Merkez" terminalName="Ana kasa" staffName="Görevli" staffInitials="G"
      openCount={100} openCountLimited={limited} online onOpenTickets={open} onRecent={vi.fn()} onLock={vi.fn()}
      search={<input />} menu={[{ label: 'Diğer', onClick: vi.fn() }]} />
  </RegisterWorkspace>;
  const { rerender } = render(bar(true));
  if (width < 440) fireEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
  const role = width < 440 ? 'menuitem' : 'button';
  expect(screen.getByRole(role, { name: 'Bekleyenler (100+)' })).toBeVisible();
  rerender(bar(false));
  expect(screen.queryByRole(role, { name: 'Bekleyenler (100+)' })).toBeNull();
  fireEvent.click(screen.getByRole(role, { name: 'Bekleyenler (100)' }));
  expect(open).toHaveBeenCalledOnce();
});

it('masasız adisyonda gizlenen yol dar ekranda tam sayfa genişliğine çıkmaz', () => {
  setWidth(390);
  render(<RegisterWorkspace>
    <TopBar branchName="Merkez" terminalName="Ana kasa" staffName="Görevli" staffInitials="G"
      trail={{ ticket: '#42' }} openCount={2} online onOpenTickets={vi.fn()} onRecent={vi.fn()} onLock={vi.fn()}
      search={<input />} menu={[{ label: 'Diğer', onClick: vi.fn() }]} />
  </RegisterWorkspace>);
  const path = screen.getByRole('navigation', { name: 'Sayfa yolu' });
  expect(path.querySelector('[aria-current]')).toHaveTextContent('#42');
  const hidden = path.querySelector('span:not([aria-current])')!;
  const styles = Array.from(document.styleSheets).flatMap(sheet => Array.from(sheet.cssRules))
    .filter((rule): rule is CSSMediaRule => rule instanceof CSSMediaRule && rule.conditionText.includes('599.95px'))
    .flatMap(rule => Array.from(rule.cssRules))
    .find((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && rule.style.position === 'absolute' && hidden.matches(rule.selectorText));
  expect(styles?.style.width).toBe('1px');
  expect(styles?.style.height).toBe('1px');
});

it.each([390, 768, 1366])('%i pikselde izin verilmeden son satışlar kısayolu veya menüsü sunulmaz', width => {
  setWidth(width);
  render(<RegisterWorkspace>
    <TopBar branchName="Merkez" terminalName="Ana kasa" staffName="Görevli" staffInitials="G"
      openCount={2} online onOpenTickets={vi.fn()} onLock={vi.fn()}
      search={<input />} menu={[{ label: 'Diğer', onClick: vi.fn() }]} />
  </RegisterWorkspace>);
  expect(screen.queryByRole('button', { name: 'Son satışlar' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
  expect(screen.queryByRole('menuitem', { name: 'Son satışlar' })).toBeNull();
});
