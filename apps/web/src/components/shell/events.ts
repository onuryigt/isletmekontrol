/**
 * Kabuk olayları: üst çubuktaki düğmeler, komut paleti ve tur yöneticisi
 * birbirini doğrudan tanımadan haberleşir (pencere olayları).
 */
export const PALETTE_EVENT = 'ik:palette';
export const TOUR_EVENT = 'ik:tour';

export const openPalette = () => window.dispatchEvent(new CustomEvent(PALETTE_EVENT));
export const startTour = (key: string, step = 0) => window.dispatchEvent(new CustomEvent(TOUR_EVENT, { detail: { key, step } }));

/** Mac'te Cmd, diğerlerinde Ctrl. */
export const modKey = () => (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl');
