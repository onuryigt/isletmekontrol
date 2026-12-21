/**
 * Rehber turları ve panel dili: tur metni etkin dilde çizilir, tur hedefi
 * (metin öznitelikli seçici) Türkçe dışı dilde de bulunur, çeviri yoksa
 * Türkçe seçiciye düşülür; sağdan sola düzende balon hedefin yanına gelir.
 */
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { __setDictionaryForTest, setLanguage } from '../../i18n';
import { TOURS } from '../../lib/guides';
import { ownerAccess } from '../../test/fakeApi';
import { startTour } from './events';
import { balloonPosition, TourHost } from './TourHost';
import { findTourTarget, localizeTour, tourTargetCandidates } from './tourText';

const mutate = vi.fn();
vi.mock('../../lib/guides', async (orig) => {
  const real = await orig<typeof import('../../lib/guides')>();
  return {
    ...real,
    useGuideProgress: () => ({ data: { suggestionsOff: true, items: [], done: 0 } }),
    useGuideMutations: () => ({ set: { mutate, isPending: false }, reset: { mutate: vi.fn(), isPending: false } }),
  };
});

/** Süzgeç adımı olan gerçek tur (lib/tours/partD). */
const TOUR = TOURS.find((x) => x.key === 'd-tahmini-maas')!;
const FILTER_STEP = TOUR.steps.findIndex((s) => s.target?.includes('aria-label="Süzgeçler"'));

function page(label: string) {
  document.body.innerHTML = `<main><h1>x</h1><div role="group" aria-label="${label}" id="hedef"></div></main>`;
  return document.getElementById('hedef');
}

describe('tur hedefi: seçicideki metin öznitelikleri etkin dile çevrilir', () => {
  it('turun süzgeç adımı var (test verisi)', () => {
    expect(FILTER_STEP).toBeGreaterThan(-1);
  });

  it('Türkçede seçici aynen kullanılır', () => {
    const sel = TOUR.steps[FILTER_STEP]!.target!;
    expect(tourTargetCandidates(sel)).toEqual([sel]);
    const el = page('Süzgeçler');
    expect(findTourTarget(sel)).toBe(el);
  });

  it('İngilizcede turun hedefi çevrilmiş aria-label ile bulunur', async () => {
    await setLanguage('en', { remember: false });
    const sel = TOUR.steps[FILTER_STEP]!.target!;
    expect(tourTargetCandidates(sel)[0]).toBe('main [role="group"][aria-label="Filters"]');
    const el = page('Filters');
    expect(findTourTarget(sel)).toBe(el);
  });

  it('Arapçada turun hedefi çevrilmiş aria-label ile bulunur; menü seçicisi de', async () => {
    await setLanguage('ar', { remember: false });
    const sel = TOUR.steps[FILTER_STEP]!.target!;
    const el = page('التصفيات');
    expect(findTourTarget(sel)).toBe(el);
    document.body.insertAdjacentHTML('beforeend', '<nav aria-label="القائمة الرئيسية" id="menu"></nav>');
    expect(findTourTarget('nav[aria-label="Ana menü"]')?.id).toBe('menu');
  });

  it('çevirisi olmayan değerde Türkçe seçiciye düşülür', async () => {
    await setLanguage('en', { remember: false });
    const sel = 'main [aria-label="Sözlükte olmayan bir etiket"]';
    expect(tourTargetCandidates(sel)).toEqual([sel]);
    document.body.innerHTML = '<main><div aria-label="Sözlükte olmayan bir etiket" id="h"></div></main>';
    expect(findTourTarget(sel)?.id).toBe('h');
  });

  it('çeviri var ama sayfa öğesi Türkçe kaldıysa Türkçe seçici bulunur', async () => {
    await setLanguage('en', { remember: false });
    const sel = TOUR.steps[FILTER_STEP]!.target!;
    const el = page('Süzgeçler');
    expect(tourTargetCandidates(sel)).toHaveLength(2);
    expect(findTourTarget(sel)).toBe(el);
  });

  it('tek tırnak, kaçışlı tırnak, title/placeholder/alt ve ^= $= *= biçimleri', async () => {
    __setDictionaryForTest('de', {
      'Ara': 'Suchen',
      'Ürün "özel"': 'Produkt "speziell"',
      'Ürün: elma': 'Produkt: Apfel',
      'Ürün: armut': 'Produkt: Birne',
      'Liste görünümü': 'Listenansicht',
      'Kart görünümü': 'Kartenansicht',
    });
    await setLanguage('de', { remember: false });
    expect(tourTargetCandidates("input[placeholder='Ara']")[0]).toBe('input[placeholder="Suchen"]');
    expect(tourTargetCandidates('[title="Ürün \\"özel\\""]')[0]).toBe('[title="Produkt \\"speziell\\""]');
    expect(tourTargetCandidates('img[alt="Ara" i]')[0]).toBe('img[alt="Suchen" i]');
    // ^=: değerle başlayan anahtarların çevirilerinin ortak başı.
    expect(tourTargetCandidates('[aria-label^="Ürün: "]')[0]).toBe('[aria-label^="Produkt: "]');
    // $=: ortak son.
    expect(tourTargetCandidates('[aria-label$="görünümü"]')[0]).toBe('[aria-label$="tenansicht"]');
    // *=: yalnız değerin kendisi anahtarsa.
    expect(tourTargetCandidates('[aria-label*="Ara"]')[0]).toBe('[aria-label*="Suchen"]');
    expect(tourTargetCandidates('[aria-label*="rün"]')).toEqual(['[aria-label*="rün"]']);
    // Metin taşımayan öznitelik ve data-tour çapası değişmez.
    expect(tourTargetCandidates('[data-tour="Ara"] [role="Ara"]')).toEqual(['[data-tour="Ara"] [role="Ara"]']);
    document.body.innerHTML = '<span title=\'Produkt "speziell"\' id="q"></span>';
    expect(findTourTarget('[title="Ürün \\"özel\\""]')?.id).toBe('q');
  });
});

