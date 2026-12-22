import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/inter-tight';
import { BrowserRouter } from 'react-router-dom';

import { App } from './App';
import { RoofShortcut } from './RoofShortcut';
import { BRAND, isRoofDomain } from './config';
import { roofPortal } from './lib/staffSite';
import { initErrorReporting, reportError } from './lib/error-reporting';

// Hata takibi: sunucu adres verdiyse açılır (bkz. docs/asama-14.md).
initErrorReporting();
if (isRoofDomain) {
  document.title = [BRAND, roofPortal()].filter(Boolean).join(' ');
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', document.title);
}

createRoot(document.getElementById('root')!, {
  // React'in yakaladığı bileşen hataları da takibe gider; konsola yazma sürer.
  onUncaughtError: (error, info) => {
    console.error(error);
    reportError(error, { mechanism: 'react', componentStack: info.componentStack ?? undefined });
  },
  onCaughtError: (error, info) => {
    console.error(error);
    reportError(error, { mechanism: 'react-error-boundary', componentStack: info.componentStack ?? undefined });
  },
}).render(
  <StrictMode>
    <BrowserRouter>
      {isRoofDomain && <RoofShortcut />}
      <App />
    </BrowserRouter>
  </StrictMode>,
);

// Hizmet çalışanı yalnızca üretim derlemesinde: geliştirmede önbellek karışıklığı olmasın.
if (import.meta.env.PROD && import.meta.env.VITE_PRIVATE_RC6 !== '1' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
