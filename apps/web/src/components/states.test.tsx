import { Box, Button, ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError, toApiError } from '../api/client';
import { touchTargetsSx } from '../design/touch';
import { makeTheme } from '../theme';
import { EmptyState, ErrorAlert, errorText, Loading, OFFLINE_TEXT } from './common';
import { OfflineBanner } from './OfflineBanner';

const themed = (ui: React.ReactNode, qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={makeTheme('light')}>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );

describe('hata metinleri', () => {
  it('sunucuya hiç ulaşılamayınca bağlantıyı kontrol etmeyi söyler', () => {
    expect(errorText(new TypeError('Failed to fetch'))).toBe(OFFLINE_TEXT) // Türkçe varsayılan: çeviri kaynak metinle aynı;
  });

  it('500 hatasında İngilizce sunucu metni yerine Türkçe açıklama verir', async () => {
    const res = new Response(JSON.stringify({ statusCode: 500, message: 'Internal server error' }), { status: 500 });
    expect((await toApiError(res)).message).toBe('Sistemde geçici bir sorun var. Biraz sonra tekrar deneyin.');
  });

  it('sunucunun Türkçe 503 açıklamasını korur', async () => {
    const res = new Response(JSON.stringify({ statusCode: 503, message: 'Ödeme altyapısı henüz bağlanmadı.' }), { status: 503 });
    expect((await toApiError(res)).message).toBe('Ödeme altyapısı henüz bağlanmadı.');
  });

  it('gövdesiz 502 için anlaşılır metin verir', async () => {
    expect((await toApiError(new Response('<html>', { status: 502 }))).message).toBe('Sistem şu an yanıt vermiyor. Biraz sonra tekrar deneyin.');
  });
});

describe('hata kutusu', () => {
  it('sorgu hatasında "Tekrar dene" sorguyu yeniden çalıştırır', async () => {
    let calls = 0;
    function Probe() {
      const q = useQuery({
        queryKey: ['probe'],
        queryFn: async () => {
          calls += 1;
          if (calls === 1) throw new ApiError(500, 'Sistemde geçici bir sorun var. Biraz sonra tekrar deneyin.');
          return 'tamam';
        },
      });
      return q.data ? <p>{q.data}</p> : <ErrorAlert error={q.error} />;
    }
    themed(<Probe />);
    await userEvent.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
    expect(await screen.findByText('tamam')).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it('kayıt hatasında yeniden deneme düğmesi göstermez', () => {
    themed(<ErrorAlert error={new ApiError(409, 'Bu kayıt başka bir kayıtla çakışıyor.')} />);
    expect(screen.getByText('Bu kayıt başka bir kayıtla çakışıyor.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument();
  });

  it('verilen onRetry ile düğme çıkar', async () => {
    const retry = vi.fn();
    themed(<ErrorAlert error={new TypeError('Failed to fetch')} onRetry={retry} />);
    await userEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    expect(retry).toHaveBeenCalledOnce();
  });
});

describe('yükleniyor ve boş durum', () => {
  it('yükleniyor iskeleti erişilebilir bir durum bildirir', () => {
    themed(<Loading label="Vardiyalar yükleniyor" />);
    expect(screen.getByRole('status', { name: 'Vardiyalar yükleniyor' })).toBeInTheDocument();
  });

  it('boş durum başlığı, açıklamayı ve ilk adımı gösterir', () => {
    themed(<EmptyState title="Henüz vardiya yok" text="İlk vardiyayı ekleyerek başlayın." action={<Button>Vardiya ekle</Button>} />);
    expect(screen.getByText('Henüz vardiya yok')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vardiya ekle' })).toBeInTheDocument();
  });
});

describe('personel uygulaması', () => {
  afterEach(() => vi.restoreAllMocks());

  it('bağlantı koptuğunda uyarı şeridi çıkar, gelince kaybolur', () => {
    themed(<OfflineBanner />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(screen.getByRole('alert')).toHaveTextContent('İnternet bağlantısı yok');
    online.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('küçük düğmeler de en az 44 px dokunma alanı alır', async () => {
    themed(
      <Box sx={touchTargetsSx}>
        <Button size="small">İptal et</Button>
      </Box>,
    );
    const button = screen.getByRole('button', { name: 'İptal et' });
    // jsdom seçici önceliğini hesaplamaz; kuralın düğmeyi tuttuğunu ve temanın
    // tek sınıflı küçük düğme kuralından güçlü olduğunu doğrudan denetleriz.
    const rules = Array.from(document.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules)) as CSSStyleRule[];
    const touch = rules.filter((r) => r.style?.getPropertyValue('min-height') === '44px' && r.selectorText?.split(',').some((sel) => button.matches(sel.trim())));
    expect(touch.length).toBeGreaterThan(0);
    const sel = touch[0].selectorText.split(',').find((x) => button.matches(x.trim()))!;
    expect((sel.match(/\./g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});
