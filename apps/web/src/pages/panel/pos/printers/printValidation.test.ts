import { expect, it } from 'vitest';
import { deviceProblem, routeProblem, stationProblem } from './printValidation';

const device = { name: 'Bar', kind: 'PRINTER', connection: 'NETWORK', port: 9100, host: '192.168.0.1', usbName: '', copies: 1 };

it('ağ yazıcısında geçerli cihaz adı veya IPv4, port ve kopya sayısı ister', () => {
  expect(deviceProblem(device)).toBeUndefined();
  expect(deviceProblem({ ...device, host: 'bar-2.local' })).toBeUndefined();
  for (const host of ['192.168.0.256', '', 'https://bar/', '.local', 'a..b', '192.168.1']) {
    expect(deviceProblem({ ...device, host })).toMatch(/IP/);
  }
  for (const port of [0, 1.5, 65536]) expect(deviceProblem({ ...device, port })).toMatch(/Port/);
  expect(deviceProblem({ ...device, copies: 6 })).toMatch(/Kopya/);
});

it('USB bağlantısında köprüdeki adı ister, mutfak ekranında baskı ayarlarını yok sayar', () => {
  expect(deviceProblem({ ...device, connection: 'USB', usbName: '   ' })).toMatch(/USB/);
  expect(deviceProblem({ ...device, kind: 'KDS', port: 0, host: '', copies: 0 })).toBeUndefined();
});

it('istasyon hedefini ve cihaz sınırlarını doğrular', () => {
  expect(stationProblem({ name: 'Bar', targetMinutes: 5, warnMinutes: 6 })).toMatch(/uzun/);
  expect(stationProblem({ name: 'Bar', targetMinutes: 5, warnMinutes: 5 })).toBeUndefined();
  expect(stationProblem({ name: 'Bar', targetMinutes: 0, warnMinutes: 0 })).toMatch(/240/);
  const ids = Array.from({ length: 10 }, (_, i) => String(i));
  expect(routeProblem({ stationIds: ids, printerIds: ids })).toBeUndefined();
  expect(routeProblem({ stationIds: ids, printerIds: [...ids, 'x'] })).toMatch(/10 cihaz/);
});
