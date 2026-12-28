import { fireEvent, render, screen } from '@testing-library/react-native';

import { Button, Field } from '../src/ui/components';
import { banners, brandColors, buttonColors, colors } from '../src/ui/theme';

function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    const [r, g, blue] = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return r * 0.2126 + g * 0.7152 + blue * 0.0722;
  };
  const left = luminance(a);
  const right = luminance(b);
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
}

it('marka, işlem ve durum renklerinde normal ve basılı metin kontrastını korur', () => {
  for (const [name, { fg, bg, pressed }] of Object.entries(buttonColors)) {
    const base = name === 'inverse' ? brandColors.ink : colors.bg;
    expect(contrast(fg, bg === 'transparent' ? base : bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(fg, pressed)).toBeGreaterThanOrEqual(4.5);
  }
  for (const { fg, bg } of Object.values(banners)) expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  for (const fg of [colors.text, colors.muted, colors.primary, colors.success, colors.danger, colors.warning, colors.info]) {
    expect(contrast(fg, colors.bg)).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(colors.inputBorder, colors.card)).toBeGreaterThanOrEqual(3);
});

it('işlem sürerken düğmenin başlığı okunabilir ve ikinci dokunuş çalışmaz', async () => {
  const action = jest.fn();
  await render(<Button title="Kaydet" loading onPress={action} />);
  const button = screen.getByRole('button', { name: 'Kaydet', busy: true, disabled: true });
  expect(button).toHaveStyle({ minHeight: 48, backgroundColor: colors.primary, borderRadius: 9999 });
  await fireEvent.press(button);
  expect(action).not.toHaveBeenCalled();
});

it('odak geri çağrılarını ve hata önceliğini korur', async () => {
  const focus = jest.fn();
  const blur = jest.fn();
  const props = { label: 'Tutar', onFocus: focus, onBlur: blur, style: { minHeight: 52 } };
  const view = await render(<Field {...props} />);
  const field = screen.getByLabelText('Tutar');
  await fireEvent(field, 'focus');
  expect(focus).toHaveBeenCalledTimes(1);
  expect(field).toHaveStyle({ borderColor: colors.primary, minHeight: 52 });
  await view.rerender(<Field {...props} error="Tutar eksik" />);
  expect(field).toHaveStyle({ borderColor: colors.danger });
  expect(screen.getByRole('alert')).toHaveTextContent('Tutar eksik');
  await fireEvent(field, 'blur');
  expect(blur).toHaveBeenCalledTimes(1);
});
