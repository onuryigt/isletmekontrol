// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://pos.roofpos.com/satis"}
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PairScreen } from './PairScreen';
import { PANEL_HOME, PANEL_HELP, PANEL_TERMINALS, PANEL_OPS_LOG } from './PosShell';

it('kasadan CRM ve ayarlar panel adresinde açılır, kasa adresi değişmez', () => {
  expect(PANEL_HOME).toBe('https://app.roofpos.com/panel');
  expect(PANEL_HELP).toBe(PANEL_HOME + '/yardim');
  expect(PANEL_TERMINALS).toBe(PANEL_HOME + '/satis-ekrani/terminaller');
  expect(PANEL_OPS_LOG).toBe(PANEL_HOME + '/satis-ekrani/islem-gunlugu');
  expect(window.location.href).toBe('https://pos.roofpos.com/satis');
});

it('eşleme kodu panele taşınmaz, ayarlar yeni sekmede açılır', async () => {
  const onPair = vi.fn();
  render(<PairScreen onPair={onPair} />);
  await userEvent.type(screen.getByRole('textbox'), 'ABCDEFGH');
  const link = screen.getByRole('link', { name: /Terminaller/ });
  expect(link).toHaveAttribute('href', 'https://app.roofpos.com/panel/satis-ekrani/terminaller');
  expect(link).toHaveTextContent('app.roofpos.com');
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(onPair).not.toHaveBeenCalled();
});

it('Asistan panelde açılır, bilinen farklı üyelik ve henüz doğrulanmamış oturum engellenir', async () => {
  const { assistantDestination } = await import('./assistantAccess');
  const { moduleTarget } = await import('../../lib/staffSite');
  const path = '/panel/yapay-zeka?sekme=asistan';
  expect(assistantDestination(null, 'kasiyer')).toBe('https://app.roofpos.com' + path);
  expect(assistantDestination('kasiyer', 'kasiyer')).toBe('https://app.roofpos.com' + path);
  expect(assistantDestination('başka', 'kasiyer')).toBeNull();
  expect(assistantDestination(undefined, 'kasiyer')).toBeNull();
  expect(moduleTarget(path)).toBeNull();
});
