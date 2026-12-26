/**
 * Görevin saf mantığı (43. aşama): kontrol listesi maddeleri, hedef türü,
 * tamamlama koşulları ve değerlendirme. Veritabanı istemez, birim
 * testleriyle denenir.
 */
import { tmsg } from '../i18n/msg';
import { randomUUID } from 'node:crypto';

export type TargetKind = 'TEAM' | 'PERSON' | 'ROLE';

export const TARGET_LABEL: Record<TargetKind, string> = {
  TEAM: 'Ekip görevi',
  PERSON: 'Bireysel',
  ROLE: 'Rol tabanlı',
};

/** Görevin içinde saklanan kontrol listesi maddesi. */
export interface ChecklistItem {
  /** Maddenin kalıcı kimliği: fotoğraflar buna bağlanır. */
  id: string;
  text: string;
  done: boolean;
  /** İşaretlemeden önce bu maddeye fotoğraf eklenmeli mi. */
  photoRequired: boolean;
  /** Maddeye yazılan not. */
  note: string | null;
  doneAt: string | null;
  doneByName: string | null;
}

/** Şablonda, kuralda ve görev açılırken verilen madde tanımı. */
export interface ItemDef {
  text: string;
  photoRequired: boolean;
}

export const MAX_ITEM_NOTE = 500;
export const MAX_COMPLETION_NOTE = 1000;
/** Bir maddeye en fazla kaç fotoğraf eklenebilir. */
export const MAX_PHOTOS_PER_ITEM = 3;
/** Bir görevde (genel + maddeler) en fazla kaç fotoğraf olabilir. */
export const MAX_PHOTOS_TOTAL = 40;

/**
 * Saklanan kontrol listesini okur. Eski kayıtlarda kimlik yoktur: sırasından
 * türetilir ("i0", "i1", …), böylece aynı kayıt her okunuşta aynı kimliği verir.
 */
export function readChecklist(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value)) return [];
  const out: ChecklistItem[] = [];
  value.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object' || typeof (raw as { text?: unknown }).text !== 'string') return;
    const i = raw as Record<string, unknown>;
    out.push({
      id: typeof i.id === 'string' && i.id ? i.id : `i${index}`,
      text: i.text as string,
      done: i.done === true,
      photoRequired: i.photoRequired === true,
      note: typeof i.note === 'string' && i.note ? i.note : null,
      doneAt: typeof i.doneAt === 'string' ? i.doneAt : null,
      doneByName: typeof i.doneByName === 'string' ? i.doneByName : null,
    });
  });
  return out;
}

/** Madde tanımlarını okur: "metin" ya da { text, photoRequired }. Boş metinler atılır. */
export function readItemDefs(value: unknown): ItemDef[] {
  if (!Array.isArray(value)) return [];
  const out: ItemDef[] = [];
  for (const raw of value) {
    if (typeof raw === 'string') {
      if (raw.trim()) out.push({ text: raw.trim(), photoRequired: false });
    } else if (raw && typeof raw === 'object' && typeof (raw as { text?: unknown }).text === 'string') {
      const text = ((raw as { text: string }).text ?? '').trim();
      if (text) out.push({ text, photoRequired: (raw as { photoRequired?: unknown }).photoRequired === true });
    }
  }
  return out;
}

/** Tanımlardan yeni (işaretsiz) kontrol listesi. */
export function newChecklist(defs: ItemDef[]): ChecklistItem[] {
  return defs.map((d) => ({ id: randomUUID().slice(0, 8), text: d.text, done: false, photoRequired: d.photoRequired, note: null, doneAt: null, doneByName: null }));
}

/**
 * Yöneticinin düzenlediği liste: kimliği verilen madde eski notunu ve
 * işaret bilgisini korur, kimliği olmayan yeni madde olarak eklenir.
 */
export function mergeChecklist(
  previous: ChecklistItem[],
  next: { id?: string; text: string; done?: boolean; photoRequired?: boolean }[],
): ChecklistItem[] {
  const byId = new Map(previous.map((p) => [p.id, p]));
  const used = new Set<string>();
  return next
    .filter((n) => n.text.trim())
    .map((n) => {
      const old = n.id && !used.has(n.id) ? byId.get(n.id) : undefined;
      if (old) {
        used.add(old.id);
        const done = n.done ?? old.done;
        return {
          ...old,
          text: n.text.trim(),
          done,
          photoRequired: n.photoRequired ?? old.photoRequired,
          doneAt: done ? old.doneAt : null,
          doneByName: done ? old.doneByName : null,
        };
      }
      return { id: randomUUID().slice(0, 8), text: n.text.trim(), done: n.done === true, photoRequired: n.photoRequired === true, note: null, doneAt: null, doneByName: null };
    });
}

