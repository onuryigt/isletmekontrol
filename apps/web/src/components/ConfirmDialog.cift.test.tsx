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
