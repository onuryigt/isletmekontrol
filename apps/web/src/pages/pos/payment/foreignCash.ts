export type Rate = { code: string; rate: number };
export type ForeignCash = Rate & { amount: number };

export function validRate({ code, rate }: Rate) {
  return /^[A-Z]{3}$/.test(code) && rate >= 0.0001 && rate <= 1_000_000 &&
    Math.round(rate * 1e6) / 1e6 === rate;
}

// Kur altı ondalık, tutar sent. Yarım kuruşta kayan nokta çarpımı aşağı yuvarlayabilir.
export function equivalent(rate: Rate, amount: number | null) {
  if (!validRate(rate) || !amount || !Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000_000) return null;
  const value = Number((BigInt(amount) * BigInt(Math.round(rate.rate * 1e6)) + 500000n) / 1000000n);
  return value >= 1 && value <= 1_000_000_000 ? value : null;
}
