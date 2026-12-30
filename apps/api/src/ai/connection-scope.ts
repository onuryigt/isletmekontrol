/**
 * Dış asistan bağlantısının kapsamı: okunan veri grupları (saf modül).
 *
 * Bütün gruplar yalnız açıkça seçilir. Bugünkü ekran ve kesintideki eski cihaz
 * hiçbir grup seçilmediğinde grup alanını hiç göndermez ve kişiye "bütün gruplar
 * açılır" yazar; o istek bu yüzden aynen kabul edilir. Yeni alanlardan birini
 * gönderen ekran ise seçimi açıkça yapmak zorundadır.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';
import type { Access } from '../access/access';
import { TOOL_CATALOG } from './catalog';

export const CONNECTION_CATEGORIES = ['SALES', 'FINANCE', 'STAFF', 'OPERATIONS'] as const;

/** Tek başına verilebilen raporlar: birkaç grubu birleştiren özet ve kişi adı içeren rapor verilmez. */
const GRANTABLE_READS = TOOL_CATALOG.filter((t) => !t.combined && !t.personal);
export const GRANTABLE_READ_TOOLS: string[] = GRANTABLE_READS.map((t) => t.key);

export interface ReadToolView { name: string; title: string; category: string }
/** Kişinin bugünkü yetkisiyle bağlantıya verebileceği raporlar. */
export const readToolViews = (available: { key: string; question: string; category: string }[]): ReadToolView[] =>
  available.filter((t) => GRANTABLE_READ_TOOLS.includes(t.key)).map((t) => ({ name: t.key, title: t.question, category: t.category }));

export const CONNECT_DENIED = 'Dış asistan bağlama yetkiniz yok.';

/** Bağlantı açmak ve yetkisini genişletmek ayrı izindir; kesmek ve daraltmak değildir. */
export function assertCanConnect(access: Access) {
  if (!access.has('AI_CONNECT')) throw new ForbiddenException({ statusCode: 403, code: 'AI_CONNECT_DENIED', message: CONNECT_DENIED });
}

export interface CategoryChoice {
  categories?: string[];
  allCategories?: boolean;
  readTools?: string[];
}

/** `newScreen`: istek yeni alanlardan birini taşıyor. */
export function chosenCategories(input: CategoryChoice, newScreen: boolean): { categories: string[]; allCategories: boolean | null; readTools?: string[] } {
  if (input.readTools?.length) {
    if (input.categories?.length || input.allCategories) {
      throw new BadRequestException({ statusCode: 400, code: 'AI_CATEGORY_CONFLICT', message: tmsg('Ya veri gruplarını ya da tek tek raporları seçin.') });
    }
    const readTools = [...new Set(input.readTools)];
    const picked = new Set<string>(GRANTABLE_READS.filter((t) => readTools.includes(t.key)).map((t) => t.category));
    return { categories: CONNECTION_CATEGORIES.filter((c) => picked.has(c)), allCategories: false, readTools };
  }
  const categories = [...new Set(input.categories ?? [])];
  if (categories.some((c) => !(CONNECTION_CATEGORIES as readonly string[]).includes(c))) throw new BadRequestException('Bilinmeyen veri grubu.');
  if (input.allCategories && categories.length) {
    throw new BadRequestException({ statusCode: 400, code: 'AI_CATEGORY_CONFLICT', message: 'Ya bütün veri gruplarını ya da tek tek grupları seçin.' });
  }
  if (input.allCategories) return { categories: [], allCategories: true };
  if (categories.length) return { categories, allCategories: false };
  if (input.categories === undefined && input.allCategories === undefined && input.readTools === undefined && !newScreen) return { categories: [], allCategories: null };
  throw new BadRequestException({ statusCode: 400, code: 'AI_CATEGORY_REQUIRED', message: 'Asistanın okuyabileceği en az bir veri grubu seçin ya da bütün grupları açıkça seçin.' });
}

export const allowsAllCategories = (c: { categories: string[]; allCategories: boolean | null }): boolean => c.allCategories ?? !c.categories.length;

/** Okunabilen gruplar; `null`: hepsi, boş dizi: hiçbiri. */
export const readableCategories = (c: { categories: string[]; allCategories: boolean | null }): string[] | null => (allowsAllCategories(c) ? null : c.categories);
