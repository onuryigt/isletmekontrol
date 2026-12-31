/**
 * k5-kapanis (9): sunucu, personelin yazdığı kalem notundan bu ürünün
 * kapsamına girmeyen hazır notu ayıklar (reddetmez) ve yanıtta bildirir
 * (`droppedNotes`). Kasa, paket formu ve çevrimdışı kuyruk aynı kısa bilgiyi
 * gösterir: "şu not bu ürün için geçerli değil, çıkarıldı".
 */
import { type SharedText, turkishText } from './terminalLanguage';
import type { DroppedNote } from '../../lib/pos';

export type { DroppedNote };

/** Kısa bilgi metni; ayıklanan not yoksa null. */
export function droppedNotesText(list: readonly DroppedNote[] | null | undefined, t: SharedText = turkishText): string | null {
  const items = (list ?? []).filter((d) => d.notes?.length);
  if (!items.length) return null;
  return items
    .map((d) =>
      d.notes.length === 1
        ? t('"{not}" notu {urun} için geçerli değil, çıkarıldı.', { not: d.notes[0]!, urun: d.name })
        : t('"{notlar}" notları {urun} için geçerli değil, çıkarıldı.', { notlar: d.notes.join(' · '), urun: d.name }),
    )
    .join(' ');
}
