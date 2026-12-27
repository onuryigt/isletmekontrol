import { MenuItem, Stack, TextField, ThemeProvider, Typography } from '@mui/material';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { makeTheme } from '../../theme';
import { UNCHOSEN_CLASS } from './SelectSlots';

const show = (node: ReactNode) => render(<ThemeProvider theme={makeTheme('light')}>{node}</ThemeProvider>);
const options = (empty?: string) => [
  ...(empty ? [<MenuItem key="" value="">{empty}</MenuItem>] : []),
  <MenuItem key="a" value="a">Alsancak</MenuItem>,
];
const label = () => document.querySelector('label')!;
const box = () => screen.getByRole('combobox');

describe('boş değerli seçim kutusu', () => {
  it('boş seçeneğin adını yazar ve etiketi yukarı alır', () => {
    show(<TextField select label="Şube" value="" onChange={() => undefined}>{options('Bütün şubeler')}</TextField>);
    expect(box()).toHaveTextContent('Bütün şubeler');
    expect(label()).toHaveAttribute('data-shrink', 'true');
    expect(document.querySelector('legend')).toHaveTextContent('Şube');
    expect(box().closest('.MuiInputBase-root')).not.toHaveClass(UNCHOSEN_CLASS);
  });

  it('klavyeyle şube seçilip bütün şubelere dönünce kapsam okunur ve odak kutuda kalır', async () => {
    const user = userEvent.setup();
    show(<TextField select label="Şube" defaultValue="">{options('Bütün şubeler')}</TextField>);
    await user.tab();
    expect(box()).toHaveFocus();
    await user.keyboard('{Enter}{ArrowDown}{Enter}');
    expect(box()).toHaveTextContent('Alsancak');
    await user.keyboard('{Enter}{ArrowUp}{Enter}');
    expect(screen.getByLabelText('Şube')).toHaveTextContent('Bütün şubeler');
    expect(label()).toHaveAttribute('data-shrink', 'true');
    expect(box()).toHaveFocus();
  });

  it('denetimsiz kutuda da çalışır', () => {
    show(<TextField select label="Şube" defaultValue="">{options('Yok')}</TextField>);
    expect(box()).toHaveTextContent('Yok');
    expect(label()).toHaveAttribute('data-shrink', 'true');
  });

  it('boş seçeneği olmayan kutuda etiket içeride bekler; seçim yapılmış sanılmaz', () => {
    show(<TextField select required label="Şube" value="" onChange={() => undefined}>{options()}</TextField>);
    expect(box()).not.toHaveTextContent(/Alsancak|Yok/);
    expect(label()).toHaveAttribute('data-shrink', 'false');
  });

  it('zorunlu alanda ya da seçilemeyen seçenekte yazı yer tutucu olarak işaretlenir', () => {
    const { unmount } = show(<TextField select required label="Şube" value="" onChange={() => undefined}>{options('Seçin')}</TextField>);
    expect(box().closest('.MuiInputBase-root')).toHaveClass(UNCHOSEN_CLASS);
    unmount();
    show(<TextField select label="Şube" value="" onChange={() => undefined}><MenuItem value="" disabled>Şube seçin</MenuItem>{options()}</TextField>);
    expect(box().closest('.MuiInputBase-root')).toHaveClass(UNCHOSEN_CLASS);
  });

  it('seçim yapılınca değer görünür, yer tutucu kalkar', () => {
    show(<TextField select required label="Şube" value="a" onChange={() => undefined}>{options('Seçin')}</TextField>);
    expect(box()).toHaveTextContent('Alsancak');
    expect(box().closest('.MuiInputBase-root')).not.toHaveClass(UNCHOSEN_CLASS);
  });

  it('erişilebilir ad değişmez', () => {
    const { unmount } = show(<TextField select value="" onChange={() => undefined} slotProps={{ htmlInput: { 'aria-label': 'Rolleri gör' } }}>{options('Yok')}</TextField>);
    expect(screen.getByRole('combobox', { name: 'Rolleri gör' })).toHaveTextContent('Yok');
    unmount();
    show(<TextField select label="Şube" value="" onChange={() => undefined}>{options('Yok')}</TextField>);
    expect(screen.getByLabelText('Şube')).toBe(box());
  });

  it('kendi etiket ve gösterim ayarını yazan kutuya dokunmaz', () => {
    show(<TextField select label="Şube" value="" onChange={() => undefined} slotProps={{ select: { displayEmpty: true, renderValue: () => 'Özel' }, inputLabel: { shrink: true } }}>{options('Yok')}</TextField>);
    expect(box()).toHaveTextContent('Özel');
  });
});

describe('yatay satırdaki alan', () => {
  const css = () => [...document.styleSheets].flatMap((s) => [...s.cssRules]).map((r) => r.cssText).join('\n');
  const field = () => document.querySelector('.MuiTextField-root')!;

  it('satırın tamamını istemez; yazının yanında genişliğini paylaşır', () => {
    show(<Stack direction="row"><Typography>İşlem geçmişini gör</Typography><TextField label="Kapsam" /></Stack>);
    expect(css()).toMatch(/>\s*\.MuiTextField-root\s*\{[^}]*--alan-en: ?auto;[^}]*--alan-esnek: ?1 1 200px/);
    expect(getComputedStyle(field()).width).toContain('--alan-en');
  });

  it('telefonda alt alta, geniş ekranda yan yana dizilen satırda kural kırılma noktasına göre değişir', () => {
    show(<Stack direction={{ xs: 'column', sm: 'row' }}><TextField label="Ad" /></Stack>);
    expect(css()).toMatch(/min-width: ?600px\)\s*\{[^}]*>\s*\.MuiTextField-root\s*\{[^}]*--alan-en: ?auto/);
    expect(css()).toMatch(/min-width: ?0px\)\s*\{[^}]*>\s*\.MuiTextField-root\s*\{[^}]*--alan-en: ?100%/);
  });

  it('kendi genişliğini yazan alana dokunmaz', () => {
    show(<Stack direction="row"><TextField label="Adet" sx={{ width: 120 }} /></Stack>);
    expect(getComputedStyle(field()).width).toBe('120px');
    expect(getComputedStyle(field()).flex).not.toContain('--alan');
  });
});
