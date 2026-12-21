import { fireEvent } from '@testing-library/react';

// Okuyucuyu klavye olaylarıyla taklit et. Gerçek zaman kullanılırsa yoğun CI
// yükü altında iki tuş arasına 35 ms girerek bir barkodu ikiye bölebiliyor.
export function scanBarcode(code: string) {
  const started = Date.now() + 150;
  [...code, 'Enter'].forEach((key, i) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    Object.defineProperty(event, 'timeStamp', { value: started + i * 5 });
    fireEvent(document.activeElement ?? document.body, event);
  });
}
