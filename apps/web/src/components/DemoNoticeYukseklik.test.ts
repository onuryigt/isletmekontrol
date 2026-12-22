import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

/**
 * Deneme uyarısının örttüğü iki yer. Düzeltmeden önceki Chromium ölçümleri:
 *  - paket servis şeridi açıkken "Ödeme al" 1366x768'de 771. piksele iniyordu (ekran 768),
 *    telefonda alt çubuk 859. piksele iniyordu (ekran 844);
 *  - QR menüde sepetin ilk 19 pikseli uyarının altında kalıyordu.
 */
const css = (file: string) => readFileSync(resolve(__dirname, '../pages/pos/delivery', file), 'utf8');
const ruleOf = (text: string, selector: string) => {
  const at = text.indexOf(selector);
  expect(at, selector).toBeGreaterThan(-1);
  return text.slice(at, text.indexOf('}', at));
};

it('paket servis şeridi açıkken satış ekranının boyu uyarıyı da düşer', () => {
  expect(ruleOf(css('delivery-workspace.css'), '.marketplace-watch:not(:empty) + .MuiBox-root')).toMatch(/--rp-(screen|demo)-height/);
});

it('QR menünün yapışkan sepeti uyarının altından başlar', () => {
  expect(ruleOf(css('delivery.css'), '.p7 .basket {')).toMatch(/top:[^;]*--rp-demo-height/);
});