export interface CompletionCheck {
  photoRequired: boolean;
  noteRequired: boolean;
  /** Görevdeki bütün fotoğraflar (madde fotoğrafları dahil). */
  photos: { itemId: string | null }[];
  checklist: ChecklistItem[];
  note: string | null;
}

export type CompletionBlock = { code: 'PHOTO_REQUIRED' | 'ITEM_PHOTO_REQUIRED' | 'NOTE_REQUIRED'; message: string };

/** Görev tamamlanabilir mi? Engel varsa kullanıcıya gösterilecek metinle döner. */
export function completionBlock(c: CompletionCheck): CompletionBlock | null {
  if (c.photoRequired && c.photos.length === 0) {
    return { code: 'PHOTO_REQUIRED', message: tmsg('Bu görev fotoğraf istiyor. Tamamlamadan önce fotoğraf ekleyin.') };
  }
  const missing = c.checklist.filter((i) => i.photoRequired && !c.photos.some((p) => p.itemId === i.id));
  if (missing.length) {
    return {
      code: 'ITEM_PHOTO_REQUIRED',
      message:
        missing.length === 1
          ? tmsg('"{madde}" maddesi fotoğraf istiyor. Tamamlamadan önce bu maddeye fotoğraf ekleyin.', { madde: missing[0].text })
          : tmsg('{adet} madde fotoğraf istiyor. Tamamlamadan önce bu maddelere fotoğraf ekleyin.', { adet: missing.length }),
    };
  }
  if (c.noteRequired && !(c.note ?? '').trim()) {
    return { code: 'NOTE_REQUIRED', message: tmsg('Bu görev açıklama istiyor. Tamamlarken ne yaptığınızı kısaca yazın.') };
  }
  return null;
}

/** Görev zamanında mı bitti? Son zamanı olmayan görev zamanında sayılır. */
export function finishedOnTime(t: { dueAt: Date | null; completedAt: Date | null }): boolean {
  return !(t.dueAt && t.completedAt && t.completedAt > t.dueAt);
}

/** Planlı ve gerçek süre (dakika) ile farkı. Başlatılmadan bitirilen görevin gerçek süresi bilinmez. */
export function taskDurations(t: { plannedStartAt: Date | null; dueAt: Date | null; startedAt: Date | null; completedAt: Date | null }) {
  const minutes = (a: Date | null, b: Date | null) => (a && b ? Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000)) : null);
  const plannedMinutes = minutes(t.plannedStartAt, t.dueAt);
  const actualMinutes = minutes(t.startedAt, t.completedAt);
  return { plannedMinutes, actualMinutes, durationDifferenceMinutes: plannedMinutes !== null && actualMinutes !== null ? actualMinutes - plannedMinutes : null };
}

/** Değerlendirme bekleyen görev kaç saattir bekliyor. */
export function waitingHours(since: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / 3_600_000));
}

/**
 * Değerlendirmenin beklemeye başladığı an. Merkez onaylı görev onaylanana dek
 * değerlendirilemez; süre şubenin bitirdiği andan değil onaydan başlar.
 */
export const reviewableSince = (t: { completedAt: Date | null; approvedAt: Date | null }) => t.approvedAt ?? t.completedAt;

/** `reviewableSince` için sorgu koşulu. */
export const reviewableIn = (range: { gte?: Date; lt?: Date }) => ({ OR: [{ approvedAt: null, completedAt: range }, { approvedAt: range }] });

/** Bu süreden uzun bekleyen değerlendirme "geciken" sayılır. */
export const REVIEW_LATE_HOURS = 48;
/** Aynı görev için hatırlatma en erken bu kadar dakika sonra yeniden gönderilir. */
export const REMIND_COOLDOWN_MINUTES = 60;

export function pct(part: number, total: number): number {
  return total ? Math.round((part / total) * 100) : 0;
}

export function average(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}