describe('tur metni etkin dilde', () => {
  it('tur adı, özeti ve adımları çevrilir; Türkçede aynı nesne döner', async () => {
    expect(localizeTour(TOUR)).toBe(TOUR);
    await setLanguage('en', { remember: false });
    const en = localizeTour(TOUR);
    expect(en.title).toBe('Estimated pay');
    expect(en.steps[FILTER_STEP]!.title).toBe('Month and person');
    expect(en.steps[FILTER_STEP]!.target).toBe(TOUR.steps[FILTER_STEP]!.target);
    expect(en.summary).not.toBe(TOUR.summary);
  });

  it('balon İngilizcede çevrilmiş başlıkla açılır ve hedefi işaretler', async () => {
    await setLanguage('en', { remember: false });
    render(
      <MemoryRouter initialEntries={[TOUR.path]}>
        <main>
          <h1>Estimated pay</h1>
          <div role="group" aria-label="Filters" id="hedef" />
        </main>
        <TourHost access={ownerAccess()} />
      </MemoryRouter>,
    );
    const el = document.getElementById('hedef')!;
    el.getBoundingClientRect = () => ({ top: 100, bottom: 140, left: 50, right: 350, width: 300, height: 40, x: 50, y: 100, toJSON: () => ({}) });
    act(() => startTour(TOUR.key, FILTER_STEP));
    expect(await screen.findByRole('heading', { name: 'Month and person', level: 2 })).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByText(/^Estimated pay/)).toBeInTheDocument();
    expect(await screen.findByTestId('tour-highlight')).toHaveStyle({ left: '44px', top: '94px' });
  });
});

describe('sağdan sola: tur balonu hedefin yanında', () => {
  const rect = { top: 100, bottom: 140, left: 600, right: 900 };
  const viewport = { width: 1024, height: 768 };

  it('soldan sağa: balon hedefin sol kenarıyla; sağdan sola: sağ kenarıyla hizalanır', () => {
    expect(balloonPosition(rect, 'ltr', viewport)).toEqual({ top: 152, left: 600 });
    expect(balloonPosition(rect, 'rtl', viewport)).toEqual({ top: 152, left: 560 });
    // Ekrandan taşmaz.
    expect(balloonPosition({ top: 100, bottom: 140, left: 0, right: 100 }, 'rtl', viewport)!.left).toBe(12);
  });

  it('Arapçada balon ve vurgu ekran koordinatıyla çizilir (rtl eklentisi aynalamaz)', async () => {
    await setLanguage('ar', { remember: false });
    render(
      <MemoryRouter initialEntries={[TOUR.path]}>
        <main>
          <h1>x</h1>
          <div role="group" aria-label="التصفيات" id="hedef" />
        </main>
        <TourHost access={ownerAccess()} />
      </MemoryRouter>,
    );
    const el = document.getElementById('hedef')!;
    el.getBoundingClientRect = () => ({ ...rect, width: 300, height: 40, x: 600, y: 100, toJSON: () => ({}) });
    act(() => startTour(TOUR.key, FILTER_STEP));
    const dialog = await screen.findByRole('dialog');
    // Balonun sağ kenarı hedefin sağ kenarında (560 + 340 = 900); vurgu hedefin üstünde.
    expect(dialog).toHaveStyle({ left: '560px', top: '152px' });
    expect(screen.getByTestId('tour-highlight')).toHaveStyle({ left: '594px', top: '94px' });
  });

  it('Arapçada sol ok ileri, sağ ok geri götürür', async () => {
    await setLanguage('ar', { remember: false });
    // jsdom'da öğelerin boyutu yok; isteğe bağlı adımların hedefi "görünür" sayılsın.
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 10, bottom: 50, left: 10, right: 210, width: 200, height: 40, x: 10, y: 10, toJSON: () => ({}) } as DOMRect);
    render(
      <MemoryRouter initialEntries={[TOUR.path]}>
        <main><h1>x</h1><div role="group" aria-label="التصفيات" /><table><tbody><tr><td>1</td></tr></tbody></table></main>
        <TourHost access={ownerAccess()} />
      </MemoryRouter>,
    );
    act(() => startTour(TOUR.key, 0));
    expect(await screen.findByText(/1 \/ 3/)).toBeInTheDocument();
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' })); });
    expect(await screen.findByText(/2 \/ 3/)).toBeInTheDocument();
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })); });
    expect(await screen.findByText(/1 \/ 3/)).toBeInTheDocument();
    box.mockRestore();
  });
});
