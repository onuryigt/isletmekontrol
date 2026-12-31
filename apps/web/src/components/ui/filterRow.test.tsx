import { Button, Checkbox, FormControlLabel, MenuItem, TextField, ThemeProvider } from '@mui/material';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeTheme } from '../../theme';
import { FilterRow, KEEP_VISIBLE, REVEAL_EVENT } from './FilterRow';

const original = window.matchMedia;
const phone = (on: boolean) => {
  window.matchMedia = vi.fn((query: string) => ({ ...original(query), matches: on && query.includes('max-width') }));
};
afterEach(() => {
  window.matchMedia = original;
});

function Page({ fields = 4, required = false }: { fields?: number; required?: boolean }) {
  const [branch, setBranch] = useState('');
  const [from, setFrom] = useState('2026-12-01');
  return (
    <ThemeProvider theme={makeTheme('light')}>
      <FilterRow role="group" aria-label="Süzgeçler">
        <TextField {...KEEP_VISIBLE} label="Ara" defaultValue="kahve" />
        <TextField select label="Şube" required={required} value={branch} onChange={(e) => setBranch(e.target.value)}>
          <MenuItem value="" disabled={required}>Bütün şubeler</MenuItem>
          <MenuItem value="a">Alsancak</MenuItem>
        </TextField>
        {fields > 1 && <TextField type="date" label='Başlangıç' value={from} onChange={(e) => setFrom(e.target.value)} />}
        {fields > 2 && <TextField type="date" label="Bitiş" defaultValue="2026-12-30" />}
        {fields > 3 && <FormControlLabel control={<Checkbox defaultChecked />} label="Arşiv" />}
        <Button>İndir</Button>
      </FilterRow>
      <Button onClick={() => setBranch('a')}>Alsancak seç</Button>
    </ThemeProvider>
  );
}
const toggle = () => screen.queryByRole('button', { name: /^Süzgeçler/ });

describe('telefonda süzgeç satırı', () => {
  it('bilgisayarda düğme yoktur, kutular görünür', () => {
    render(<Page />);
    expect(toggle()).toBeNull();
    expect(screen.getByLabelText('Başlangıç')).toBeVisible();
  });

  it('tek düğmede toplanır; arama ve düğmeler görünür kalır, düğmede seçili değerler yazar', async () => {
    phone(true);
    render(<Page />);
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByLabelText('Başlangıç')).not.toBeVisible();
    expect(screen.getByLabelText('Ara')).toBeVisible();
    expect(screen.getByRole('button', { name: 'İndir' })).toBeVisible();
    expect(toggle()).toHaveTextContent(/1 Ara.*2026 – 30 Ara.*2026 · Arşiv/);
    expect(toggle()).not.toHaveTextContent('Bütün şubeler');
    await userEvent.click(screen.getByRole('button', { name: 'Alsancak seç' }));
    expect(toggle()).toHaveTextContent('Alsancak');
  });

  it('düğmeye basınca açılır, yeniden basınca toplanır', async () => {
    phone(true);
    render(<Page />);
    await userEvent.click(toggle()!);
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Başlangıç')).toBeVisible();
    await userEvent.click(toggle()!);
    expect(screen.getByLabelText('Başlangıç')).not.toBeVisible();
  });

  it('iki kutu için toplanmaz', () => {
    phone(true);
    render(<Page fields={2} />);
    expect(toggle()).toBeNull();
    expect(screen.getByLabelText('Başlangıç')).toBeVisible();
  });

  it('seçilmesi zorunlu kutu boşken toplanmaz', () => {
    phone(true);
    render(<Page required />);
    expect(toggle()).toBeNull();
    expect(screen.getByLabelText('Başlangıç')).toBeVisible();
  });

  it('tanıtım turu bir kutuyu gösterecekse açılır', async () => {
    phone(true);
    render(<Page />);
    act(() => void screen.getByLabelText('Başlangıç').dispatchEvent(new CustomEvent(REVEAL_EVENT, { bubbles: true })));
    expect(await screen.findByLabelText('Başlangıç')).toBeVisible();
  });
});
