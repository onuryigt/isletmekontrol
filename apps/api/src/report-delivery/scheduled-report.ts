/**
 * Abonelikle gönderilen süzgeçli satış raporu: süzgeçlerin doğrulanması ve
 * dönemin raporun kendi tarih alanlarına çevrilmesi. Veritabanına dokunmaz.
 *
 * Tarih süzgeci saklanmaz: her gönderim aboneliğin dönemini yazar. İşletme ve
 * şube de saklanmaz, aboneliğin kapsamı geçerlidir.
 */
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { tmsg } from '../i18n/msg';
import { DepthQueryDto } from '../sales/dto';
import { addDays } from './digest';

/** Zamanlamadan ya da dosya biçiminden gelen alanlar; süzgeç olarak saklanmaz. */
const DROPPED = new Set(['from', 'to', 'from2', 'to2', 'day', 'day2', 'days', 'limit', 'offset', 'format']);
const MAX_VALUE = 6000;

export async function reportFilters(raw: Record<string, unknown>, scope: { businessId: string | null; branchId: string | null }): Promise<Record<string, string>> {
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (DROPPED.has(k) || v === '' || v === null || v === undefined) continue;
    if (typeof v !== 'string' || v.length > MAX_VALUE) throw new BadRequestException(tmsg('Süzgeç değeri geçersiz: {k}', { k }));
    if (k === 'businessId' || k === 'branchId') {
      // Sessizce atılsa rapor kişinin seçtiğinden geniş kapsamla giderdi.
      if (v !== scope[k]) throw new BadRequestException('Raporun işletmesini ve şubesini aboneliğin kapsamından seçin.');
      continue;
    }
    params[k] = v;
  }
  const errors = await validate(plainToInstance(DepthQueryDto, params), { whitelist: true, forbidNonWhitelisted: true });
  if (errors.length) {
    const { constraints, property } = errors[0];
    if (!constraints || 'whitelistValidation' in constraints) throw new BadRequestException(tmsg('Bilinmeyen süzgeç: {property}', { property }));
    throw new BadRequestException(Object.values(constraints)[0]);
  }
  return params;
}

/** Kayıtlı süzgeç ve gönderim dönemi → rapor isteği. */
export function reportQuery(slug: string, params: Record<string, string>, scope: { businessId: string | null; branchId: string | null }, period: { from: string; to: string }, today: string): DepthQueryDto {
  // Tek tarih aralığı almayan raporlar dönemin son gününe göre kurulur; önizlemede dönem henüz bitmemiş olabilir.
  const last = period.to < today ? period.to : today;
  const days =
    slug === 'day-compare'
      ? { day: last, day2: addDays(last, -7) }
      : slug === 'days-side'
        ? { days: Array.from({ length: 7 }, (_, i) => addDays(last, i - 6)).join(',') }
        : {};
  return plainToInstance(DepthQueryDto, {
    ...params,
    from: period.from,
    to: period.to,
    ...days,
    ...(scope.branchId ? { branchId: scope.branchId } : scope.businessId ? { businessId: scope.businessId } : {}),
  });
}
