/** POS-10a: ekranda adisyon numarası: "#12" ya da çevrimdışı geçici "Ç-2". */
export function ticketLabel(t: { number: number; tempNumber?: number } | null | undefined): string {
  if (!t) return '';
  if (t.number) return `#${t.number}`;
  return t.tempNumber ? `Ç-${t.tempNumber}` : 'yeni';
}
