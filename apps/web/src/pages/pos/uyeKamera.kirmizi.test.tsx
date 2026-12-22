/** KIRMIZI: üye uygulamasında ekran yeniden çizilince kamera kapatılıp yeniden açılıyor (QrScan, `onCode` her çizimde yeni). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { SessionProvider } from '../../lib/session';
import { fakeApi } from '../../test/fakeApi';
import { kamerayiKaldir, sahteKamera, yayin } from '../../test/kamera';
import { type Extras, OrderSection } from './MemberAppExtras';

afterEach(kamerayiKaldir);
const bos = { catalog: [], redemptions: [], badges: [], suggestions: { again: [], discover: [] }, branches: [], profile: { birthMonth: null, birthDay: null, autoOff: false }, ratings: [], orders: [], rateWindowDays: 7 } as Extras;

it('tarama açıkken bağlantı alanına yazmak kamerayı yeniden açmaz', async () => {
  const kamera = sahteKamera();
  render(<QueryClientProvider client={new QueryClient()}><SessionProvider fetchImpl={fakeApi({}).fetchImpl}><OrderSection session="oturum" extras={bos} fakePay={false} /></SessionProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Masadaki kodu okut' }));
  const y = yayin();
  await kamera.izin.liste[0]!.tamam(y);
  fireEvent.change(screen.getByLabelText('Masa bağlantısı'), { target: { value: 'abc' } });
  expect(kamera.izin.iste).toHaveBeenCalledTimes(1);
  expect(y.acik()).toBe(true);
});
