/**
 * d1c (Kardo çizelgesi B·S4): POS-4 adisyon notu penceresinin üstüne hazır
 * notlar, Enter ile kayıt (Shift+Enter yeni satır), "Notu kaldır"; adisyon
 * notu varken ayarın açıklama zorunluluğu ikram/iptal penceresinde karşılanır.
 */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { coveredByTicketNote, noteRequired } from '../../lib/posTicketOps';
import { freshEmotionCache } from '../../test/emotion';
import { makeTheme } from '../../theme';
import { ReasonDialog } from './ReasonDialog';
import { hasPreset, TicketNoteDialog, togglePreset } from './TicketNoteDialog';

const wrap = (ui: ReactElement) =>
  render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>{ui}</ThemeProvider>
    </CacheProvider>,
  );

const presets = [
  { id: 'n1', text: 'Doğum günü' },
  { id: 'n2', text: 'Acele' },
];

describe('adisyon notu penceresi (d1c)', () => {
  it('hazır not çipleri ekler ve çıkarır; Enter kaydeder, Shift+Enter yeni satır', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    wrap(<TicketNoteDialog number={41} initial={null} presets={presets} onClose={vi.fn()} onSubmit={onSubmit} />);
    const dialog = screen.getByRole('dialog', { name: 'Adisyon #41: not' });
    const chips = within(dialog).getByRole('group', { name: 'Hazır notlar' });
    await userEvent.click(within(chips).getByRole('button', { name: 'Doğum günü' }));
    await userEvent.click(within(chips).getByRole('button', { name: 'Acele' }));
    const box = within(dialog).getByLabelText('Adisyon notu');
    expect(box).toHaveValue('Doğum günü, Acele');
    expect(within(chips).getByRole('button', { name: 'Acele' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(chips).getByRole('button', { name: 'Acele' }));
    expect(box).toHaveValue('Doğum günü');
    // Çipten sonra odak metne döner.
    await waitFor(() => expect(box).toHaveFocus());
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}pasta 21:00');
    expect(box).toHaveValue('Doğum günü\npasta 21:00');
    expect(onSubmit).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('Doğum günü\npasta 21:00'));
  });

  it('var olan not "Notu kaldır" ile kaldırılır; değişmemiş notta Enter kapatır', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    wrap(<TicketNoteDialog number={7} initial="Acele" presets={presets} onClose={onClose} onSubmit={onSubmit} />);
    await userEvent.keyboard('{Enter}');
    expect(onClose).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Notu kaldır' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(null));
  });

  it('virgüllü hazır not bütün olarak çıkarılır ve sınırı aşan not yarım eklenmez', () => {
    const text = 'Az tuzlu, acısız';
    const note = togglePreset('Masa 2,  3', text);
    expect(hasPreset(note, text)).toBe(true);
    expect(togglePreset(note, text)).toBe('Masa 2,  3');
    expect(togglePreset('a'.repeat(295), text)).toBe('a'.repeat(295));
  });

  it('yardımcılar', () => {
    expect(togglePreset('a, Doğum günü', 'doğum günü')).toBe('a');
    expect(togglePreset('', 'Acele')).toBe('Acele');
    expect(hasPreset('x, ACELE', 'acele')).toBe(true);
    const settings = { noteOnTreat: true, noteOnDiscount: true };
    const opts = [{ name: 'Sadık müşteri', needsNote: false }, { name: 'Diğer', needsNote: true }];
    expect(noteRequired('TREAT', 'Sadık müşteri', opts, settings, 'Toplantı')).toBe(false);
    expect(noteRequired('TREAT', 'Sadık müşteri', opts, settings, null)).toBe(true);
    expect(noteRequired('TREAT', 'Diğer', opts, settings, 'Toplantı')).toBe(true);
    expect(noteRequired('DISCOUNT', 'Sadık müşteri', opts, settings, 'Toplantı')).toBe(true);
    expect(coveredByTicketNote('TREAT', 'Sadık müşteri', opts, settings, '  ')).toBe(false);
  });
});

describe('açıklama zorunluluğu ve adisyon notu (§6.4.1)', () => {
  it('ikram penceresi adisyon notunu söyler ve açıklamasız gönderir', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    wrap(
      <ReasonDialog
        title="Çay: ikram"
        modes={[{ kind: 'TREAT', label: 'İkram' }]}
        reasons={{ TREAT: [{ name: 'Sadık müşteri', needsNote: false }] }}
        settings={{ noteOnTreat: true }}
        ticketNote="Firma toplantısı"
        effect={() => null}
        confirmLabel={() => 'İkram et'}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Sadık müşteri' }));
    expect(screen.getByRole('note', { name: 'Açıklama yerine adisyon notu' })).toHaveTextContent('Firma toplantısı');
    await userEvent.click(screen.getByRole('button', { name: 'İkram et' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ reason: 'Sadık müşteri', note: null })));
  });
});
