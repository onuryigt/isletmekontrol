/**
 * k4-sadakat (78): asistan kaynağı tek kayda iner. Sunucu kayıt kaynağını
 * ayrıntı yoluyla gönderir; yetkisi olmayan kullanıcıda yol boş gelir ve
 * ekran bağlantı kurmaz, yalnız etiketi gösterir.
 */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import type { AiSource } from '../../lib/ai';
import { AnswerText, sourceLabel } from './AnswerSources';

const PERSON = '11111111-2222-4333-8444-555555555555';
const PRODUCT = '22222222-3333-4444-8555-666666666666';

function show(content: string, sources: AiSource[]) {
  return render(
    <MemoryRouter>
      <p>
        <AnswerText content={content} sources={sources} />
      </p>
    </MemoryRouter>,
  );
}

describe('asistan kayıt kaynakları', () => {
  it('kayıt kaynağı türüyle adlanır', () => {
    expect(sourceLabel({ label: 'Ayşe Yılmaz', path: `/panel/kisiler/${PERSON}`, kind: 'person', id: PERSON })).toBe('Kişi: Ayşe Yılmaz');
    expect(sourceLabel({ label: 'Satış raporları', path: '/panel/satis-raporlari' })).toBe('Satış raporları');
  });

  it('im kaydın ayrıntısını açan bağlantıya döner', () => {
    show('Ayşe 20 dk geç kaldı [K2]. Süt kritik seviyede [K3].', [
      { ref: 'K1', label: 'Geç kalanlar', path: '/panel/gec-kalanlar', cited: false },
      { ref: 'K2', label: 'Ayşe Yılmaz', path: `/panel/kisiler/${PERSON}`, kind: 'person', id: PERSON, cited: true },
      { ref: 'K3', label: 'Süt', path: `/panel/stok/urunler/${PRODUCT}`, kind: 'stockProduct', id: PRODUCT, cited: true },
    ]);
    expect(screen.getByRole('link', { name: 'Kaynak K2: Kişi: Ayşe Yılmaz' })).toHaveAttribute('href', `/panel/kisiler/${PERSON}`);
    expect(screen.getByRole('link', { name: 'Kaynak K3: Stok ürünü: Süt' })).toHaveAttribute('href', `/panel/stok/urunler/${PRODUCT}`);
  });

  it('yolu boş gelen (yetkisiz) kayıtta bağlantı kurulmaz', () => {
    show('Ayşe geç kaldı [K1].', [{ ref: 'K1', label: 'Ayşe Yılmaz', path: '', kind: 'person', id: PERSON, cited: true }]);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByTitle('Kişi: Ayşe Yılmaz')).toHaveTextContent('K1');
  });

  it.each(['https://example.org', '//example.org', '/panel/../giris', '/panel/\\example.org'])(
    'panel dışı kaynakta yalnız etiket gösterir (%s)', (path) => {
      show('Satışlar [K1]', [{ ref: 'K1', label: 'Satışlar', path }]);
      expect(screen.queryByRole('link')).toBeNull();
      expect(screen.getByTitle('Satışlar')).toHaveTextContent('K1');
    },
  );
});
