import { useEffect, useState } from 'react';

/** Değer `delay` ms boyunca değişmeden kalınca yenisini verir (yazarken her tuşta istek atmamak için). */
export function useDebounced<T>(value: T, delay = 250): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return settled;
}
