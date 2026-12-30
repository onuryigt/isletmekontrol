import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { ProductLabel, labelResult } from './ProductLabel';
import type { PosApi } from './posApi';

function mount(kitchenPost = vi.fn(), status: object = { labelPrinterId: 'p' }) {
  const kitchenGet = vi.fn().mockResolvedValue(status);
  const api = { kitchenGet, kitchenPost } as unknown as PosApi;
  return render(<ProductLabel api={api} menuItemId="tea" onFatal={() => false} />);
}
const button = () => screen.findByRole('button', { name: 'Etiket bas' });
const printed = { id: 'a', status: 'PRINTED' };

it.each([{}, { labelPrinterId: null }, { labelPrinterId: '' }])('yazıcı bulunmadan işlem açılmaz %j', async status => {
  await act(async () => { mount(vi.fn(), status); });
  expect(screen.queryByText('Etiket bas')).toBeNull();
});

it('miktar sınırlarını korur, çift dokunma ve yanıt kaybında tek kimlik kullanır', async () => {
  const post = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValue({
    jobs: Array.from({ length: 12 }, (_, i) => ({ id: String(i), status: 'PENDING' })),
  });
  mount(post);
  const submit = await button();
  const input = screen.getByRole('textbox');
  for (const value of ['0', '101', '1.5', '', '1e1']) {
    fireEvent.change(input, { target: { value } });
    expect(submit).toBeDisabled();
  }
  fireEvent.change(input, { target: { value: '100' } });
  fireEvent.click(submit);
  fireEvent.click(submit);
  await screen.findByText('İş kuyruğa alındı.');
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0]).toEqual(['print/labels', { clientRequestId: expect.stringMatching(/^[\da-f-]{36}$/), copies: 100, menuItemId: 'tea' }]);
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
});

it.each(['offline', 'unmount'])('%s sonrasında yanıt kaybolursa yeniden yollamaz', async mode => {
  let reject!: (e: Error) => void;
  const post = vi.fn(() => new Promise((_, fail) => { reject = fail; }));
  const ui = mount(post);
  fireEvent.click(await button());
  if (mode === 'offline') fireEvent(window, new Event('offline'));
  else ui.unmount();
  await act(async () => reject(new TypeError()));
  expect(post).toHaveBeenCalledTimes(1);
  if (mode === 'offline') expect(screen.getByText(/Teslim belirsiz/)).toBeInTheDocument();
});

it.each([['POS_LABEL_PRINTER_REQUIRED', /Yazıcılar sayfasından/], ['POS_LABEL_ITEM', /menüde yok/]] as const)('%s tekrar denenmez', async (code, text) => {
  const post = vi.fn().mockRejectedValue(new ApiError(400, '', code));
  mount(post);
  fireEvent.click(await button());
  await screen.findByText(text);
  expect(post).toHaveBeenCalledTimes(1);
});

it('eksik, yinelenen veya karma işlerden baskı başarısı çıkarmaz', () => {
  expect(labelResult([printed], 10)).toBe('unknown');
  expect(labelResult([printed, printed], 10)).toBe('unknown');
  expect(labelResult([printed, { id: 'b', status: 'FAILED' }], 10)).toBe('unknown');
  expect(labelResult([{ ...printed, errorCode: 'DELIVERY_UNKNOWN' }], 1)).toBe('unknown');
  expect(labelResult([{ ...printed, retrying: true }], 1)).toBe('retrying');
  for (const [status, expected] of Object.entries({ PRINTED: 'done', PENDING: 'queued', DISPATCHED: 'sent', FAILED: 'failed', CANCELLED: 'cancelled', OTHER: 'unknown' })) {
    expect(labelResult([{ id: 'a', status }], 1)).toBe(expected);
  }
});

it('kapanan pencerede yanıt kaybolduğunda aynı üründe belirsiz baskıyı bildirir, başka ürünü durdurmaz', async () => {
  const requests = new Map();
  let fail!: (error: Error) => void;
  const post = vi.fn().mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }))
    .mockResolvedValue({ jobs: [printed] });
  const api = { kitchenGet: vi.fn().mockResolvedValue({ labelPrinterId: 'p' }), kitchenPost: post } as unknown as PosApi;
  const show = (id: string) => render(<ProductLabel api={api} menuItemId={id} requests={requests} onFatal={() => false}/>);
  const first = show('tea');
  fireEvent.click(await button());
  first.unmount();
  await act(async () => fail(new TypeError()));
  const other = show('coffee');
  fireEvent.click(await button());
  await screen.findByText('Baskı tamamlandı.');
  fireEvent(window, new Event('offline'));
  expect(screen.getByText('Baskı tamamlandı.')).toBeInTheDocument();
  other.unmount();
  const again = show('tea');
  await screen.findByText(/Teslim belirsiz/);
  expect(screen.queryByText('Etiket bas')).toBeNull();
  expect(post).toHaveBeenCalledTimes(2);
  again.unmount();
  show('tea');
  fireEvent.click(await button());
  await screen.findByText('Baskı tamamlandı.');
  expect(post.mock.calls[2][1].clientRequestId).not.toEqual(post.mock.calls[0][1].clientRequestId);
});
