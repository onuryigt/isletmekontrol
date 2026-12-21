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
import { render, type Vars } from './dictionary';

export function tmsg(template: string, vars?: Vars): string {
  return render(template, vars);
}
