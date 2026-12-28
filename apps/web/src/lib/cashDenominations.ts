// TRY tutarları kuruş cinsindendir. Eski sunucular 500 TL'yi de döndürebilir.
// Yalnız sayım satırlarını sınırla, toplam tutarı veya diğer para birimlerini değil.
const tryUnits = new Set([20000, 10000, 5000, 2000, 1000, 500, 100, 50, 25, 10, 5, 1]);

export function cashDenominations(values: number[], currency = 'TRY') {
  if (currency !== 'TRY') return values;
  return [...new Set(values.filter(value => tryUnits.has(value)))];
}
