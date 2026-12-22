// KIRMIZI / deneme: işlenmez.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { fakeApi, reply } from '../../../test/fakeApi';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../../lib/posTerminal';
import { PosScreen } from '../PosScreenPage';
import { Drawer } from './Drawer';
import type { PosApi } from '../posApi';
const state = { from: '2026-01-02T02:00:00Z', to: '2026-01-03T02:00:00Z', timezone: 'Europe/Istanbul', day: '2026-01-02', id: 'd',
  session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Ayşe' }, closed: false, suggested: 0, canReport: true, canApprove: false, canOpenDrawer: true,
  control: { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 }, people: [], terminals: [], expenses: [],
  categories: [{ id: 'cat', name: 'Sarf' }], denominations: [50000], timeline: [] };
it.each([['yanıt kaybolur', 0], ['sunucu geç yanıt verir', 400]])('%s: diğer uçlar da 401 verir', async (name, late) => {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ sessionToken: 'pss', expiresAt: new Date(Date.now() + 3600_000).toISOString(), staff: { membershipId: 'u', name: 'Ayşe', initials: 'A' } }));
  window.history.replaceState(null, '', '/satis?ekran=kasa');
  let closed = false;
  const no = () => reply(401, { code: 'POS_SESSION_REQUIRED', message: 'Oturum kapalı.' });
  const api = fakeApi({
    'GET /pos/terminal': { terminal: { id: 't', name: 'Kasa 1', branchName: 'Şube', businessName: 'Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' }, staff: [] },
    'GET /pos/menu/terminal': { menuId: 'm', menuName: 'M', version: 1, channel: 'TABLE', currency: 'TRY', categories: [], items: [], optionGroups: [], paymentMethods: [], etag: 'x', generatedAt: '2026-01-02T02:00:00Z', outOfStock: [] },
    'GET /pos/floor': () => closed ? no() : reply(404, {}),
    'GET /pos/day-end': () => closed ? no() : state,
    'POST /pos/day-end': async () => { if (closed) return no(); closed = true; if (!late) throw new TypeError('Failed to fetch'); await new Promise(r => setTimeout(r, late)); return {}; },
  } as never);
  // Gerçek fetch gibi: iptal sinyali isteği düşürür.
  const fetchImpl = ((u: RequestInfo, i?: RequestInit) => Promise.race([closed && /approvals|inbox|stream/.test(String(u)) ? Promise.resolve(new Response(JSON.stringify(no().body), { status: 401, headers: { 'Content-Type': 'application/json' } })) : api.fetchImpl(u, i), new Promise((_, bad) => i?.signal?.addEventListener('abort', () => bad(new DOMException('x', 'AbortError'))))])) as typeof fetch;
  render(<PosScreen fetchImpl={fetchImpl} retryDelays={[5, 5]} connectivity={late ? { requestTimeoutMs: 100 } : undefined}/>);
  fireEvent.click(await screen.findByRole('tab', { name: 'Gün sonu' }, { timeout: 20000 }));
  fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
  await waitFor(() => expect(api.find('POST', '/pos/day-end')).toHaveLength(1));
  const n = api.calls.length;
  const said = await screen.findByText(/Sunucuya ulaşılamadı|zamanında/);
  process.stdout.write(`${name} İLK: ${said.textContent}\n`);
  await new Promise(r => setTimeout(r, 8000));
  process.stdout.write(`${name} 8sn sonra: sayım=${!!screen.queryByText('Sayımı kaydet ve Z al')} oturum=${!!sessionStorage.getItem(POS_SESSION_KEY)} yeni istekler=${api.calls.slice(n).map(c => c.method + c.path).join(',')}\n`);
  process.stdout.write('METIN ' + document.body.textContent!.slice(0, 200) + '\n');
}, 60000);
it('para çıkışının yanıtı kaybolup yeniden Kaydet denince ikinci istek ayırt edilebilir', async () => {
  const post = vi.fn().mockRejectedValueOnce(new ApiError(0, 'Sunucuya ulaşılamadı.')).mockResolvedValue({ ok: true });
  render(<Drawer api={{ drawer: { get: vi.fn().mockResolvedValue(state), post } } as unknown as PosApi} memberId="u" initial="cash" dismiss={vi.fn()} lock={vi.fn()} onDayEnd={vi.fn()}/>);
  fireEvent.click(await screen.findByText('Para çıkışı'));
  fireEvent.change(screen.getByLabelText('Tutar (₺)'), { target: { value: '75' } });
  fireEvent.change(screen.getByLabelText('Neden'), { target: { value: 'Market' } });
  fireEvent.click(screen.getByText('Kaydet'));
  await screen.findByText('Sunucuya ulaşılamadı.');
  fireEvent.click(screen.getByText('Kaydet'));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  process.stdout.write('HAREKET ' + JSON.stringify(post.mock.calls) + '\n');
  expect(post.mock.calls[0][1]).toHaveProperty('clientRequestId');
});
