/** Sadakat sayfalarında puan ve tutarlar seçili işletmenin para biriminde yazılır. */
import { createContext, useContext } from 'react';

/** Boşsa (eski sunucu) lira. */
export const LoyaltyCurrency = createContext<string | undefined>(undefined);
export const useLoyaltyCurrency = () => useContext(LoyaltyCurrency);

/** "En az harcama (TL)" → "En az harcama (EUR)": sondaki ayraç her dilde birimdir. */
export const unitLabel = (label: string, currency: string | undefined) =>
  !currency || currency === 'TRY' ? label : label.replace(/\([^()]*\)\s*$/, `(${currency})`);
