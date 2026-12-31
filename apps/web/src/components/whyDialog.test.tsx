import { createTheme, ThemeProvider } from '@mui/material';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { WhyDialog } from './WhyDialog';

afterEach(() => vi.restoreAllMocks());

it('çift dokunuşun ikincisi yeni açılan neden penceresini kapatmaz; sonraki boşluğa dokunuş kapatır', () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
  const close = vi.fn();
  render(<ThemeProvider theme={createTheme()}><WhyDialog title="Neden değişti?" error={null} retry={() => {}} onClose={close}>Üç satış</WhyDialog></ThemeProvider>);
  const outside = screen.getByRole('dialog').parentElement!;
  const tap = () => { fireEvent.mouseDown(outside); fireEvent.click(outside); };
  now.mockReturnValue(1_000_200);
  tap();
  expect(close).not.toHaveBeenCalled();
  now.mockReturnValue(1_001_000);
  tap();
  expect(close).toHaveBeenCalledTimes(1);
});
