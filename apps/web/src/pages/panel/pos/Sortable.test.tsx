import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSortable } from './Sortable';

const items = ['a', 'b', 'c'];
const id = (x: string) => x;
// jsdom işaretçi olayında konumu taşımaz; fare olayı taşır.
const pointer = (el: HTMLElement, type: string, clientY: number) => fireEvent(el, new MouseEvent(type, { bubbles: true, button: 0, clientX: 5, clientY }));
function List({ onReorder }: { onReorder: (ids: string[]) => void }) {
  const sort = useSortable<string>({ items, getId: id, getLabel: id, onReorder });
  return <ul>{sort.ordered.map(x => <li key={x} {...sort.rowProps(x)}>{sort.handle(x)}</li>)}</ul>;
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('tutamaç ekranın kenarına gelince sayfa kayar ve altına gelen satırın yerine geçer; bırakınca durur', async () => {
  vi.useFakeTimers();
  const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
  const onReorder = vi.fn();
  render(<List onReorder={onReorder} />);
  const handle = screen.getByRole('button', { name: 'a: sırasını değiştir' });
  const rows = () => screen.getAllByRole('listitem');
  let under = rows()[0];
  document.elementFromPoint = () => under;
  pointer(handle, 'pointerdown', 300);
  pointer(handle, 'pointermove', 300);
  act(() => { vi.advanceTimersByTime(200); });
  expect(scroll).not.toHaveBeenCalled();
  pointer(handle, 'pointermove', window.innerHeight - 5);
  act(() => { vi.advanceTimersByTime(200); });
  expect(scroll.mock.calls.length).toBeGreaterThan(3);
  expect((scroll.mock.calls[0] as unknown as number[])[1]).toBeGreaterThan(0);
  // Fare kıpırdamasa da kayan sayfada altına gelen satırla yer değiştirir.
  under = rows()[1];
  act(() => { vi.advanceTimersByTime(50); });
  expect(rows().map(r => r.dataset.sortId)).toEqual(['b', 'a', 'c']);
  pointer(handle, 'pointermove', 5);
  scroll.mockClear();
  act(() => { vi.advanceTimersByTime(50); });
  expect((scroll.mock.calls[0] as unknown as number[])[1]).toBeLessThan(0);
  await act(async () => { fireEvent.pointerUp(handle); });
  scroll.mockClear();
  act(() => { vi.advanceTimersByTime(200); });
  expect(scroll).not.toHaveBeenCalled();
  expect(onReorder).toHaveBeenCalledWith(['b', 'a', 'c']);
});

const release = (type: string, clientY: number) => act(async () => { fireEvent(window, new MouseEvent(type, { bubbles: true, button: 0, clientX: 5, clientY })); });

it('sırası değişen satırın düğümü taşınıp işaretçi ondan kopsa da bırakınca kaydedilir', async () => {
  const onReorder = vi.fn();
  render(<List onReorder={onReorder} />);
  const rows = () => screen.getAllByRole('listitem');
  let under = rows()[0];
  document.elementFromPoint = () => under;
  pointer(screen.getByRole('button', { name: 'a: sırasını değiştir' }), 'pointerdown', 300);
  under = rows()[1];
  await release('pointermove', 320);
  under = rows().find(r => r.dataset.sortId === 'c')!;
  await release('pointermove', 340);
  await release('pointerup', 340);
  expect(onReorder).toHaveBeenCalledExactlyOnceWith(['b', 'c', 'a']);
  await release('pointerup', 340);
  expect(onReorder).toHaveBeenCalledTimes(1);
});

it('kimliği boş satır (kategorisiz) da sürüklenir ve üstüne bırakılır', async () => {
  const onReorder = vi.fn();
  function Blank() {
    const sort = useSortable<string>({ items: ['x', ''], getId: id, getLabel: x => x || 'kategorisiz', onReorder });
    return <ul>{sort.ordered.map(x => <li key={x} {...sort.rowProps(x)}>{sort.handle(x)}</li>)}</ul>;
  }
  render(<Blank />);
  for (const [name, other, order] of [['x', '', ['', 'x']], ['kategorisiz', 'x', ['', 'x']]] as const) {
    onReorder.mockClear();
    document.elementFromPoint = () => screen.getAllByRole('listitem').find(r => r.dataset.sortId === other)!;
    pointer(screen.getByRole('button', { name: `${name}: sırasını değiştir` }), 'pointerdown', 300);
    await release('pointermove', 320);
    await release('pointerup', 320);
    expect(onReorder).toHaveBeenCalledWith(order);
  }
});
