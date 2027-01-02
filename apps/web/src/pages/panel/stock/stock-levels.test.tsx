import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRANCH_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { ADET, G, KG, WH_MAIN, WH_BAR, baseRoutes, branchManagerAccess, levels, lookup, signedIn, stockAccess, wasteList, wasteOnlyAccess } from './fixtures';

describe('stok durumu', () => {
  it('bildirimden gelen adres kritik süzgeciyle açılır; depo sütunları ve değer görünür', async () => {
    const { api } = renderApp(`/panel/stok/durum?sube=${BRANCH_ID}&kritik=1`, { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels() } });
    const table = await screen.findByRole('table', { name: 'Stok durumu' });
    const call = api.find('GET', '/stock/levels').at(-1)!;
    expect(call.query.get('critical')).toBe('true');
    expect(call.query.get('branchId')).toBe(BRANCH_ID);
    expect(within(table).getByRole('columnheader', { name: 'Ana depo' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Bar deposu' })).toBeInTheDocument();
    expect(within(table).getByText('2,5 kg')).toBeInTheDocument();
    expect(within(table).getByText('0,5 kg')).toBeInTheDocument();
    expect(within(table).getByText('3 kg')).toBeInTheDocument();
    expect(within(table).getByText('Kritik')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Stok değeri' })).getByText(/75,00/)).toBeInTheDocument();
  });

  it('stok değeri neden değişti: farkı nedenlere ayırır, gün adreste kalır, süzgeç varken yanlış toplam gösterecek bağlantı vermez', async () => {
    const user = userEvent.setup();
    const G = { id: 'u-g', name: 'Gram', abbreviation: 'g', family: 'MASS', factor: 1 }; // i18n-ignore: test verisi
    const why = (days: number) => ({
      days, from: '2026-11-13', firstDay: '2026-11-14', to: '2026-12-13', before: 10_000, after: 7_500, diff: -2_500, unpriced: 2,
      effects: [{ key: 'sale', effect: -5_000, products: 3 }, { key: 'price', effect: 2_500, products: 1 }],
      products: { items: [{ productId: 'p-un', productName: 'Un', unit: G, displayUnit: null, before: { quantity: 5000, cost: 2, value: 10_000 }, after: { quantity: 3000, cost: 2.5, value: 7_500 }, diff: -2_500, cause: 'sale' }], rest: { count: 0, diff: 0 } },
    });
    const { api } = renderApp(`/panel/stok/durum?sube=${BRANCH_ID}`, { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels/value-why': (r: { query: URLSearchParams }) => reply(200, why(Number(r.query.get('days')))), 'GET /stock/levels': levels() } });
    await user.click(await screen.findByRole('button', { name: 'Stok değeri neden değişti?' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stok değeri neden değişti?' });
    expect(await within(dialog).findByText('₺25,00 az')).toBeInTheDocument();
    expect(within(dialog).getByText('13 Kas 2026 gün sonu ile bugün kıyaslandı')).toBeInTheDocument();
    expect(within(dialog).getByText('5.000 g idi, 3.000 g oldu · alış fiyatı %25 arttı')).toBeInTheDocument();
    expect(within(dialog).getByText(/2 ürünün alış fiyatı yok/)).toBeInTheDocument();
    const link = within(dialog).getByRole('link', { name: 'Satış' }).getAttribute('href')!;
    expect(Object.fromEntries(new URL(link, 'http://x').searchParams)).toEqual({ sube: BRANCH_ID, tur: 'SALE,SALE_REVERSAL', bas: '2026-11-14', bit: '2026-12-13' });
    expect(within(dialog).queryByRole('link', { name: 'Alış fiyatının değişmesi' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '90 gün önce' }));
    await waitFor(() => expect(api.find('GET', '/stock/levels/value-why').at(-1)!.query.get('days')).toBe('90'));
    expect(api.find('GET', '/stock/levels/value-why')[0].query.get('days')).toBe('30');
    await user.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('stok değeri neden değişti: kategori seçiliyken hareketlere bağlantı yoktur', async () => {
    renderApp(`/panel/stok/durum?sube=${BRANCH_ID}&kategori=c-kuru&neden=7`, {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels/value-why': { days: 7, from: '2026-12-06', firstDay: '2026-12-07', to: '2026-12-13', before: 0, after: 500, diff: 500, unpriced: 0, effects: [{ key: 'purchase', effect: 500, products: 1 }], products: { items: [], rest: { count: 0, diff: 0 } } }, 'GET /stock/levels': levels() },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Stok değeri neden değişti?' });
    expect(await within(dialog).findByText('Alış ve giriş')).toBeInTheDocument();
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
  });

  it('satırdan düzeltme gerekçe ister ve hareket olarak kaydedilir', async () => {
    let lost = true;
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/durum', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(), 'POST /stock/adjustments': () => (lost ? reply(504, {}) : { changed: true, movementId: 'm-9', quantity: 2000, difference: -500 }) },
    });
    await screen.findByRole('table', { name: 'Stok durumu' });
    await user.click(screen.getByRole('button', { name: 'Un: miktarı düzelt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stok düzeltmesi' });
    await user.click(within(dialog).getByLabelText(/Depo/));
    await user.click(await screen.findByRole('option', { name: /Ana depo/ }));
    expect(within(dialog).getByText(/şimdiki miktar: 2,5 kg/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Yeni miktar/), '2');
    // 2 kg = 2.000 g; depoda 2.500 g var: fark −500 g.
    expect(within(dialog).getByText(/Fark: -500 g/)).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText(/Düzeltme nedeni/));
    await user.click(await screen.findByRole('option', { name: 'Diğer' }));
    await user.click(within(dialog).getByRole('button', { name: 'Düzeltmeyi kaydet' }));
    expect(within(dialog).getByText('Neden "Diğer" ise açıklama yazın.')).toBeInTheDocument();
    expect(api.find('POST', '/stock/adjustments')).toHaveLength(0);
    await user.click(within(dialog).getByLabelText(/Açıklama/));
    await user.paste('Çuval yırtıldı');
    await user.click(within(dialog).getByRole('button', { name: 'Düzeltmeyi kaydet' }));
    // Yanıt kayboldu: aynı istek kimliğiyle yeniden gider, araya giren satış geri alınmaz.
    expect(await within(dialog).findByText(/ikinci kayıt açılmaz/)).toBeInTheDocument();
    lost = false;
    await user.click(within(dialog).getByRole('button', { name: 'Düzeltmeyi kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/adjustments')).toHaveLength(2));
    const [first, second] = api.find('POST', '/stock/adjustments').map((c) => c.body as { clientRequestId: string });
    expect(second).toEqual({ clientRequestId: first.clientRequestId, warehouseId: WH_MAIN, productId: 'p-un', newQuantity: 2, unitId: 'u-kg', reasonCode: 'OTHER', note: 'Çuval yırtıldı' });
  });

  it('depoyu sıfırlama yazılı onay ve gerekçe olmadan gönderilemez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/durum', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(), 'POST /stock/reset': { productCount: 1, valueBefore: 6250, batchId: 'b-1' } },
    });
    await screen.findByRole('table', { name: 'Stok durumu' });
    await user.click(screen.getByRole('button', { name: 'Depoyu sıfırla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Depo stoğunu sıfırla' });
    const submit = within(dialog).getByRole('button', { name: 'Depoyu sıfırla' });
    expect(submit).toBeDisabled();
    await user.click(within(dialog).getByLabelText(/Depo/));
    await user.click(await screen.findByRole('option', { name: /Ana depo/ }));
    await user.click(within(dialog).getByLabelText(/Gerekçe/));
    await user.paste('Sezon kapanışı sayımı');
    await user.click(within(dialog).getByLabelText(/Onaylamak için SIFIRLA yazın/));
    await user.paste('sıfırla');
    expect(submit).toBeDisabled();
    await user.clear(within(dialog).getByLabelText(/Onaylamak için SIFIRLA yazın/));
    await user.paste('SIFIRLA');
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(await within(dialog).findByText(/1 ürünün bakiyesi sıfırlandı/)).toBeInTheDocument();
    expect(api.find('POST', '/stock/reset')[0].body).toEqual({ warehouseId: WH_MAIN, confirm: 'SIFIRLA', reason: 'Sezon kapanışı sayımı' });
  });

  it('düzeltme yetkisi olmayan kişi düzeltme ve sıfırlama düğmelerini görmez', async () => {
    renderApp('/panel/stok/durum', {
      ...signedIn,
      routes: { ...baseRoutes(branchManagerAccess()), 'GET /stock/levels': levels({ branches: [{ id: BRANCH_ID, name: 'Kadıköy', canAdjust: false }] }) },
    });
    await screen.findByRole('table', { name: 'Stok durumu' });
    expect(screen.queryByRole('button', { name: 'Un: miktarı düzelt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Depoyu sıfırla' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Açılış miktarları' })).toBeNull();
  });
});

describe('zayi', () => {
  it('satış ekranından gelen zayide adisyon no görünür, iptal düğmesi çıkmaz (POS-4b)', async () => {
    const user = userEvent.setup();
    const list = wasteList();
    list.items[0] = { ...list.items[0], canCancel: false, source: 'POS', posTicketId: 't1', posTicketNumber: 42 };
    renderApp('/panel/stok/zayi', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/wastes': list } });
    const table = await screen.findByRole('table', { name: 'Zayi kayıtları' });
    expect(within(table).getByText(/Satış ekranı, adisyon #42/)).toBeInTheDocument();
    await user.click(within(table).getByText('Süt'));
    const dialog = await screen.findByRole('dialog', { name: 'Zayi ayrıntısı' });
    expect(within(dialog).getByText(/Satış ekranından kaydedildi \(adisyon #42\)/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Zayi kaydını iptal et' })).not.toBeInTheDocument();
  });

  it('zayi neden değişti: farkı miktara, fiyata, ürüne ve nedene ayırır; süzgeci taşır', async () => {
    const user = userEvent.setup({ delay: null });
    const s = (quantity: number, cost: number) => ({ quantity, cost, count: 1 });
    const { api } = renderApp('/panel/stok/zayi?neden=r-skt', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/wastes': wasteList(),
        'GET /stock/wastes/why': {
          from: '2026-12-01', to: '2026-12-13', previous: { from: '2026-11-18', to: '2026-11-30' },
          before: { cost: 20000, count: 1 }, after: { cost: 60000, count: 3 }, diff: 40000, quantityEffect: 25000, priceEffect: 15000, unpriced: { before: 0, after: 1 },
          products: { items: [{ key: 'p-sut', label: 'Süt', unit: ADET, displayUnit: null, before: s(2, 20000), after: s(4, 55000), diff: 35000 }, { key: 'p-un', label: 'Un', unit: G, displayUnit: KG, before: s(0, 0), after: s(1500, 5000), diff: 5000 }], rest: { count: 0, diff: 0 } },
          reasons: { items: [{ key: 'r-skt', label: 'Son kullanma tarihi geçti', before: s(2, 20000), after: s(4, 60000), diff: 40000 }], rest: { count: 0, diff: 0 } },
          branches: { items: [], rest: { count: 0, diff: 0 } },
          bigDay: { day: '2026-12-12', cost: 45000 },
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Zayi neden değişti?' }));
    const dialog = await screen.findByRole('dialog', { name: 'Zayi neden değişti?' });
    expect(await within(dialog).findByText('₺400,00 fazla')).toBeInTheDocument();
    expect(within(dialog).getByText('Zayi maliyeti ₺200,00 idi, ₺600,00 oldu.')).toBeInTheDocument();
    expect(within(dialog).getByRole('region', { name: 'Fark nereden geldi' })).toHaveTextContent('Atılan miktar+₺250,00Alış fiyatının değişmesi+₺150,00Toplam fark+₺400,00');
    expect(within(dialog).getByRole('region', { name: 'Ürüne göre' })).toHaveTextContent('2 adet idi, 4 adet oldu');
    expect(within(dialog).getByText('1,5 kg, önceki dönemde yoktu')).toBeInTheDocument();
    expect(within(dialog).getByText('12 Ara 2026 günü tek başına ₺450,00 zayi yazıldı.')).toBeInTheDocument();
    expect(within(dialog).getByText('1 kaydın alış fiyatı yok; tutara katılmadı.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('region', { name: 'Şubeye göre' })).toBeNull();
    expect(api.find('GET', '/stock/wastes/why')[0].query.get('reasonId')).toBe('r-skt');
  });

  it('liste, nedene göre grup ve toplam maliyet görünür; gruplama sorguyu değiştirir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/zayi', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/wastes': wasteList() } });
    const table = await screen.findByRole('table', { name: 'Zayi kayıtları' });
    expect(within(table).getByText('Süt')).toBeInTheDocument();
    expect(within(table).getByText('3 adet')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Zayi maliyeti' })).getByText(/135,00/)).toBeInTheDocument();
    expect(screen.getByText('Nedene göre')).toBeInTheDocument();
    expect(api.find('GET', '/stock/wastes')[0].query.get('groupBy')).toBe('reason');
    await user.click(screen.getByRole('button', { name: 'Ürün' }));
    await waitFor(() => expect(api.find('GET', '/stock/wastes').some((c) => c.query.get('groupBy') === 'product')).toBe(true));
    expect(screen.getByTestId('location').dataset.search).toContain('grup=product');
  });

  describe('grup çubuklarında fiyatı eksik kayıt', () => {
    type Group = ReturnType<typeof wasteList>['groups'][number];
    const group = (label: string, cost: number, unpricedCount?: number, over: Partial<Group> = {}): Group =>
      ({ key: label, label, count: 2, quantity: null, unit: null, cost, ...(unpricedCount === undefined ? {} : { unpricedCount }), ...over });
    const show = async (groupBy: string, groups: Group[], unpricedCount: number) => {
      const list = wasteList({ groupBy: groupBy as ReturnType<typeof wasteList>['groupBy'], groups, total: { count: 4, cost: 14_000, unpricedCount } });
      renderApp(`/panel/stok/zayi?grup=${groupBy}`, { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/wastes': list } });
      await screen.findByRole('table', { name: 'Zayi kayıtları' });
    };
    const row = (label: string) => screen.getAllByText(label).map((el) => el.parentElement!).find((el) => /kayıt/.test(el.textContent!))!;
    const bar = (label: string) => screen.queryByRole('progressbar', { name: `${label}: 2 kayıt` });

    it.each([
      ['product', 'Un', 'Un', 'Süt', 'Süt'],
      ['day', '2026-12-10', '10 Ara 2026', '2026-12-11', '11 Ara 2026'],
      ['reason', 'Kırıldı', 'Kırıldı', 'Döküldü', 'Döküldü'],
    ])('%s: eksik fiyatlı grup tutar gibi yazılmaz, çubuğu ve ölçeğe etkisi olmaz', async (by, missing, missingText, full, fullText) => {
      await show(by, [group(missing, 90_000, 1), group(full, 13_500, 0)], 1);
      expect(row(missingText)).toHaveTextContent('1 satırın alış fiyatı yok');
      expect(row(missingText)).not.toHaveTextContent('₺');
      expect(bar(missingText)).toBeNull();
      expect(row(fullText)).toHaveTextContent(/₺\s?135,00/);
      expect(bar(fullText)).toHaveAttribute('aria-valuemax', '13500');
    });

    it('gerçek sıfır maliyet ₺0,00 olarak ve boş çubukla kalır', async () => {
      await show('product', [group('Bardak', 0, 0), group('Süt', 13_500, 0)], 0);
      expect(row('Bardak')).toHaveTextContent(/₺\s?0,00/);
      expect(bar('Bardak')).toHaveAttribute('aria-valuenow', '0');
    });

    it('eski yanıtta grup sayısı yoksa ve toplamda eksik varsa hiçbir grup kesin tutar gibi görünmez', async () => {
      await show('product', [group('Un', 500), group('Süt', 13_500)], 1);
      for (const label of ['Un', 'Süt']) {
        expect(row(label)).toHaveTextContent('–');
        expect(row(label)).not.toHaveTextContent('₺');
        expect(bar(label)).toBeNull();
      }
    });

    it('eski yanıtta toplamda eksik yoksa tutarlar gösterilir', async () => {
      await show('product', [group('Süt', 13_500)], 0);
      expect(row('Süt')).toHaveTextContent(/₺\s?135,00/);
      expect(bar('Süt')).toHaveAttribute('aria-valuenow', '13500');
    });
  });

  it('maliyeti göremeyen kişiye maliyet sütunu ve kutusu gösterilmez', async () => {
    const list = wasteList({ seesCost: false, total: { count: 1, cost: null, unpricedCount: null } });
    list.items[0].costAmount = null;
    list.groups[0].cost = null;
    renderApp('/panel/stok/zayi', { ...signedIn, routes: { ...baseRoutes(wasteOnlyAccess()), 'GET /stock/wastes': list } });
    const table = await screen.findByRole('table', { name: 'Zayi kayıtları' });
    expect(within(table).queryByRole('columnheader', { name: 'Maliyet' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Zayi maliyeti' })).toBeNull();
  });

  it('stok yetmezse uyarır; "yine de kaydet" ile zorlanır', async () => {
    const user = userEvent.setup();
    let posts = 0;
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const { api } = renderApp(`/panel/stok/zayi?sube=${BRANCH_ID}&depo=${WH_BAR}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(wasteOnlyAccess()),
        'GET /stock/wastes': wasteList({ items: [], count: 0, groups: [], seesCost: false, total: { count: 0, cost: null, unpricedCount: null } }),
        'GET /stock/products/lookup': lookup,
        'GET /stock/waste-reasons': { canManage: false, items: [{ id: 'r-skt', name: 'Son kullanma tarihi geçti', sortOrder: 0, archived: false, builtin: true, wasteCount: 0 }] },
        'POST /stock/wastes': async () => {
          await wait;
          posts += 1;
          return posts === 1 ? reply(409, { statusCode: 409, code: 'INSUFFICIENT_STOCK', message: 'Süt: Bar deposunda 2 adet var, 3 adet çıkılamaz.' }) : { items: wasteList().items };
        },
      },
    });
    expect(await screen.findByText('Süzgeçlere uyan zayi kaydı yok')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Zayi kaydet' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Zayi kaydı' });
    const first = await within(dialog).findByLabelText('1. ürün');
    // Stok koduyla da seçilir.
    await user.click(first);
    await user.paste('stk-0002');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Süt'));
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '3');
    await user.click(within(dialog).getAllByRole('combobox', { name: /Neden/ })[0]);
    await user.click(await screen.findByRole('option', { name: 'Son kullanma tarihi geçti' }));
    await user.click(within(dialog).getByRole('button', { name: 'Zayi kaydet' }));
    const quantity = within(dialog).getByLabelText('1. satır miktar');
    expect(quantity.closest('[inert]')).not.toBeNull();
    expect(first.closest('[inert]')).not.toBeNull();
    release();

    expect(await within(dialog).findByText(/2 adet var, 3 adet çıkılamaz/)).toBeInTheDocument();
    expect(quantity.closest('[inert]')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Yine de kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/wastes')).toHaveLength(2));
    const [a, b] = api.find('POST', '/stock/wastes').map((c) => c.body as Record<string, unknown>);
    expect(a.warehouseId).toBe(WH_BAR);
    expect(b.warehouseId).toBe(WH_BAR);
    expect(a.force).toBeUndefined();
    expect(a.lines).toEqual([{ productId: 'p-sut', quantity: 3, unitId: 'u-adet', reasonId: 'r-skt', note: null }]);
    expect(a.clientRequestId).toEqual(expect.any(String));
    expect(b).toEqual({ ...a, force: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

