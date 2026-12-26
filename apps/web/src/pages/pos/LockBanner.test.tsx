import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LockBanner } from './TableContext';

afterEach(() => localStorage.clear());
const ciz = (reason: object, onRetry = vi.fn(), onTakeover = vi.fn()) => {
  render(<LockBanner reason={reason as never} canTakeover busy={false} onRetry={onRetry} onTakeover={onTakeover} />);
  return { onRetry, onTakeover };
};

describe('kilit uyarısı', () => {
  it.each([
    [{ kind: 'locked', name: 'Ali', terminalName: 'El 2' }, /Ali \(El 2\) bu adisyonu düzenliyor\. Salt okunur açıldı\./],
    [{ kind: 'taken', name: 'Ali' }, /Ali bu adisyonu devraldı/],
    [{ kind: 'taken', sameStaff: true, terminalName: 'El 2' }, /El 2 terminalinde açtınız/],
    [{ kind: 'locked' }, /Başka bir personel bu adisyonu düzenliyor/],
  ])('Türkçe metin %#', (reason, metin) => {
    ciz(reason);
    expect(screen.getByRole('status')).toHaveTextContent(metin);
  });

  it.each(['en', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr'])('kasa dili %s: Türkçe metin kalmaz, düğmeler çalışır', dil => {
    localStorage.setItem('ik.pos.language', dil);
    const { onRetry, onTakeover } = ciz({ kind: 'locked', name: 'Ali', terminalName: 'El 2' });
    const uyari = screen.getByRole('status');
    expect(uyari).toHaveTextContent(/Ali \(El 2\)/);
    expect(uyari).not.toHaveTextContent(/düzenliyor|Salt okunur|Yenile|Devral|\{/);
    if (dil !== 'en') expect(uyari).not.toHaveTextContent(/is editing|Take over|Refresh/);
    const [yenile, devral] = screen.getAllByRole('button');
    fireEvent.click(yenile);
    fireEvent.click(devral);
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onTakeover).toHaveBeenCalledOnce();
  });

  it('düğmeler dokunmaya yeter ve dar ekranda alta iner', () => {
    ciz({ kind: 'locked', name: 'Ali' });
    for (const b of screen.getAllByRole('button')) expect(b).toHaveStyle({ minHeight: '48px' });
    expect(screen.getByRole('status')).toHaveStyle({ flexWrap: 'wrap' });
  });
});
