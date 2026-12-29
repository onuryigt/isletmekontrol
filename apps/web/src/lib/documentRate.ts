export function documentRate(text: string) {
  if (!/^\d+(?:[.,]\d{1,6})?$/.test(text.trim())) return null;
  const rate = Number(text.trim().replace(',', '.'));
  return rate > 0 && rate <= 100000 ? rate : null;
}
