/**
 * Testte bütün kasalar aynı belgede ve aynı `localStorage` üzerinde durur; gerçekte
 * her cihazın menü kopyası kendi deposundadır. Bu sarmalayıcı menü kopyasını cihaz
 * başına ayırır: bir kasanın menüsü ötekininkini ezmez.
 *
 * Kullanım: `vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil()));`
 */
type Fn = (...a: any[]) => any;
const kutu = new Map<string, Record<string, string>>();
export const menuKutulariniBosalt = () => kutu.clear();
/** Cihazın menü kopyası silinir (bozulmuş ya da temizlenmiş depo); dönen işlev geri koyar. */
export function menuyuSil(id: string): () => void {
  const eski = kutu.get(id) ?? {};
  kutu.set(id, {});
  return () => void kutu.set(id, eski);
}

export function cihazBasinaMenu<T extends Record<string, unknown>>(asil: T): T {
  const on = asil.POS_PACKAGE_KEY as string;
  const temizle = () => {
    for (const k of Object.keys(localStorage)) if (k.startsWith(on)) localStorage.removeItem(k);
  };
  const icinde = (id: string, is: () => unknown) => {
    temizle();
    for (const [k, v] of Object.entries(kutu.get(id) ?? {})) localStorage.setItem(k, v);
    try {
      return is();
    } finally {
      kutu.set(id, Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith(on)).map((k) => [k, localStorage.getItem(k)!])));
      temizle();
    }
  };
  const sar = (ad: string, kim: (...a: any[]) => string | undefined) => {
    const f = asil[ad] as Fn | undefined;
    return f ? { [ad]: (...a: any[]) => icinde(kim(...a) ?? '', () => f(...a)) } : {};
  };
  return {
    ...asil,
    ...sar('readCachedPackage', (id) => id),
    ...sar('writeCachedPackage', (p) => p?.terminal?.id),
    // Yalnız yeni sürümlerde olanlar.
    ...sar('reviewLegacyMenu', (id) => id),
    ...sar('confirmLegacyMenu', (p) => p?.terminal?.id),
  };
}
