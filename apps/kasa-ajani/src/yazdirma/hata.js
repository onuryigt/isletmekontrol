// Yazdırma ve cihaz hataları: panelin anladığı kodlarla (docs/pos-6.md §3.1).

export const PRINT_ERROR_CODES = ['DELIVERY_UNKNOWN', 'PAPER_OUT', 'OFFLINE', 'TIMEOUT', 'COVER_OPEN', 'NO_PRINTER', 'UNSUPPORTED', 'DRIVER_ERROR'];

export class PrintError extends Error {
  /** @param {string} code PRINT_ERROR_CODES'tan biri */
  constructor(code, message) {
    super(message);
    this.code = PRINT_ERROR_CODES.includes(code) ? code : 'DRIVER_ERROR';
  }
}

/** Herhangi bir hatayı PrintError'a çevirir. */
export function asPrintError(e) {
  if (e instanceof PrintError) return e;
  return new PrintError('DRIVER_ERROR', String(e?.message ?? e).slice(0, 300));
}

/** İşlemi süreyle sınırlar; süre dolarsa verilen kodla hata. */
export function withTimeout(promise, ms, code, message) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, rej) => {
      t = setTimeout(() => rej(new PrintError(code, message)), ms);
    }),
  ]).finally(() => clearTimeout(t));
}
