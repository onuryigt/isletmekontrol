import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ConfirmDialog } from './common';

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Aç</button>
      <ConfirmDialog open={open} title="Silinsin mi?" text="Metin" confirmLabel="Sil" onConfirm={() => {}} onClose={() => setOpen(false)} />
    </>
  );
}
const outside = () => {
  const el = document.querySelector('.MuiDialog-container')!;
  fireEvent.mouseDown(el);
  fireEvent.click(el);
};

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] }); });
afterEach(() => { vi.useRealTimers(); });

it('düğmeye çift dokunuşun ikincisi pencereyi kapatmaz, sonraki dış dokunuş kapatır', () => {
  render(<Page />);
  for (let round = 0; round < 2; round++) {
    fireEvent.click(screen.getByText('Aç'));
    vi.advanceTimersByTime(150);
    outside();
    expect(document.querySelector('.MuiDialog-container')).toHaveStyle({ opacity: '1' });
    vi.advanceTimersByTime(600);
    outside();
    expect(document.querySelector('.MuiDialog-container')).toHaveStyle({ opacity: '0' });
  }
});

it('işlem sürerken kapanmaz; onaylanamayan pencereden vazgeçilebilir', () => {
  const close = vi.fn();
  const view = (state: { busy?: boolean; blocked?: boolean }) => <ConfirmDialog open title="Silinsin mi?" text="Metin" confirmLabel="Sil" onConfirm={() => {}} onClose={close} {...state} />;
  const { rerender } = render(view({ busy: true }));
  expect(screen.getByRole('button', { name: 'Vazgeç' })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(close).not.toHaveBeenCalled();
  rerender(view({ blocked: true }));
  expect(screen.getByRole('button', { name: 'Sil' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
  expect(close).toHaveBeenCalledTimes(1);
});
