import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CheckResult } from '../../../lib/deviceCheck';
import { DeviceCheckButton } from './DeviceCheckDialog';

const net = vi.hoisted(() => vi.fn());
const hw = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/deviceCheck', async (load) => ({
  ...(await load<typeof import('../../../lib/deviceCheck')>()),
  browserCheck: () => ({ key: 'browser', state: 'OK', value: 'Gerekenlerin hepsi var' }),
  hardwareChecks: hw,
  networkChecks: net,
}));

const ok: CheckResult[] = [
  { key: 'clock', state: 'OK', value: 'Doğru' },
  { key: 'latency', state: 'OK', value: '40 ms' },
  { key: 'speed', state: 'UNKNOWN', value: '–' },
];

describe('DeviceCheckButton', () => {
  beforeEach(() => {
    net.mockReset().mockResolvedValue(ok);
    hw.mockReset().mockResolvedValue([{ key: 'cpu', state: 'OK', value: '8 çekirdek' }]);
  });

  it('açılınca dener, ölçülemeyeni uygun göstermez ve sonucu söyler', async () => {
    render(<DeviceCheckButton />);
    expect(net).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Bu cihazı dene' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Bu cihaz kasa olarak kullanılabilir/)).toBeInTheDocument();
    expect(within(within(dialog).getByRole('listitem', { name: 'İndirme hızı' })).getByText('Ölçülemedi')).toBeInTheDocument();
    expect(within(dialog).queryByText(/kabloyla/)).not.toBeInTheDocument();
  });

  it('zayıf ölçümde ne yapılacağını yazar; yeniden denenince sonuç değişir', async () => {
    net.mockResolvedValueOnce([{ key: 'latency', state: 'BAD', value: 'Sunucuya ulaşılamadı' }]);
    render(<DeviceCheckButton />);
    await userEvent.click(screen.getByRole('button', { name: 'Bu cihazı dene' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Bu cihaz kasa için uygun değil/)).toBeInTheDocument();
    expect(within(dialog).getByText(/kabloyla/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yeniden dene' }));
    await waitFor(() => expect(within(dialog).getByText(/Bu cihaz kasa olarak kullanılabilir/)).toBeInTheDocument());
    expect(net).toHaveBeenCalledTimes(2);
  });
});
