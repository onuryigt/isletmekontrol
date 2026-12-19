import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { draftsToEntries, parseNumber } from '../src/lib/counts';
import { CountScreen } from '../src/screens/CountScreen';
import { visibleCards } from '../src/screens/HomeScreen';
import { access, fakeFetch, renderWithSession, seedSession } from '../test/helpers';

const items = [
  { id: 'i-cash', kind: 'CASH' as const, name: 'Kasa', unit: null },
  { id: 'i-milk', kind: 'ITEM' as const, name: 'Süt', unit: 'lt' },
];
const my = (counts: object[] = []) => ({
  branches: [
    {
      id: 'b1',
      name: 'Merkez',
      businessId: 'biz1',
      businessName: 'Deneme Kafe',
      today: '2026-12-12',
      dates: ['2026-12-12', '2026-12-11'],
      templates: [{ id: 't1', name: 'Kapanış', items, counts }],
    },
  ],
});

describe('gün sonu sayım yardımcıları', () => {
  it('Türkçe ondalıkları okur', () => {
    expect(parseNumber('1.234,50')).toBe(1234.5);
    expect(parseNumber(' 12 ')).toBe(12);
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('abc')).toBeNaN();
  });

  it('eksik sayımı ve açıklamasız kasa çıkışını reddeder', () => {
    expect(draftsToEntries(items, {}).error).toMatch(/Kasa/);
    expect(
      draftsToEntries(items, {
        'i-cash': { counted: '100', received: '', cashOuts: [{ amount: '20', note: '' }] },
        'i-milk': { counted: '3', received: '', cashOuts: [] },
      }).error,
    ).toMatch(/ne için/);
    expect(
      draftsToEntries(items, {
        'i-cash': { counted: '590', received: '', cashOuts: [{ amount: '20', note: 'Ekmek' }] },
        'i-milk': { counted: '30', received: '5', cashOuts: [] },
      }).entries,
    ).toEqual([
      { itemId: 'i-cash', counted: 590, cashOuts: [{ amount: 20, note: 'Ekmek' }] },
      { itemId: 'i-milk', counted: 30, received: 5 },
    ]);
  });

  it('kart yalnızca sayım izni olana görünür', () => {
    expect(visibleCards(access({ COUNT_SUBMIT: 'OWN' }) as never).map((c) => c.key)).toEqual(['count']);
    expect(visibleCards(access({ LEAVE_REQUEST: 'OWN' }) as never).map((c) => c.key)).not.toContain('count');
  });
});

describe('gün sonu sayım ekranı', () => {
  it('ilk şubede şablon yoksa uygun şubenin sayımını gösterir', async () => {
    await seedSession();
    const data = my();
    data.branches.unshift({ ...data.branches[0], id: 'empty', name: 'Boş', templates: [] });
    const f = fakeFetch({ 'GET /counts/my': data });
    await renderWithSession(<CountScreen />, f.impl);
    expect(await screen.findByText('Merkez · Deneme Kafe')).toBeTruthy();
    expect(screen.getByLabelText('Kasa: kasadaki para (TL)')).toBeTruthy();
  });

  it('birden çok uygun şubede yanlış kasaya sayım girmemek için ilk şubeyi varsaymaz', async () => {
    await seedSession();
    const data = my();
    data.branches.push({ ...data.branches[0], id: 'b2', name: 'Sahil' });
    const f = fakeFetch({ 'GET /counts/my': data });
    await renderWithSession(<CountScreen />, f.impl);
    expect(await screen.findByText('Sayım yapacağınız şubeyi seçin.')).toBeTruthy();
    expect(screen.queryByText('Sayımı kaydet')).toBeNull();
    await fireEvent.press(screen.getByText('Sahil · Deneme Kafe'));
    expect(screen.getByLabelText('Kasa: kasadaki para (TL)')).toBeTruthy();
  });

  it('beklenen değeri göstermeden sayımı gönderir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /counts/my': my(),
      'POST /counts': { id: 's1', businessDate: '2026-12-12', submittedAt: '2026-12-12T20:00:00Z', items: [] },
    });
    await renderWithSession(<CountScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Kasa: kasadaki para (TL)'), '590,00');
    await fireEvent.press(screen.getByText('Kasadan çıkan para ekle'));
    await fireEvent.changeText(screen.getByLabelText('Kasadan çıkan 1 (TL)'), '20');
    await fireEvent.changeText(screen.getByLabelText('Ne için 1'), 'Ekmek');
    await fireEvent.changeText(screen.getByLabelText('Süt: sayılan (lt)'), '30');
    await fireEvent.changeText(screen.getByLabelText('Süt: bugün gelen'), '5');
    expect(screen.queryByText(/beklenen/i)).toBeNull();
    await fireEvent.press(screen.getByText('Sayımı kaydet'));
    expect(await screen.findByText(/kaydedildi\. Sonucu yöneticiniz görür\./)).toBeTruthy();
    const post = f.calls.find((c) => c.method === 'POST');
    expect(post?.body).toEqual({
      templateId: 't1',
      branchId: 'b1',
      businessDate: '2026-12-12',
      entries: [
        { itemId: 'i-cash', counted: 590, cashOuts: [{ amount: 20, note: 'Ekmek' }] },
        { itemId: 'i-milk', counted: 30, received: 5 },
      ],
    });
  });

  it('eksik alanda göndermez, girilmiş günde formu kapatır', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /counts/my': my([{ id: 's0', businessDate: '2026-12-11', submittedAt: '2026-12-11T20:00:00Z', countedByName: 'Cem', mine: false }]),
    });
    await renderWithSession(<CountScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Sayımı kaydet'));
    expect(await screen.findByText(/"Kasa" için saydığınızı yazın/)).toBeTruthy();
    expect(f.calls.some((c) => c.method === 'POST')).toBe(false);
    const days = screen.getAllByRole('radio');
    await fireEvent.press(days[days.length - 1]);
    await waitFor(() => expect(screen.getByText(/Cem tarafından girildi/)).toBeTruthy());
    expect(screen.queryByText('Sayımı kaydet')).toBeNull();
  });
});
