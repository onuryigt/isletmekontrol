import { fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { page, PageBoundary } from './PageBoundary';

const reload = vi.fn();
const real = page.reload;
beforeEach(() => {
  sessionStorage.clear();
  reload.mockReset();
  page.reload = reload;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  page.reload = real;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const missing = new TypeError('Failed to fetch dynamically imported module: https://x/assets/A-1.js');
function Broken({ error }: { error: Error }): never {
  throw error;
}
const open = (path: string, error: Error) => render(
  <MemoryRouter initialEntries={[path]}>
    <Link to="/panel/saglam">Başka sayfa</Link>
    <PageBoundary>
      <Routes>
        <Route path="/panel/saglam" element={<p>Açıldı</p>} />
        <Route path="*" element={<Broken error={error} />} />
      </Routes>
    </PageBoundary>
  </MemoryRouter>,
);

it('dosyası inmeyen sayfa bir kez kendiliğinden yenilenir; yine inmezse düğme çıkar', () => {
  const first = open('/panel/x', missing);
  expect(reload).toHaveBeenCalledTimes(1);
  first.unmount();
  open('/panel/x', missing);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('alert')).toHaveTextContent('Sayfa açılamadı');
  fireEvent.click(screen.getByRole('button', { name: 'Sayfayı yenile' }));
  expect(reload).toHaveBeenCalledTimes(2);
});

it('satış ekranı ve başka hatalar kendiliğinden yenilenmez', () => {
  open('/satis', missing).unmount();
  open('/panel/x', new Error('boş değer'));
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('Bu sayfada bir sorun oluştu');
});

it('başka sayfaya geçilince hata kalkar', () => {
  open('/panel/x', new Error('boş değer'));
  fireEvent.click(screen.getByRole('link', { name: 'Başka sayfa' }));
  expect(screen.getByText('Açıldı')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('açık duran sayfanın sonradan istediği parça inmezse sayfa haber vermeden yenilenmez', () => {
  vi.useFakeTimers();
  function Late() {
    return <Part broken={false} />;
  }
  function Part({ broken }: { broken: boolean }) {
    if (broken) throw missing;
    return <p>Form</p>;
  }
  const view = (broken: boolean) => <MemoryRouter initialEntries={['/panel/form']}><PageBoundary>{broken ? <Part broken /> : <Late />}</PageBoundary></MemoryRouter>;
  const { rerender } = render(view(false));
  vi.advanceTimersByTime(11_000);
  rerender(view(true));
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('Sayfa açılamadı');
});

it('pencere içindeki hata, pencereyi kapatan satırı da gösterir', () => {
  render(
    <MemoryRouter initialEntries={['/panel']}>
      <PageBoundary auto={false} head={<button>Kapat</button>}><Broken error={missing} /></PageBoundary>
    </MemoryRouter>,
  );
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Kapat' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Sayfayı yenile' })).toBeVisible();
});
