/**
 * M23: yeni kalemin varsayılan marşı. Marş sistemi işletmede açıksa ve
 * adisyon bir masadaysa (marşlar yalnız masada işler) kalem, açık bir marş
 * verilmediği sürece ürünün servis sırasıyla; ürününki boşsa kategori
 * zincirinde en yakın servis sırasıyla açılır. Kullanıcı sonradan marşı
 * değiştirebilir (ASSIGN_COURSE).
 */
import type { Tx } from '../../db/prisma.service';
import { effectiveCourseNo } from '../menu-tree';
import { effectivePrintSettings } from '../printing/print-settings';

export async function coursesEnabled(tx: Tx, businessId: string): Promise<boolean> {
  const row = await tx.posPrintSettings.findUnique({ where: { businessId }, select: { settings: true } });
  return effectivePrintSettings(row?.settings).coursesEnabled;
}

/** Marş numarası (1–9) ya da null. */
export async function defaultCourse(
  tx: Tx,
  scope: { businessId: string; tableId: string | null },
  item: { courseNo: number | null; menuCategoryId: string | null },
): Promise<number | null> {
  if (!scope.tableId) return null;
  if (!(await coursesEnabled(tx, scope.businessId))) return null;
  if (item.courseNo != null) return validCourse(item.courseNo);
  if (!item.menuCategoryId) return null;
  const cats = await tx.posMenuCategory.findMany({ where: { businessId: scope.businessId }, select: { id: true, parentId: true, name: true, courseNo: true } });
  return validCourse(effectiveCourseNo(cats, item));
}

const validCourse = (n: number | null) => (n != null && Number.isInteger(n) && n >= 1 && n <= 9 ? n : null);
