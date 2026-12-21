/**
 * Yapay zekâ kredisi paketleri (saf mantık).
 *
 * Paket kredisi aylık ücretsiz krediden sonra harcanır ve aydan aya
 * devreder (süresi dolmaz). Fiyatlar KDV hariç kuruştur; KDV abonelik
 * fiyatlarındaki oranla ayrıca eklenir.
 *
 * Satın almadan önce hesabın son 30 günlük kullanım hızına göre her paketin
 * tahmini kaç gün yeteceği ve hesaba uygun paket gösterilir.
 */
export interface CreditPack {
  key: 'S' | 'M' | 'L';
  label: string;
  credits: number;
  /** Paketle birlikte verilen hediye kredi. */
  bonus: number;
  netKurus: number;
}

export const CREDIT_PACKS: readonly CreditPack[] = [
  { key: 'S', label: 'Küçük paket', credits: 500, bonus: 0, netKurus: 25_000 },
  { key: 'M', label: 'Orta paket', credits: 2_000, bonus: 200, netKurus: 90_000 },
  { key: 'L', label: 'Büyük paket', credits: 5_000, bonus: 750, netKurus: 200_000 },
];

export function findPack(key: string): CreditPack | undefined {
  return CREDIT_PACKS.find((p) => p.key === key);
}

export function packTotals(pack: CreditPack, vatPercent: number) {
  const taxKurus = Math.round((pack.netKurus * vatPercent) / 100);
  return { netKurus: pack.netKurus, taxKurus, totalKurus: pack.netKurus + taxKurus, totalCredits: pack.credits + pack.bonus };
}

/**
 * Paketin bu kullanım hızıyla kaç gün yeteceği. Hız, aylık ücretsiz kredinin
 * karşılamadığı günlük kullanımdır; ücretsiz kredi yetiyorsa paket hiç
 * harcanmaz (null: "kullanım hızınızla bitmez").
 */
export function daysCovered(credits: number, used30: number, monthlyFree: number): number | null {
  const overflowPerDay = Math.max(0, used30 - monthlyFree) / 30;
  if (overflowPerDay <= 0) return null;
  return Math.floor(credits / overflowPerDay);
}

/**
 * Önerilen paket: bir aylık taşmayı karşılayan en küçük paket; hiçbiri
 * karşılamıyorsa en büyük paket. Taşma yoksa öneri yok.
 */
export function recommendPack(used30: number, monthlyFree: number): CreditPack['key'] | null {
  const overflow = Math.max(0, used30 - monthlyFree);
  if (overflow <= 0) return null;
  return (CREDIT_PACKS.find((p) => p.credits + p.bonus >= overflow) ?? CREDIT_PACKS[CREDIT_PACKS.length - 1]).key;
}
