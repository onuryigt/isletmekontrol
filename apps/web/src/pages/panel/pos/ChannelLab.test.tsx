import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { ChannelLab } from './ChannelLab';

const session = vi.hoisted(() => ({ api: { get: vi.fn(), put: vi.fn() }, accountId: 'a', user: { id: 'u' }, view: false }));
vi.mock('../../../lib/session', () => ({ useSession: () => session }));
const { api } = session;
const path = '/pos/onboarding/b/channel-lab';
const at = '2026-01-01T12:00:00Z';
const initial = {
  platform: 'GETIR', label: 'GetirYemek', enabled: false, revision: 0, checks: [] as { key: string; title: string; passed: boolean }[],
  localAt: null as string | null, stage: 'pending', field: 'pending', stageAt: null as string | null, fieldAt: null as string | null,
};
const local = { ...initial, revision: 1, checks: [{ key: 'repeat', title: 'Tekrar sipariş', passed: true }], localAt: at };
const done = { ...local, revision: 2, stage: 'passed', stageAt: at, field: 'passed', fieldAt: at };
const report = (first = initial, branchId = 'b') => ({
  branchId, channels: [first, { ...initial, platform: 'MIGROS', label: 'Migros Yemek' },
    { ...initial, platform: 'TRENDYOL', label: 'Trendyol Yemek' }, { ...initial, platform: 'YEMEKSEPETI', label: 'Yemeksepeti' }],
});
const button = (name: string | RegExp) => screen.getByRole('button', { name });
function setup() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const node = (id: string) => <QueryClientProvider client={client}>
    <ChannelLab branch={{ id, name: id, businessName: 'Test', businessId: 'f' }} />
  </QueryClientProvider>;
  const ui = render(node('b'));
  return { client, change: (id: string) => ui.rerender(node(id)), invalidate };
}

beforeEach(() => {
  session.view = false;
  session.accountId = 'a';
  api.get.mockReset().mockResolvedValue(report());
  api.put.mockReset();
});

