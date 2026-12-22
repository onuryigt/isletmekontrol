import { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { scanBarcode } from '../../test/scanBarcode';
import { useBarcode } from './useBarcode';

/**
 * Ürünler göründüğü an okutulan barkod kaybolmaz. React'in `act` ortamı kapatılır:
 * açıkken bütün etkiler hemen koşar ve aradaki boşluk hiç görünmez.
 */
const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let before: boolean | undefined;
beforeEach(() => { before = env.IS_REACT_ACT_ENVIRONMENT; env.IS_REACT_ACT_ENVIRONMENT = false; });
afterEach(() => { env.IS_REACT_ACT_ENVIRONMENT = before; });

function Till({ onScan }: { onScan(code: string): void }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { const t = setTimeout(() => setReady(true), 20); return () => clearTimeout(t); }, []);
  useBarcode(onScan, ready);
  return ready ? <button>Çay</button> : null;
}

it('ürünler göründüğü an okutulan barkod alınır', async () => {
  const onScan = vi.fn();
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  const shown = new Promise<void>((resolve) => {
    const seen = new MutationObserver(() => {
      if (!box.querySelector('button')) return;
      seen.disconnect();
      scanBarcode('8690000000017');
      resolve();
    });
    seen.observe(box, { childList: true, subtree: true });
  });
  root.render(<Till onScan={onScan} />);
  await shown;
  expect(onScan).toHaveBeenCalledExactlyOnceWith('8690000000017');
  root.unmount();
  box.remove();
});
