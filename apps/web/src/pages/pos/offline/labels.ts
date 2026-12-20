/**
 * POS-10a: ekranda adisyon numarası: "#12" ya da çevrimdışı geçici "Ç-2". Yerel merkezde
 * başka cihazdan aktarılmış, masasız geçici adisyon cihaz adıyla: "Kasa 2 · Ç-2".
 */
export function ticketLabel(t: { number: number; tempNumber?: number; localOnly?: true; tableId?: string | null; terminalName?: string | null } | null | undefined): string {
  if (!t) return '';
  if (t.number) return `#${t.number}`;
  const temp = t.tempNumber ? `Ç-${t.tempNumber}` : 'yeni';
  return t.localOnly && !t.tableId && t.terminalName ? `${t.terminalName} · ${temp}` : temp;
}
