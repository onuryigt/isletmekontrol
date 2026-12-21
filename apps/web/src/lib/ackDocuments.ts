/** Belge ve sözleşme onayı (45. aşama): ekranların ortak yardımcıları. */
import type { AckAudience, AckDocumentStatus, AckPersonState } from '../api/types';
import type { Status } from '../components/ui';
import { currentLocale, t, tx } from '../i18n';

export const ACK_PANEL_PATH = '/panel/belge-onaylari';
export const ACK_STAFF_PATH = '/m/belgelerim';

/** Kişinin belgedeki durumu: yazı ve rozet biçimi. */
export const ACK_STATE: Record<AckPersonState, { label: string; status: Status }> = {
  CONFIRMED: { label: tx('Onayladı'), status: 'ahead' },
  PENDING: { label: tx('Bekliyor'), status: 'ontrack' },
  OVERDUE: { label: tx('Süresi geçti'), status: 'critical' },
  REJECTED: { label: tx('İtiraz etti'), status: 'behind' },
  INFO: { label: tx('Onay istenmiyor'), status: 'info' },
};

/** Personelin kendi listesinde durum yazısı (kendisine hitap eder). */
export const MY_ACK_STATE: Record<AckPersonState, string> = {
  CONFIRMED: tx('Onayladınız'),
  PENDING: tx('Onayınız bekleniyor'),
  OVERDUE: tx('Süresi geçti'),
  REJECTED: tx('İtiraz ettiniz'),
  INFO: tx('Bilgilendirme'),
};

export const ACK_DOC_STATUS: Record<AckDocumentStatus, { label: string; status: Status }> = {
  DRAFT: { label: tx('Taslak'), status: 'ontrack' },
  PUBLISHED: { label: tx('Yayında'), status: 'ahead' },
  ARCHIVED: { label: tx('Arşivde'), status: 'locked' },
};

export const emptyAudience = (): AckAudience => ({ all: false, businessIds: [], branchIds: [], roleIds: [], membershipIds: [] });

export const audienceIsEmpty = (a: AckAudience) => !a.all && a.businessIds.length + a.branchIds.length + a.roleIds.length + a.membershipIds.length === 0;

export type BodyBlock = { kind: 'heading'; text: string } | { kind: 'list'; items: string[] } | { kind: 'paragraph'; text: string };

/**
 * Belge metnini bloklara ayırır. Metin düz yazıdır; yalnızca üç basit
 * kural vardır: "# " ile başlayan satır başlık, "- " ile başlayan satırlar
 * madde, boş satır paragraf ayırır. HTML hiçbir zaman yorumlanmaz: bloklar
 * ekrana düz metin olarak basılır.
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
  return `${(n / 1024 / 1024).toLocaleString(currentLocale(), { maximumFractionDigits: 1 })} MB`;
}

/** İçerik özetinin kısa gösterimi (tamamı kayıt dökümünde yer alır). */
export const shortHash = (hash: string | null | undefined) => (hash ? `${hash.slice(0, 12)}…` : '');

/** Hatırlatma için kalan bekleme süresi: "5 saat 20 dakika". */
export function fmtWait(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return t('{h} saat {m} dakika', { h, m });
  return h ? t('{n} saat', { n: h }) : t('{n} dakika', { n: m });
}
