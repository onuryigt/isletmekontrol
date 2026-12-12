/** Ekran yolundaki parametre: dizi gelirse ilki, yoksa undefined. */
export function firstParam(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return s ? s : undefined;
}

/** Kayıt kimliği gibi görünen parametreler (bildirimden gelen bağlantıda başka bir şey olmasın). */
export function idParam(v: string | string[] | undefined): string | undefined {
  const s = firstParam(v);
  return s && /^[A-Za-z0-9-]{1,64}$/.test(s) ? s : undefined;
}
