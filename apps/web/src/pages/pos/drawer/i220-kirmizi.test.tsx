// KIRMIZI: 847f6d81 üzerinde hata gösterir, işlenmez. Çalıştırmak için apps/web/src/pages/pos/drawer/ altına kopyalayın.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { fakeApi, reply } from '../../../test/fakeApi';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../../lib/posTerminal';
import { PosScreen } from '../PosScreenPage';
import { Drawer, type DrawerView } from './Drawer';
import type { PosApi } from '../posApi';

const state = { from: '2026-01-02T02:00:00Z', to: '2026-01-03T02:00:00Z', timezone: 'Europe/Istanbul', day: '2026-01-02', id: 'd',
  session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Ayşe' }, closed: false, suggested: 0, canReport: true, canApprove: false, canOpenDrawer: true,
  control: { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 }, people: [], terminals: [], expenses: [],
  categories: [{ id: 'cat', name: 'Sarf' }], denominations: [50000], timeline: [] };
const lost = () => new ApiError(0, 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.');
function show(initial: DrawerView) {
  const get = vi.fn().mockResolvedValue(state);
  const post = vi.fn().mockResolvedValue({ id: 'g' });
  const photo = vi.fn().mockResolvedValue(undefined);
  render(<Drawer api={{ drawer: { get, post, photo } } as unknown as PosApi} memberId="u" initial={initial} dismiss={vi.fn()} lock={vi.fn()} onDayEnd={async r => { await r; }}/>);
  return { get, post, photo };
}

it('kabul edilmiş kapanışın yanıtı kaybolunca ekran sonucun belirsiz olduğunu söyler', async () => {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ sessionToken: 'pss', expiresAt: new Date(Date.now() + 3600_000).toISOString(), staff: { membershipId: 'u', name: 'Ayşe', initials: 'A' } }));
  window.history.replaceState(null, '', '/satis?ekran=kasa');
  let closed = false;
  const api = fakeApi({
    'GET /pos/terminal': { terminal: { id: 't', name: 'Kasa 1', branchName: 'Şube', businessName: 'Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' }, staff: [] },
    'GET /pos/menu/terminal': { menuId: 'm', menuName: 'M', version: 1, channel: 'TABLE', currency: 'TRY', categories: [], items: [], optionGroups: [], paymentMethods: [], etag: 'x', generatedAt: '2026-01-02T02:00:00Z', outOfStock: [] },
    'GET /pos/day-end': () => closed ? reply(401, { code: 'POS_SESSION_REQUIRED', message: 'Oturum kapalı.' }) : state,
    'POST /pos/day-end': () => {
      if (closed) return reply(401, { code: 'POS_SESSION_REQUIRED', message: 'Oturum kapalı.' });
      closed = true;
      throw new TypeError('Failed to fetch');
    },
  } as never);
  render(<PosScreen fetchImpl={api.fetchImpl} retryDelays={[5, 5]}/>);
  fireEvent.click(await screen.findByRole('tab', { name: 'Gün sonu' }, { timeout: 20000 }));
  fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
  await waitFor(() => expect(api.find('POST', '/pos/day-end')).toHaveLength(1));
  const seen = (await screen.findAllByRole('alert')).map(a => a.textContent).join(' | ');
  process.stdout.write('EKRAN 1: ' + seen + '\n');
  fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
  await waitFor(() => expect(api.find('POST', '/pos/day-end')).toHaveLength(2));
  await waitFor(() => expect(document.body.textContent).toMatch(/yeniden giriş|Kim satış/));
  process.stdout.write('EKRAN 2: ' + screen.queryAllByRole('alert').map(a => a.textContent).join(' | ') + ' PIN:' + !!screen.queryByText(/Kim satış/) + '\n');
  expect(seen).toMatch(/kapanış.*(belirsiz|kaydedilmiş olabilir|bilinmiyor)/i);
});

it('gider kaydedilip liste yenilenemezse seçilen fiş fotoğrafı yine yüklenir ve kayıt bildirilir', async () => {
  const { get, post, photo } = show('expense');
  await screen.findByLabelText('Gider tutarı (₺)');
  fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '10' } });
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'fis.jpg', { type: 'image/jpeg' })] } });
  get.mockRejectedValueOnce(lost());
  fireEvent.click(screen.getByRole('button', { name: 'Gider ekle' }));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  const text = (await screen.findByRole('alert')).textContent;
  process.stdout.write('GIDER: ' + text + ' foto:' + photo.mock.calls.length + '\n');
  expect(photo).toHaveBeenCalledOnce();
});

it('kasa başka cihazda kapanınca "yeni sayım için tutarları girin" denmez', async () => {
  const { get } = show('close');
  await screen.findByText('Sayımı kaydet ve Z al');
  get.mockResolvedValue({ ...state, session: null, closed: true });
  fireEvent.click(screen.getByText('Yenile'));
  expect(await screen.findByText('Bu iş günü kapandı.')).toBeVisible();
  expect(screen.queryByText(/Yeni sayım için tutarları tekrar girin/)).toBeNull();
});
