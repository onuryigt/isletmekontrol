/** 51. aşama ortak desenleri: dışa aktarma menüsü, arşiv anahtarı ve adreste süzgeç. */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { ArchiveToggle, type ArchiveView, isArchiveView, splitArchived } from './ArchiveToggle';
import { ExportMenu } from './ExportMenu';
import { toExportTable } from './exportTable';
import { useUrlFilters } from './useUrlFilters';

const saved = vi.hoisted(() => [] as { blob: Blob; name: string }[]);
vi.mock('../../lib/download', () => ({ saveBlob: (blob: Blob, name: string) => saved.push({ blob, name }) }));

const blobText = (b: Blob) =>
  new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsText(b);
  });

describe('ExportMenu', () => {
  it('ekrandaki satırları seçilen biçimde indirir', async () => {
    const user = userEvent.setup();
    const rows = [{ ad: 'Ece', saat: 7.5 }];
    render(<ExportMenu table={() => toExportTable('Puantaj', [{ header: 'Ad', value: (r: (typeof rows)[number]) => r.ad }, { header: 'Saat', value: (r) => r.saat }], rows)} formats={['xlsx', 'csv']} />);
    await user.click(screen.getByRole('button', { name: 'Dışa aktar' }));
    expect(screen.queryByRole('menuitem', { name: /Yazdır/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: /CSV/ }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toMatch(/^Puantaj \d{4}-\d{2}-\d{2}\.csv$/);
    expect(await blobText(saved[0]!.blob)).toContain('Ece;7,5');
    await user.click(screen.getByRole('button', { name: 'Dışa aktar' }));
    await user.click(screen.getByRole('menuitem', { name: /Excel/ }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]!.name.endsWith('.xlsx')).toBe(true);
  });
});

describe('ArchiveToggle', () => {
  it('etkin ve arşiv görünümünü ayırır, sayıları yazar', async () => {
    const user = userEvent.setup();
    const rows = [{ id: 'a', archivedAt: null }, { id: 'b', archivedAt: '2026-12-01T00:00:00Z' }, { id: 'c' }];
    function Harness() {
      const [view, setView] = useState<ArchiveView>('active');
      const shown = splitArchived(rows, view);
      return (
        <>
          <ArchiveToggle value={view} onChange={setView} counts={{ active: 2, archived: 1 }} />
          <p>{shown.map((r) => r.id).join(',')}</p>
        </>
      );
    }
    render(<Harness />);
    expect(screen.getByText('a,c')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Arşiv (1)' }));
    expect(screen.getByText('b')).toBeInTheDocument();
    expect(isArchiveView('archived')).toBe(true);
    expect(isArchiveView('x')).toBe(false);
  });
});

describe('useUrlFilters', () => {
  it('varsayılanı adrese yazmaz, geçersiz değeri yok sayar, temizler', async () => {
    const user = userEvent.setup();
    function Harness() {
      const f = useUrlFilters({ durum: { default: 'hepsi', valid: (v) => ['hepsi', 'acik', 'kapali'].includes(v) }, ara: { default: '' } });
      const loc = useLocation();
      return (
        <>
          <span data-testid="search">{loc.search}</span>
          <span data-testid="values">{`${f.values.durum}|${f.values.ara}|${f.active}`}</span>
          <button onClick={() => f.set({ durum: 'acik', ara: 'ece' })}>Süz</button>
          <button onClick={() => f.set({ durum: 'hepsi' })}>Hepsi</button>
          <button onClick={() => f.reset()}>Temizle</button>
        </>
      );
    }
    render(
      <MemoryRouter initialEntries={['/liste?durum=yanlis&ara=x']}>
        <Harness />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('values')).toHaveTextContent('hepsi|x|1');
    await user.click(screen.getByRole('button', { name: 'Süz' }));
    expect(screen.getByTestId('search')).toHaveTextContent('?durum=acik&ara=ece');
    expect(screen.getByTestId('values')).toHaveTextContent('acik|ece|2');
    await user.click(screen.getByRole('button', { name: 'Hepsi' }));
    expect(screen.getByTestId('search')).toHaveTextContent('?ara=ece');
    await user.click(screen.getByRole('button', { name: 'Temizle' }));
    expect(screen.getByTestId('search')).toBeEmptyDOMElement();
  });
});
