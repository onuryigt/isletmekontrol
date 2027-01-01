/**
 * İşletmenin açılabildiği ülkeler ve o ülkenin vergi kuralları (docs/sozlesme/ulke-secimi.md).
 * Oranlar Ocak 2027'de geçerli KDV oranlarıdır, on binde; `standard` genel orandır. Ekran bu listeyi
 * `GET /countries` ile okur, kendi kopyasını tutmaz.
 */
import type { Tx } from '../db/prisma.service';

export interface CountryRules {
  code: string;
  timezone: string;
  rates: number[];
  standard: number;
  /** Ürün eklerken oran yazılmamışsa kullanılan oran. */
  defaultRate: number;
  /** Vergi numarasının o ülkedeki kısa adı. */
  taxId: string;
  /** Boşluk, nokta ve tire atılıp büyük harfe çevrildikten sonraki biçim. */
  taxPattern: string;
  taxExample: string;
  /** Vergi dairesi ve şirket türü listesi yalnız Türkiye'ye göredir. */
  local: boolean;
}

const country = (code: string, timezone: string, standard: number, other: number[], taxId: string, taxPattern: string, taxExample: string): CountryRules => ({
  code, timezone, standard, defaultRate: code === 'TR' ? 1000 : standard, rates: [0, ...other, standard].sort((a, b) => a - b), taxId, taxPattern, taxExample, local: code === 'TR',
});

export const COUNTRIES: readonly CountryRules[] = [
  country('TR', 'Europe/Istanbul', 2000, [100, 1000], 'VKN', '[0-9]{10,11}', '1234567890'),
  country('DE', 'Europe/Berlin', 1900, [700], 'USt-IdNr.', '(DE)?[0-9]{9}', 'DE123456789'),
  country('AT', 'Europe/Vienna', 2000, [490, 1000, 1300], 'UID', '(AT)?U[0-9]{8}', 'ATU12345678'),
  country('BE', 'Europe/Brussels', 2100, [600, 1200], 'BTW / TVA', '(BE)?[01][0-9]{9}', 'BE0123456789'),
  country('FR', 'Europe/Paris', 2000, [210, 550, 1000], 'N° TVA', '(FR)?[0-9A-Z]{2}[0-9]{9}', 'FR12345678901'),
  country('NL', 'Europe/Amsterdam', 2100, [900], 'Btw-nr.', '(NL)?[0-9]{9}B[0-9]{2}', 'NL123456789B01'),
  country('ES', 'Europe/Madrid', 2100, [400, 1000], 'NIF', '(ES)?([A-Z][0-9]{7}[0-9A-Z]|[0-9]{8}[A-Z])', 'B12345678'),
  country('IT', 'Europe/Rome', 2200, [400, 500, 1000], 'P. IVA', '(IT)?[0-9]{11}', '12345678901'),
  country('PL', 'Europe/Warsaw', 2300, [500, 800], 'NIP', '(PL)?[0-9]{10}', '1234567890'),
  country('RO', 'Europe/Bucharest', 2100, [1100], 'CIF', '(RO)?[0-9]{2,10}', 'RO12345678'),
  country('RS', 'Europe/Belgrade', 2000, [1000], 'PIB', '(RS)?[0-9]{9}', '123456789'),
  country('GB', 'Europe/London', 2000, [500], 'VAT No', '(GB)?([0-9]{9}|[0-9]{12})', 'GB123456789'),
  country('AZ', 'Asia/Baku', 1800, [], 'VÖEN', '[0-9]{10}', '1234567890'),
  country('UZ', 'Asia/Tashkent', 1200, [], 'STIR', '[0-9]{9}', '123456789'),
];

export const COUNTRY_CODES = COUNTRIES.map((c) => c.code);
/** Listede olmayan kod Türkiye sayılır. */
export const countryRules = (code: string | null | undefined): CountryRules => COUNTRIES.find((c) => c.code === code) ?? COUNTRIES[0];

export async function businessCountry(tx: Tx, businessId: string): Promise<CountryRules> {
  return countryRules((await tx.business.findUnique({ where: { id: businessId }, select: { country: true } }))?.country);
}

/** Ülke değişince saat dilimi: kişi başka seçmediyse yeni ülkeninki. Elle değiştirilmiş dilime dokunulmaz. */
export function countryTimezone(before: { country: string; timezone: string }, dto: { country?: string; timezone?: string }): { timezone?: string } {
  if (!dto.country || dto.country === before.country || dto.timezone || before.timezone !== countryRules(before.country).timezone) return {};
  return { timezone: countryRules(dto.country).timezone };
}
