import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { staffAccess } from '../../test/fakeApi';
import { AssistantGuide, assistantGuide } from './AssistantGuide';

function allowed() {
  const access = staffAccess();
  access.permissions = { AI_USE: 'BRANCH', POS_MANAGE: 'BRANCH', STOCK_VIEW: 'BRANCH' };
  return access;
}

describe('Asistanın isteğe bağlı ekran ipucu', () => {
  it.each([
    ['Menümü nereden yüklerim?', '/panel/satis-ekrani/kurulum?adim=menu'],
    ['Menu nasil aktarilir', '/panel/satis-ekrani/kurulum?adim=menu'],
    ['Pizzalar niye bara gidiyor?', '/panel/satis-ekrani/mutfak-istasyonlari'],
    ['Yazıcı neden basmıyor?', '/panel/satis-ekrani/yazdirma-kuyrugu'],
    ['Satış yaptım, stok neden düşmedi?', '/panel/stok/satis-dusumu'],
    ['Reçeteyi nasıl eklerim?', '/panel/stok/receteler'],
    ['Depo sayımını nereden başlatırım?', '/panel/stok/sayim'],
  ])('%s', (question, path) => {
    expect(assistantGuide(question, allowed(), '/panel')?.to).toBe(path);
  });

  it.each(['Bugün ne kadar stok düştü?', 'Reçeteyi değiştir', 'Menüyü dışa nasıl aktarırım?',
    'Kasa sayımı nerede?', 'Reçete ve stok sayımı nasıl yapılır?', 'Bugünkü ciro neden düştü?'])(
    'belirsiz, kapsam dışı veya işlem isteyen metinde karışmaz (%s)', question => {
      expect(assistantGuide(question, allowed(), '/panel')).toBeNull();
    },
  );

  it('stok için fiş ve reçete denetimini aynı rehberden getirir', () => {
    const guide = assistantGuide('Stok neden düşmedi?', allowed(), '/panel/stok/satis-dusumu');
    expect(guide?.to).toBeNull();
    expect(guide?.hint).toMatch(/fiş listesi/i);
    expect(guide?.hint).toMatch(/reçetesi/i);
  });

  it('aynı sayfada seçimleri değiştirecek bağlantı vermez', () => {
    const here = '/panel/satis-ekrani/kurulum?sube=a&adim=ekip';
    expect(assistantGuide('Menümü nasıl yüklerim?', allowed(), here)).toMatchObject({ to: null, title: 'Menü ve fiyatlar' });
    expect(assistantGuide('Bu ekranda ne yapabilirim?', allowed(), here)).toMatchObject({ to: null });
  });

  it('ekran, modül veya asistan izni gidince ipucu da kaybolur', () => {
    const access = allowed();
    const ask = () => assistantGuide('Reçeteler nerede?', access, '/panel');
    expect(ask()).toBeTruthy();
    access.modules = { STOCK: false };
    expect(ask()).toBeNull();
    access.modules = { AI: false };
    expect(ask()).toBeNull();
    access.modules = {};
    delete access.permissions.STOCK_VIEW;
    expect(ask()).toBeNull();
    access.permissions.STOCK_MANAGE = 'BRANCH';
    expect(ask()).toBeTruthy();
    delete access.permissions.AI_USE;
    expect(ask()).toBeNull();
  });

  it('yalnız sayım yetkisi olan kişiye reçeteyi veya stok miktarını önermez', () => {
    const access = staffAccess();
    access.permissions = { AI_USE: 'BRANCH', STOCK_COUNT: 'BRANCH' };
    expect(assistantGuide('Reçeteler nerede?', access, '/panel')).toBeNull();
    expect(assistantGuide('Stok neden düşmedi?', access, '/panel')).toBeNull();
    expect(assistantGuide('Depo sayımı nerede?', access, '/panel')?.to).toBe('/panel/stok/sayim');
  });

  it('soruyu veya sayfanın parametrelerini bağlantıya kopyalamaz', () => {
    const access = allowed();
    const view = (text: string) => (
      <MemoryRouter initialEntries={['/panel?sube=a']}>
        <AssistantGuide text={text} access={access} />
      </MemoryRouter>
    );
    const { rerender } = render(view('Menümü nasıl yüklerim?'));
    const link = screen.getByRole('link', { name: /Menü ve fiyatlar/ });
    expect(link).toHaveAttribute('href', '/panel/satis-ekrani/kurulum?adim=menu');
    expect(link).toHaveAttribute('target', '_blank');
    delete access.permissions.POS_MANAGE;
    rerender(view('Menümü nasıl yüklerim?'));
    expect(screen.queryByRole('link')).toBeNull();
  });
});
