/**
 * Süzgeçleri adres çubuğunda tutar (51. aşama, docs/ortak-desenler.md):
 * sayfa yenilenince ya da bağlantı paylaşılınca aynı görünüm açılır.
 * Varsayılan değerler adrese yazılmaz; geçersiz değer okunurken varsayılana
 * döner. Geçmişe yeni kayıt eklemez (geri tuşu sayfadan çıkar).
 */
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

export type FilterSpec<K extends string> = Record<K, { default: string; valid?: (v: string) => boolean }>;

export function useUrlFilters<K extends string>(spec: FilterSpec<K>): {
  values: Record<K, string>;
  set(patch: Partial<Record<K, string | null>>): void;
  reset(): void;
  /** Varsayılandan farklı süzgeç sayısı ("Süzgeçleri temizle (2)"). */
  active: number;
} {
  const [params, setParams] = useSearchParams();
  const keys = Object.keys(spec) as K[];
  const raw = keys.map((k) => params.get(k) ?? '').join('\u0000');
  const values = useMemo(() => {
    const out = {} as Record<K, string>;
    for (const k of keys) {
      const v = params.get(k);
      const { default: def, valid } = spec[k];
      out[k] = v !== null && v !== '' && (!valid || valid(v)) ? v : def;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw]);
  const set = useCallback(
    (patch: Partial<Record<K, string | null>>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch) as [K, string | null | undefined][]) {
            if (v === null || v === undefined || v === '' || v === spec[k]?.default) next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setParams],
  );
  const reset = useCallback(() => set(Object.fromEntries(keys.map((k) => [k, null])) as Partial<Record<K, null>>), [set, keys.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = keys.filter((k) => values[k] !== spec[k].default).length;
  return { values, set, reset, active };
}
