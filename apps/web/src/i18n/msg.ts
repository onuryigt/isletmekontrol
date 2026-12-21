// apps/api/src/i18n/msg.ts kopyası. Güncellemek için node apps/web/scripts/sync-print-render.mjs çalıştırın.
export type Vars = Record<string, unknown>;

/** `{ad}`, `{tutar}`, `{şube}` gibi yer tutucular. */
export const PLACEHOLDER = /\{([\p{L}_][\p{L}\p{N}_]*)\}/gu;

/**
 * Şablonu değerlerle doldurur. Değer `String()` ile yazılır: eski
 * `${x}` şablon dizgisiyle bayt bayt aynı sonuç. Değeri verilmeyen yer
 * tutucu olduğu gibi kalır.
 */
export function render(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(PLACEHOLDER, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole,
  );
}

/**
 * Hata iletisi şablonu. İçine değer gömülen ileti
 *
 *   new BadRequestException(`Stok yetersiz: ${ad}`)
 *
 * yerine
 *
 *   new BadRequestException(tmsg('Stok yetersiz: {ad}', { ad }))
 *
 * biçiminde yazılır. Sonuç Türkçe metindir ve eskisiyle bayt bayt aynıdır;
 * yanıt dili süzgeci (`response-language.ts`) bu metni sözlükteki şablonla
 * eşleştirip değerleri koruyarak istek diline çevirir. Değişkensiz sabit
 * iletinin `tmsg` ile sarılması gerekmez; yardımcı işlevlerden geçerek atılan
 * sabit iletiler sözlük denetiminin görmesi için `tmsg('…')` ile işaretlenebilir.
 */
export function tmsg(template: string, vars?: Vars): string {
  return render(template, vars);
}