describe('Entegrasyon test merkezi', () => {
  it('kapalı kanal için de yerel testi çalıştırır, resmî testi otomatik onaylamaz', async () => {
    api.put.mockResolvedValue(report(local));
    const { invalidate } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Yerel testi çalıştır' }));
    expect(await screen.findByText('Geçti · Tekrar sipariş')).toBeVisible();
    expect(api.put).toHaveBeenCalledTimes(1);
    expect(api.put).toHaveBeenCalledWith(path, { platform: 'GETIR', action: 'run', revision: 0 });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['field-trials', 'a', 'b'] });
    expect(screen.getByRole('link', { name: 'Şube saha testlerine git' })).toHaveAttribute('href', expect.stringContaining('adim=prova&sube=b#sube-saha-testleri'));
    fireEvent.click(button(/Migros Yemek/));
    expect(screen.queryByText('Geçti · Tekrar sipariş')).toBeNull();
    expect(screen.queryByText('Başarılı bildir')).toBeNull();
  });

  it.each([['Başarılı bildir', 'stagePassed', 'passed'], ['Sorun bildir', 'stageFailed', 'failed']])(
    '%s için açık kullanıcı teyidi bekler', async (label, action, stage) => {
      api.get.mockResolvedValue(report(local));
      api.put.mockResolvedValue(report({ ...local, revision: 2, stage, stageAt: at }));
      setup();
      fireEvent.click(await screen.findByRole('button', { name: label }));
      expect(button('Sonucu kaydet')).toBeDisabled();
      expect(api.put).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('checkbox', { name: /sipariş, kabul, iptal ve tekrarlanan/ }));
      fireEvent.click(button('Sonucu kaydet'));
      expect(api.put).toHaveBeenCalledWith(path, { platform: 'GETIR', action, revision: 1 });
      await waitFor(() => expect(button(label)).toBeDisabled());
      expect(api.put).toHaveBeenCalledTimes(1);
    });

  it.each([['Yeniden çalıştır', 'Testi tekrarla', 'run'], ['Sonuçları sıfırla', 'Sıfırla', 'reset']])(
    '%s öncesinde saha onayının kaybını açıklar, vazgeçince yazmaz', async (start, submit, action) => {
      api.get.mockResolvedValue(report(done));
      api.put.mockResolvedValue(report({ ...(action === 'run' ? local : initial), revision: 3 }));
      setup();
      fireEvent.click(await screen.findByRole('button', { name: start }));
      expect(screen.getByText(/resmî test ve saha onayları sıfırlanacak/)).toBeVisible();
      fireEvent.click(button('Vazgeç'));
      expect(api.put).not.toHaveBeenCalled();
      fireEvent.click(button(start));
      fireEvent.click(button(submit));
      expect(api.put).toHaveBeenCalledWith(path, { platform: 'GETIR', revision: 2, action });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

  it('eksik veya başarısız yerel kontrolle resmî kayıt sunmaz', async () => {
    api.get.mockResolvedValue(report({ ...local, checks: [{ ...local.checks[0], passed: false }] }));
    setup();
    expect(await screen.findByText('Kaldı · Tekrar sipariş')).toBeVisible();
    expect(screen.queryByText('Başarılı bildir')).toBeNull();
    expect(screen.queryByText('Sorun bildir')).toBeNull();
  });

  it('görüntüleme modunda kanal seçilebilir ama yazma işlemi sunulmaz', async () => {
    session.view = true;
    api.get.mockResolvedValue(report(done));
    setup();
    expect(await screen.findByText('Geçti · Tekrar sipariş')).toBeVisible();
    expect(screen.queryByText(/Yeniden çalıştır|Sonuçları sıfırla|Başarılı bildir|Sorun bildir/)).toBeNull();
    fireEvent.click(button(/Migros Yemek/));
    expect(screen.queryByText('Yerel testi çalıştır')).toBeNull();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('hesap ve şube değişimlerinde açık teyidi ve eski veriyi taşımaz', async () => {
    api.get.mockResolvedValueOnce(report(local)).mockResolvedValueOnce(report(initial, 'c')).mockResolvedValueOnce(report(done, 'c'));
    const { change } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Başarılı bildir' }));
    fireEvent.click(screen.getByRole('checkbox'));
    change('c');
    expect(await screen.findByRole('button', { name: 'Yerel testi çalıştır' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    session.accountId = 'other';
    change('c');
    expect(await screen.findByText('Geçti · Tekrar sipariş')).toBeVisible();
    expect(api.get).toHaveBeenCalledTimes(3);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('yanlış şube raporunu göstermez, yenileme ile kurtulur', async () => {
    api.get.mockResolvedValueOnce(report(done, 'other'));
    setup();
    expect(await screen.findByText('Entegrasyon testleri okunamadı.')).toBeVisible();
    expect(screen.queryByText('Geçti · Tekrar sipariş')).toBeNull();
    fireEvent.click(button('Kanalları yenile'));
    expect(await screen.findByRole('button', { name: 'Yerel testi çalıştır' })).toBeEnabled();
  });

  it('yerel kontrol olmadan resmî başarı gösteren tutarsız yanıtı reddeder', async () => {
    api.get.mockResolvedValue(report({ ...done, checks: [], localAt: null }));
    setup();
    expect(await screen.findByText('Entegrasyon testleri okunamadı.')).toBeVisible();
    expect(screen.queryByText('Başarılı')).toBeNull();
  });

  it('geciken yazma yanıtını diğer şubenin önbelleğine taşımaz', async () => {
    let finish!: (value: ReturnType<typeof report>) => void;
    api.get.mockResolvedValueOnce(report()).mockResolvedValueOnce(report(initial, 'c'));
    api.put.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { change, invalidate } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Yerel testi çalıştır' }));
    change('c');
    expect(await screen.findByRole('button', { name: 'Yerel testi çalıştır' })).toBeEnabled();
    finish(report(local));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['field-trials', 'a', 'b'] }));
    expect(screen.queryByText('Geçti · Tekrar sipariş')).toBeNull();
    expect(button('Yerel testi çalıştır')).toBeEnabled();
  });

  it('çakışmada yeniden yazmadan güncel durumu okur', async () => {
    api.get.mockResolvedValueOnce(report()).mockResolvedValueOnce(report(local));
    api.put.mockRejectedValue(new ApiError(409, 'Conflict'));
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Yerel testi çalıştır' }));
    expect(await screen.findByText(/başka bir oturumda değişti/)).toBeVisible();
    expect(await screen.findByText('Geçti · Tekrar sipariş')).toBeVisible();
    expect(api.put).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledTimes(2);
  });
});

describe('Test bağlantısı durumu', () => {
  it('yerel kontrollerden önce de mağaza eşleştirme gereksinimini bildirir', async () => {
    const row = { ...initial, tgoAccess: 'UNBOUND', tgoConfigured: false };
    api.get.mockResolvedValue(report(row));
    setup();
    expect(await screen.findByText(/test mağazası bağlanmamış/)).toBeVisible();
    expect(screen.queryByText('Test paketini oku')).toBeNull();
    fireEvent.click(button(/Migros Yemek/));
    expect(screen.queryByText(/test mağazası bağlanmamış/)).toBeNull();
  });
  it('eski yerel kontrolleri geçen kanalda hazır bağlantıyla sorguya izin vermez', async () => {
    const row = { ...local, tgoAccess: 'READY', tgoConfigured: true };
    api.get.mockResolvedValue(report(row));
    setup();
    expect(await screen.findByText(/Mağaza erişimi henüz doğrulanmadı/)).toBeVisible();
    expect(screen.queryByText('Test paketini oku')).toBeNull();
  });
});

describe('Yerel deneme modu', () => {
  function localReport(localOnly: boolean, failed = false) {
    const base = report();
    return { ...base, channels: base.channels.map(row => ({
      ...row, revision: failed ? 2 : 1, localAt: at, checks: [{ key: 'tgo_package', title: 'Test paketi', passed: true }],
      localOnly, stage: failed ? 'failed' : 'pending', stageAt: failed ? at : null,
      ...(row.platform === 'GETIR' && { tgoConfigured: !localOnly, tgoAccess: localOnly ? 'LOCAL_ONLY' : 'READY' }),
    })) };
  }
  it.each([['GETIR', /GetirYemek/], ['MIGROS', /Migros Yemek/]] as const)(
    '%s kanalında resmî başarı verilemez, sorun bildirilebilir', async (platform, label) => {
      api.get.mockResolvedValue(localReport(true));
      api.put.mockResolvedValue(localReport(true, true));
      setup();
      fireEvent.click(await screen.findByRole('button', { name: label }));
      expect(screen.getByText(/Yerel deneme modunda resmî test başarısı kaydedilemez/)).toBeVisible();
      expect(screen.queryByText('Başarılı bildir')).toBeNull();
      expect(screen.queryByText('Test paketini oku')).toBeNull();
      fireEvent.click(button('Sorun bildir'));
      expect(button('Sonucu kaydet')).toBeDisabled();
      fireEvent.click(screen.getByRole('checkbox', { name: /sorun tespit ettim/ }));
      fireEvent.click(button('Sonucu kaydet'));
      expect(api.put).toHaveBeenCalledWith(path, { action: 'stageFailed', platform, revision: 1 });
      expect(await screen.findByText('Sorun var')).toBeVisible();
    });

  it.each([/GetirYemek/, /Migros Yemek/])('yerel moda geçişte %s için açık başarı teyidini düşürür', async label => {
    api.get.mockResolvedValue(localReport(false));
    const { client } = setup();
    fireEvent.click(await screen.findByRole('button', { name: label }));
    fireEvent.click(button('Başarılı bildir'));
    fireEvent.click(screen.getByRole('checkbox'));
    expect(button('Sonucu kaydet')).toBeEnabled();
    act(() => { client.setQueryData(['channel-lab', 'a', 'b', 'u', false], localReport(true)); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText('Başarılı bildir')).toBeNull();
    fireEvent.click(button('Sorun bildir'));
    expect(button('Sonucu kaydet')).toBeDisabled();
    expect(api.put).not.toHaveBeenCalled();
  });
});
