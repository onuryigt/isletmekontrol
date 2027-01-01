import { Alert, Dialog, DialogActions, DialogContent } from '@mui/material';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useDialogErrorsInView } from './dialogErrors';

const scroll = vi.fn();
const original = { rect: Element.prototype.getBoundingClientRect, scroll: Element.prototype.scrollIntoView };
let top = 900;
beforeEach(() => {
  scroll.mockClear();
  top = 900;
  Element.prototype.scrollIntoView = scroll;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const [y, h] = this.matches('.MuiAlert-root') ? [top, 50] : [0, 600];
    return { top: y, bottom: y + h, left: 0, right: 300, width: 300, height: h, x: 0, y, toJSON: () => '' } as DOMRect;
  };
});
afterEach(() => {
  Element.prototype.getBoundingClientRect = original.rect;
  Element.prototype.scrollIntoView = original.scroll;
});

function Page({ severity = 'error' }: { severity?: 'error' | 'success' }) {
  useDialogErrorsInView();
  const [failed, setFailed] = useState(false);
  return (
    <Dialog open>
      <DialogContent>{failed && <Alert severity={severity}>Nedenini seçin.</Alert>}</DialogContent>
      <DialogActions><button onClick={() => setFailed(true)}>Kaydet</button></DialogActions>
    </Dialog>
  );
}

it('pencerede görünmeyen hata kaydırılır; aynı hata yeniden çıkınca da', async () => {
  render(<Page />);
  fireEvent.click(screen.getByText('Kaydet'));
  await waitFor(() => expect(scroll).toHaveBeenCalled());
  scroll.mockClear();
  await new Promise((r) => setTimeout(r, 150));
  scroll.mockClear();
  fireEvent.click(screen.getByText('Kaydet'));
  await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
});

it('görünen hata ve başarı notu kaydırmaz', async () => {
  top = 100;
  const { unmount } = render(<Page />);
  fireEvent.click(screen.getByText('Kaydet'));
  await new Promise((r) => setTimeout(r, 150));
  unmount();
  top = 900;
  render(<Page severity="success" />);
  fireEvent.click(screen.getByText('Kaydet'));
  await new Promise((r) => setTimeout(r, 150));
  expect(scroll).not.toHaveBeenCalled();
});
