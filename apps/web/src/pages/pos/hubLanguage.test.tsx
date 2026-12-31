import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { HubIndicator } from './ConnectionIndicator';
import { LanguageScope } from './terminalLanguage';

const state = vi.hoisted(() => ({}));
vi.mock('./offline/OfflineContext', () => ({ useOfflineOptional: () => state }));

afterEach(() => { cleanup(); localStorage.clear(); });

it('ana kasanın fiş uyarısı göstergede terminalin dilinde yazar', () => {
  localStorage.setItem('ik.pos.language', 'de');
  Object.assign(state, { entries: [], hub: { role: 'hub', devices: 1, pending: 0, conflicts: 0, printIssue: 'Masa 4: basım yarıda kaldı. Mutfakta kontrol edin.' } });
  render(<LanguageScope.Provider value={{ id: '', languages: ['tr', 'de'] }}><HubIndicator /></LanguageScope.Provider>);
  expect(screen.getByText(/Masa 4: Druck wurde unterbrochen\. Bitte in der Küche prüfen\./)).toBeInTheDocument();
});
