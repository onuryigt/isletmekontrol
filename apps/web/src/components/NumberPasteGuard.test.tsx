import { fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { describe, expect, it, vi } from 'vitest';

import { NumberPasteGuard } from './NumberPasteGuard';

function paste(target: HTMLElement, text: string) {
  return fireEvent.paste(target, { clipboardData: { getData: () => text } });
}

describe('Tek sayı yapıştırma', () => {
  it.each(['1\r\n200', '1\n200\n', '1\t200', '1\r200', '1\u2028200'])('iki hücreyi engeller %j', (text) => {
    render(<><NumberPasteGuard />{createPortal(<input inputMode="decimal" defaultValue="42" />, document.body)}</>);
    const input = screen.getByRole('textbox');
    expect(paste(input, text)).toBe(false);
    expect(input).toHaveValue('42');
    expect(screen.getByRole('alert')).toHaveTextContent('Geçerli bir sayı girin.');
  });

  it('tek tutara ve normal metne müdahale etmez', () => {
    render(<NumberPasteGuard />);
    render(<><input inputMode="decimal" /><input type="text" /><input type="number" /></>);
    const [amount, text] = screen.getAllByRole('textbox');
    expect(paste(amount, '1 200,50 TL\r\n')).toBe(true);
    expect(paste(text, '1\n200')).toBe(true);
    expect(paste(screen.getByRole('spinbutton'), '1\n200')).toBe(false);
  });

  it('not ve parola alanlarında panoyu okumaz, çıkınca dinlemeyi bırakır', () => {
    const { unmount } = render(<NumberPasteGuard />);
    render(<><textarea /><input type="password" inputMode="decimal" /><input type="number" /></>);
    const getData = vi.fn();
    for (const input of document.querySelectorAll<HTMLElement>('textarea,input[type=password]')) {
      fireEvent.paste(input, { clipboardData: { getData } });
    }
    expect(getData).not.toHaveBeenCalled();
    unmount();
    expect(paste(screen.getByRole('spinbutton'), '1\n200')).toBe(true);
  });
});
