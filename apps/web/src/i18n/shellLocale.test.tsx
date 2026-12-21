/**
 * Sayfa gövdesi dışındaki görünür metinler etkin dilde: MUI bileşenlerinin
 * kendi metinleri (tablo sayfalama, Autocomplete) ve belge başlığı.
 */
import { TablePagination } from '@mui/material';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_TITLE, LanguageDirection, setLanguage } from './index';

function Table() {
  return (
    <LanguageDirection>
      <TablePagination component="div" count={25} page={0} rowsPerPage={10} onPageChange={() => undefined} />
    </LanguageDirection>
  );
}

describe('kabuk: MUI yerel ayarı ve belge başlığı', () => {
  afterEach(() => {
    document.title = '';
  });

  it('Türkçede tablo sayfalaması Türkçe', () => {
    render(<Table />);
    expect(screen.getByText(/Sayfa başına satır/)).toBeInTheDocument();
  });

  it('Almancada ve Arapçada tablo sayfalaması o dilde', async () => {
    await act(() => setLanguage('de', { remember: false }));
    const { unmount } = render(<Table />);
    expect(screen.getByText(/Zeilen pro Seite/)).toBeInTheDocument();
    unmount();
    await act(() => setLanguage('ar', { remember: false }));
    render(<Table />);
    expect(screen.queryByText(/Sayfa başına satır|Rows per page/)).not.toBeInTheDocument();
  });

  it('uygulamanın varsayılan belge başlığı etkin dilde; sayfanın kendi başlığına dokunulmaz', async () => {
    document.title = APP_TITLE;
    await act(() => setLanguage('en', { remember: false }));
    const { unmount } = render(<Table />);
    expect(document.title).toBe('İşletme Kontrol: business and branch management');
    unmount();
    expect(document.title).toBe(APP_TITLE);
    document.title = 'Fiyat listesi';
    render(<Table />);
    expect(document.title).toBe('Fiyat listesi');
  });
});
