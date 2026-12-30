import { Table, TableBody, TableCell, TableHead, TableRow, TableSortLabel, ThemeProvider } from '@mui/material';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { makeTheme } from '../../theme';
import { StackedTable } from './StackedTable';

const media = window.matchMedia;
const width = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth')!;
const setup = (phone: boolean, scrollWidth: number) => {
  window.matchMedia = (query: string) => ({ ...media(query), matches: phone && query.includes('max-width') });
  Object.defineProperty(Element.prototype, 'scrollWidth', { configurable: true, get: () => scrollWidth });
};
beforeEach(() => setup(true, 900));
afterEach(() => {
  window.matchMedia = media;
  Object.defineProperty(Element.prototype, 'scrollWidth', width);
});

const page = (n = 2) => (
  <ThemeProvider theme={makeTheme('light')}>
    <StackedTable>
      <Table aria-label="Sayımlar">
        <TableHead>
          <TableRow>
            <TableCell rowSpan={2}><TableSortLabel>Ürün</TableSortLabel></TableCell>
            <TableCell colSpan={2}>Kasım</TableCell>
            <TableCell rowSpan={2} />
          </TableRow>
          <TableRow>
            <TableCell>Miktar</TableCell>
            <TableCell>Fark</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          <TableRow><TableCell colSpan={4}>Alsancak</TableCell></TableRow>
          {Array.from({ length: n }, (_, i) => (
            <TableRow key={i}><TableCell>{`Ürün ${i + 1}`}</TableCell><TableCell>5</TableCell><TableCell>–</TableCell><TableCell>Sil</TableCell></TableRow>
          ))}
        </TableBody>
      </Table>
    </StackedTable>
  </ThemeProvider>
);
const box = () => screen.getByRole('table').parentElement!;

describe('telefonda karta dönen tablo', () => {
  it('sığmayan tabloda her hücre kendi başlığını taşır; ad, grup satırı ve düğme başlıksızdır', () => {
    render(page());
    expect(box()).toHaveAttribute('data-telefon', 'kart');
    const label = (text: string) => screen.getAllByText(text)[0]!.getAttribute('data-baslik');
    expect(label('5')).toBe('Miktar');
    expect(label('Ürün 1')).toBeNull();
    expect(label('Sil')).toBeNull();
    expect(screen.getAllByText('–')[0]).not.toBeVisible();
    expect(screen.getByText('Alsancak').closest('tr')).toHaveAttribute('data-tek');
    expect(screen.getByRole('table', { name: 'Sayımlar' })).toBeInTheDocument();
  });

  it('sığan tablo ve geniş ekran olduğu gibi kalır', () => {
    setup(true, 0);
    const { unmount } = render(page());
    expect(box()).not.toHaveAttribute('data-telefon');
    unmount();
    setup(false, 900);
    render(page());
    expect(box()).not.toHaveAttribute('data-telefon');
    expect(screen.getAllByText('5')[0]).not.toHaveAttribute('data-baslik');
  });

  it('uzun tabloda satırlar düğmeyle eklenir; sonradan gelen satır da başlık alır', async () => {
    const { rerender } = render(page(2));
    expect(screen.queryByRole('button', { name: /Daha fazla/ })).toBeNull();
    rerender(page(69));
    await screen.findByRole('button', { name: 'Daha fazla göster (55)' });
    expect(screen.getByText('Ürün 60')).not.toBeVisible();
    await waitFor(() => expect(screen.getAllByText('5')[68]).toHaveAttribute('data-baslik', 'Miktar'));
    for (let i = 0; i < 4; i++) await userEvent.click(screen.getByRole('button', { name: /Daha fazla/ }));
    expect(screen.queryByRole('button', { name: /Daha fazla/ })).toBeNull();
    expect(screen.getByText('Ürün 60')).toBeVisible();
  });
});
