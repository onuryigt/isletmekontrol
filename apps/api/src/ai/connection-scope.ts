/**
 * Dış asistan bağlantısının kapsamı: okunan veri grupları (saf modül).
 *
 * Bütün gruplar yalnız açıkça seçilir. Bugünkü ekran ve kesintideki eski cihaz
 * hiçbir grup seçilmediğinde grup alanını hiç göndermez ve kişiye "bütün gruplar
 * açılır" yazar; o istek bu yüzden aynen kabul edilir. Yeni alanlardan birini
 * gönderen ekran ise seçimi açıkça yapmak zorundadır.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';

import type { Access } from '../access/access';

export const CONNECTION_CATEGORIES = ['SALES', 'FINANCE', 'STAFF', 'OPERATIONS'] as const;

export const CONNECT_DENIED = 'Dış asistan bağlama yetkiniz yok.';

/** Bağlantı açmak ve yetkisini genişletmek ayrı izindir; kesmek ve daraltmak değildir. */
export function assertCanConnect(access: Access) {
  if (!access.has('AI_CONNECT')) throw new ForbiddenException({ statusCode: 403, code: 'AI_CONNECT_DENIED', message: CONNECT_DENIED });
}

export interface CategoryChoice {
  categories?: string[];
  allCategories?: boolean;
}

/** `newScreen`: istek yeni alanlardan birini taşıyor. */
export function chosenCategories(input: CategoryChoice, newScreen: boolean): { categories: string[]; allCategories: boolean | null } {
  const categories = [...new Set(input.categories ?? [])];
  if (categories.some((c) => !(CONNECTION_CATEGORIES as readonly string[]).includes(c))) throw new BadRequestException('Bilinmeyen veri grubu.');
  if (input.allCategories && categories.length) {
    throw new BadRequestException({ statusCode: 400, code: 'AI_CATEGORY_CONFLICT', message: 'Ya bütün veri gruplarını ya da tek tek grupları seçin.' });
  }
  if (input.allCategories) return { categories: [], allCategories: true };
  if (categories.length) return { categories, allCategories: false };
  if (input.categories === undefined && input.allCategories === undefined && !newScreen) return { categories: [], allCategories: null };
  throw new BadRequestException({ statusCode: 400, code: 'AI_CATEGORY_REQUIRED', message: 'Asistanın okuyabileceği en az bir veri grubu seçin ya da bütün grupları açıkça seçin.' });
}

export const allowsAllCategories = (c: { categories: string[]; allCategories: boolean | null }): boolean => c.allCategories ?? !c.categories.length;

/** Okunabilen gruplar; `null`: hepsi, boş dizi: hiçbiri. */
export const readableCategories = (c: { categories: string[]; allCategories: boolean | null }): string[] | null => (allowsAllCategories(c) ? null : c.categories);
