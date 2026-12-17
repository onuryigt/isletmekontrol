import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { runChannelLab } from './channel-lab';
import { FakeProvider } from './drivers';

describe('Pazaryeri yerel sipariş provası', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it.each(['GETIR', 'YEMEKSEPETI', 'TRENDYOL', 'MIGROS'])('%s bağımsız ve tekrarlanabilir', async platform => {
    const network = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Ağ erişimi yasak'));
    const [first, second] = await Promise.all([runChannelLab(platform), runChannelLab(platform)]);
    expect(network).not.toHaveBeenCalled();
    expect(first).toEqual(second);
    expect(first.map(row => row.key)).toEqual(['mapping', 'unknown_code', 'approve', 'reject', 'cancel', 'delivery', 'retry',
      ...(['GETIR','TRENDYOL'].includes(platform)?['tgo_source','tgo_package','tgo_action','tgo_courier']:[]), 'conflict']);
    for (const row of first) expect(row).toEqual({ key: expect.any(String), title: expect.any(String), passed: true });
  });

  it.each(['', 'GETIR ', 'MOBILE', 'DELIVERY_HERO', 'HESAP_KURYE', 'FUUDY'])('%s için prova başlatılmaz', async platform => {
    await expect(runChannelLab(platform)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sürücü hatasını ilgili adımda tutar ve sonraki kontrolleri çalıştırır', async () => {
    jest.spyOn(FakeProvider.prototype, 'reject').mockRejectedValueOnce(new Error('gizli hata içeriği'));
    const result = await runChannelLab('GETIR');
    expect(result.filter(row => !row.passed)).toEqual([
      { key: 'reject', title: 'Bekleyen siparişi gerekçeyle reddetme', passed: false },
    ]);
    expect(result.at(-1)).toMatchObject({ key: 'conflict', passed: true });
    expect(JSON.stringify(result)).not.toMatch(/gizli|LAB-1|Soğansız/);
  });

  it('boş siparişi ve sürücüden sessizce dönen onayı başarı saymaz', async () => {
    jest.spyOn(FakeProvider.prototype, 'pullOrders').mockResolvedValueOnce([]);
    jest.spyOn(FakeProvider.prototype, 'accept').mockResolvedValueOnce(undefined);
    const result = await runChannelLab('MIGROS');
    expect(result.filter(row => !row.passed).map(row => row.key)).toEqual(['mapping', 'approve']);
  });
});
