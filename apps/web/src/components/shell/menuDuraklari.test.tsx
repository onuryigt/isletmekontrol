/**
 * Panel turu, kişinin menüsünde bulunan iş alanlarını tek tek gezdirir: kapalı
 * modülün ve yetkisi olmayan bölümün durağı yoktur, menü kapalıysa durak eklenmez.
 */
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TOURS, withMenuStops } from '../../lib/guides';
import { ownerAccess } from '../../test/fakeApi';
import { startTour } from './events';
import { NavMenu, NavRail } from './NavMenu';
import { TourHost } from './TourHost';

vi.mock('../../lib/guides', async (orig) => ({
  ...(await orig<typeof import('../../lib/guides')>()),
  useGuideProgress: () => ({ data: { suggestionsOff: true, items: [], done: 0 } }),
  useGuideMutations: () => ({ set: { mutate: vi.fn(), isPending: false }, reset: { mutate: vi.fn(), isPending: false } }),
}));

afterEach(() => vi.restoreAllMocks());

const group = (id: string) => ({ id, label: id, items: [{ to: `/panel/${id}`, label: `${id} sayfası`, icon: null }] });
const kabuk = TOURS.find((t) => t.key === 'kabuk')!;
const durak = (...ids: string[]) =>
  withMenuStops(kabuk, ids.map(group)).steps.flatMap((s) => (s.target?.startsWith('[data-nav-group') ? [s.target.match(/"(.+)"/)![1]] : []));

describe('panel turunun menü durakları', () => {
  it('menüde olan bölümleri gezdirir; stok varsa muhasebe, sadakat varsa QR menü durağı eklenmez; en çok yedi durak', () => {
    expect(durak('satis-ekrani', 'personel', 'muhasebe', 'stok', 'qr', 'raporlar')).toEqual(['satis-ekrani', 'personel', 'stok', 'qr', 'raporlar']);
    expect(durak('satis', 'personel', 'muhasebe')).toEqual(['satis', 'personel', 'muhasebe']);
    expect(durak('satis', 'satis-ekrani', 'qr', 'personel', 'muhasebe', 'stok', 'sadakat', 'operasyon', 'raporlar', 'entegrasyon', 'yonetim', 'yardim')).toEqual(['satis-ekrani', 'personel', 'stok', 'sadakat', 'raporlar', 'entegrasyon', 'yonetim']);
  });

  it('ikiden az durak kalıyorsa ve başka turlarda adımlar değişmez', () => {
    expect(withMenuStops(kabuk, [group('personel')])).toBe(kabuk);
    const baska = TOURS.find((t) => t.key === 'kisiler')!;
    expect(withMenuStops(baska, [group('personel'), group('stok')])).toBe(baska);
  });

  it.each([['açık', true], ['daraltılmış', true], ['görünmeyen', false]])('%s menüde tur', async (menu, durakli) => {
    // jsdom ölçü vermez; ölçüsü olmayan öğe görünmüyor sayılır.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 10, left: 10, bottom: 50, right: 200, width: 190, height: 40 } as DOMRect);
    const groups = [group('personel'), group('stok')];
    render(
      <MemoryRouter initialEntries={['/panel']}>
        {menu === 'açık' && <NavMenu groups={groups} scope="deneme" onNavigate={() => undefined} />}
        {menu === 'daraltılmış' && <NavRail groups={groups} onNavigate={() => undefined} />}
        <TourHost access={ownerAccess()} groups={groups} />
      </MemoryRouter>,
    );
    act(() => startTour('kabuk', 2));
    if (durakli) {
      expect(await screen.findByRole('heading', { name: 'Personel' })).toBeInTheDocument();
      expect(screen.getByText(/Adım 3 \/ 7/)).toBeInTheDocument();
    } else {
      expect(await screen.findByRole('heading', { name: 'Her şeyi arayın' })).toBeInTheDocument();
      expect(screen.getByText(/Adım 3 \/ 5/)).toBeInTheDocument();
    }
  });
});
