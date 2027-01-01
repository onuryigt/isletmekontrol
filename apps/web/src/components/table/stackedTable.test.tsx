import { Table, TableBody, TableCell, TableHead, TableRow, TableSortLabel, ThemeProvider } from '@mui/material';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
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
  it('dört ve daha çok kısa değerli satır sıkışır; düğmeli, uzun ve boş hücre tek başına kalır', () => {
    const row = (name: string, cells: ReactNode[]) => <TableRow><TableCell>{name}</TableCell>{cells.map((c, i) => <TableCell key={i}>{c}</TableCell>)}</TableRow>;
    render(
      <ThemeProvider theme={makeTheme('light')}>
        <StackedTable>
          <Table>
            <TableHead>{row('Kişi', ['Gün', 'Net', 'Plan', 'Fark', 'Not', 'İşlem', 'Mola'])}</TableHead>
            <TableBody>
              {row('Ayşe', ['19', '138 sa', '176 sa', '-37 sa', 'Hafta sonu çalışmadı, izinliydi', <button key="b">Aç</button>, '–'])}
              {row('Berk', ['20', '155 sa', '177 sa', '–', '–', '–', '–'])}
            </TableBody>
          </Table>
        </StackedTable>
      </ThemeProvider>,
    );
    const ayse = screen.getByText('Ayşe').closest('tr')!;
    expect(ayse).toHaveAttribute('data-sik');
    expect([...ayse.cells].filter((c) => c.hasAttribute('data-kisa')).map((c) => c.textContent)).toEqual(['19', '138 sa', '176 sa', '-37 sa']);
    expect(screen.getByText('Berk').closest('tr')).not.toHaveAttribute('data-sik');
  });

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

  it('kesmeye toplam, açılan ayrıntı ve iç tablo girmez; ayrıntı üstündeki kayıtla birlikte saklanır', async () => {
    const long = (open: number) => (
      <ThemeProvider theme={makeTheme('light')}>
        <StackedTable>
          <Table aria-label="Günler">
            <TableHead><TableRow><TableCell>Gün</TableCell><TableCell>Tutar</TableCell></TableRow></TableHead>
            <TableBody>
              {Array.from({ length: 22 }, (_, i) => [
                <TableRow key={i}><TableCell>{`Gün ${i + 1}`}</TableCell><TableCell>5</TableCell></TableRow>,
                i + 1 === open && (
                  <TableRow key="a" data-satir="ayrinti"><TableCell colSpan={2}>
                    <table aria-label="Döküm"><tbody>{Array.from({ length: 31 }, (_x, n) => <tr key={n}><td>{`Saat ${n + 1}`}</td></tr>)}</tbody></table>
                  </TableCell></TableRow>
                ),
              ])}
              <TableRow data-satir="toplam"><TableCell>Toplam</TableCell><TableCell>110</TableCell></TableRow>
            </TableBody>
          </Table>
        </StackedTable>
      </ThemeProvider>
    );
    const { rerender } = render(long(0));
    const more = 'Daha fazla göster (7)';
    expect(await screen.findByRole('button', { name: more })).toBeInTheDocument();
    expect(screen.getByText('Toplam')).toBeVisible();
    expect(screen.getByText('Gün 16')).not.toBeVisible();
    rerender(long(15));
    expect(screen.getByText('Gün 15')).toBeVisible();
    expect(screen.getByText('Saat 31')).toBeVisible();
    expect(screen.getByRole('button', { name: more })).toBeInTheDocument();
    rerender(long(18));
    expect(screen.getByText('Saat 1')).not.toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: more }));
    expect(screen.getByText('Saat 1')).toBeVisible();
    expect(screen.getByText('Gün 22')).toBeVisible();
  });
});
