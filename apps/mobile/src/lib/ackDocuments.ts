/** Belge ve sözleşme onayı (45. aşama): telefon ekranlarının ortak yardımcıları. */
import type { AckPersonState, MyAckDocument } from '../api/types';
import { fmtDate, fmtDateTime } from './format';

/** Personelin kendi listesinde durum yazısı (kendisine hitap eder). */
export const MY_ACK_STATE: Record<AckPersonState, string> = {
  CONFIRMED: 'Onayladınız',
  PENDING: 'Onayınız bekleniyor',
  OVERDUE: 'Süresi geçti',
  REJECTED: 'İtiraz ettiniz',
  INFO: 'Bilgilendirme',
};

export type AckTone = 'success' | 'warning' | 'danger' | 'info';

export const ACK_TONE: Record<AckPersonState, AckTone> = {
  CONFIRMED: 'success',
  PENDING: 'warning',
  OVERDUE: 'danger',
  REJECTED: 'danger',
  INFO: 'info',
};

/** Liste satırının altındaki açıklama. */
export function docNote(d: MyAckDocument): string {
  if (d.state === 'CONFIRMED' && d.confirmation) return `${fmtDateTime(d.confirmation.confirmedAt)} tarihinde onayladınız (sürüm ${d.confirmation.versionNumber}).`;
  if (d.archived) return 'Belge arşivlendi.';
  if (d.updatedSinceConfirm) return 'Belge güncellendi; yeni sürümü yeniden onaylamanız bekleniyor.';
  if (d.dueDate) return `Son onay günü: ${fmtDate(d.dueDate)}`;
  if (d.state === 'INFO') return 'Okumanız yeterli; onay istenmiyor.';
  return `Yayın: ${fmtDateTime(d.publishedAt)}`;
}

export type BodyBlock = { kind: 'heading'; text: string } | { kind: 'list'; items: string[] } | { kind: 'paragraph'; text: string };

/**
 * Belge metnini bloklara ayırır (web'deki apps/web/src/lib/ackDocuments.ts ile
 * aynı kurallar): "# " ile başlayan satır başlık, "- " ile başlayan satırlar
 * madde, boş satır paragraf ayırır. Bloklar ekrana düz metin olarak basılır.
 */
export function parseBody(text: string): BodyBlock[] {
  const blocks: BodyBlock[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', text: paragraph.join('\n') });
    if (list.length) blocks.push({ kind: 'list', items: list });
    paragraph = [];
    list = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flush();
    } else if (/^#{1,3} \S/.test(line)) {
      flush();
      blocks.push({ kind: 'heading', text: line.replace(/^#{1,3} /, '') });
    } else if (/^[-*•] \S/.test(line)) {
      if (paragraph.length) flush();
      list.push(line.slice(2));
    } else {
      if (list.length) flush();
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`;
}

export const ACK_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Kaydırma konumuna göre metnin sonu göründü mü? `bodyEnd` metnin, kaydırılan
 * içerikteki bitiş noktasıdır; ölçüler gelmeden "görüldü" sayılmaz.
 */
export function reachedEnd(offsetY: number, viewportHeight: number, bodyEnd: number | null, tolerance = 24): boolean {
  if (bodyEnd === null || viewportHeight <= 0) return false;
  return offsetY + viewportHeight >= bodyEnd - tolerance;
}
