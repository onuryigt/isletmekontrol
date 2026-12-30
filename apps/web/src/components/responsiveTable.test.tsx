import { Button, Table, TableBody, TableCell, TableRow, ThemeProvider } from '@mui/material';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeTheme } from '../theme';
import { CardSortControl, ResponsiveTable } from './ResponsiveTable';

type Row = { id: string; name: string; amount: string; note: string };
const rows: Row[] = [
  { id: 'a', name: 'Un', amount: '75,00 ₺', note: 'Kuru gıda' },
  { id: 'b', name: 'Süt', amount: '2.160,00 ₺', note: 'Süt ürünleri' },
];

const orig = window.matchMedia;
function setNarrow(narrow: boolean) {
  window.matchMedia = ((query: string) => ({ ...orig(query), matches: narrow && query.includes('max-width'), media: query })) as typeof window.matchMedia;
}

function List(props: { items?: Row[]; loading?: boolean; error?: unknown; onEdit?: (r: Row) => void; selected?: string[]; onSelect?: (id: string, v: boolean) => void; onOpen?: (r: Row) => void }) {
  const items = props.items ?? rows;
  return (
    <ThemeProvider theme={makeTheme('light')}>
      <ResponsiveTable
        label="Ürünler"
        rows={items}
        rowKey={(r) => r.id}
        loading={props.loading}
        error={props.error}
        empty="Kayıt yok"
        card={(r) => ({
          label: r.name,
          title: r.name,
          subtitle: r.note,
          amount: r.amount,
          amountLabel: 'Değer',
          fields: [{ label: 'Not', value: r.note }, false],
          select: props.onSelect && { checked: !!props.selected?.includes(r.id), onChange: (v) => props.onSelect!(r.id, v), label: `${r.name} seç` },
          onOpen: props.onOpen && (() => props.onOpen!(r)),
          actions: props.onEdit && (
            <Button size="small" onClick={() => props.onEdit!(r)} aria-label={`${r.name}: düzenle`}>
              Düzenle
            </Button>
          ),
        })}
      >
        <Table aria-label="Ürünler">
          <TableBody>
            {items.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{r.name}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ResponsiveTable>
    </ThemeProvider>
  );
}

describe('dar ekranda kart görünümü', () => {
  afterEach(() => {
    window.matchMedia = orig;
  });

  describe('geniş ekran', () => {
    beforeEach(() => setNarrow(false));
    it('sayfanın kendi tablosunu aynen çizer, kart listesi çıkmaz', () => {
      render(<List />);
      expect(screen.getByRole('table', { name: 'Ürünler' })).toBeInTheDocument();
      expect(screen.queryByRole('list', { name: 'Ürünler' })).toBeNull();
    });
  });

  describe('dar ekran (sm altı)', () => {
    beforeEach(() => setNarrow(true));

    it('her satır adlandırılmış bir kart olur; başlık, öne çıkan tutar ve etiket:değer alanları görünür', () => {
      render(<List />);
      expect(screen.queryByRole('table')).toBeNull();
      const list = screen.getByRole('list', { name: 'Ürünler' });
      const items = within(list).getAllByRole('listitem');
      expect(items).toHaveLength(2);
      const un = within(list).getByRole('listitem', { name: 'Un' });
      expect(within(un).getByText('75,00 ₺')).toBeInTheDocument();
      expect(within(un).getByText('Değer')).toBeInTheDocument();
      expect(within(un).getByText('Not')).toBeInTheDocument();
      expect(within(un).getAllByText('Kuru gıda').length).toBeGreaterThan(0);
    });

    it('satır eylemleri kartta erişilebilir adla çalışır', async () => {
      const onEdit = vi.fn();
      render(<List onEdit={onEdit} />);
      await userEvent.click(screen.getByRole('button', { name: 'Süt: düzenle' }));
      expect(onEdit).toHaveBeenCalledWith(rows[1]);
    });

    it('seçme kutusu ve tıklanabilir satır kartta korunur', async () => {
      const onSelect = vi.fn();
      const onOpen = vi.fn();
      render(<List onSelect={onSelect} onOpen={onOpen} selected={['a']} />);
      expect(screen.getByRole('checkbox', { name: 'Un seç' })).toBeChecked();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Süt seç' }));
      expect(onSelect).toHaveBeenCalledWith('b', true);
      await userEvent.click(screen.getByRole('button', { name: 'Süt: ayrıntıyı aç' }));
      expect(onOpen).toHaveBeenCalledWith(rows[1]);
    });

    it('boş, yükleniyor ve hata durumlarını gösterir', () => {
      const { rerender } = render(<List items={[]} />);
      expect(screen.getByText('Kayıt yok')).toBeInTheDocument();
      rerender(<List loading />);
      expect(screen.getByRole('status', { name: 'Ürünler yükleniyor' })).toBeInTheDocument();
      rerender(<List error={new Error('Bağlantı koptu')} />);
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.queryByRole('list')).toBeNull();
    });

    it('sıralama seçimi başlık tıklamasıyla aynı işlevi çağırır; yön düğmesi yönü değiştirir', async () => {
      const onSort = vi.fn();
      render(
        <ThemeProvider theme={makeTheme('light')}>
          <CardSortControl options={[{ key: 'name', label: 'Ürün' }, { key: 'value', label: 'Değer' }]} value="name" dir="asc" onSort={onSort} />
        </ThemeProvider>,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Sıralama yönü: artan. Değiştir' }));
      expect(onSort).toHaveBeenLastCalledWith('name');
      await userEvent.click(screen.getByRole('combobox', { name: 'Sırala' }));
      await userEvent.click(await screen.findByRole('option', { name: 'Değer' }));
      expect(onSort).toHaveBeenLastCalledWith('value');
    });
  });
});

describe('telefonda uzun liste', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => `Kayıt ${i + 1}`);
  const list = (n: number, narrow = true) => (
    <ResponsiveTable label="Kayıtlar" rows={rows(n)} rowKey={(r) => r} card={(r) => ({ title: r })} narrow={narrow}>
      <span>tablo</span>
    </ResponsiveTable>
  );

  it('ilk 30 kayıt görünür, kalanı düğmeyle eklenir, bitince düğme kalkar', async () => {
    render(list(75));
    expect(screen.getAllByRole('listitem')).toHaveLength(30);
    await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster (45)' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(60);
    await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster (15)' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(75);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('birkaç kayıt için düğme çıkmaz', () => {
    render(list(38));
    expect(screen.getAllByRole('listitem')).toHaveLength(38);
  });

  it('hepsi açıldıktan sonra gelen yeni sayfa da görünür', async () => {
    const { rerender } = render(list(50));
    await userEvent.click(screen.getByRole('button', { name: /Daha fazla/ }));
    rerender(list(100));
    expect(screen.getAllByRole('listitem')).toHaveLength(100);
  });
});
