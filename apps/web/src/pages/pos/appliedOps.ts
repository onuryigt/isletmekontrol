// Sadece görüntüde ayıkla. Sunucunun yanıtı gelmeden kuyruk ve fiş kayıtlarını silme.
type Applied = { appliedOps?: string[] };

export function unapplied<T extends { opId: string }>(ticket: Applied | null, entries: T[]): T[] {
  if (!entries.length || !Array.isArray(ticket?.appliedOps) || !ticket.appliedOps.length) return entries;
  const applied = new Set(ticket.appliedOps.map(id => id.toLowerCase()));
  return entries.filter(entry => !applied.has(entry.opId.toLowerCase()));
}

/** İşlem listesi olmayan bir sunucu sürümü gönderilmiş eklemeyi zaten içerebilir.
 * null: eski kuyrukta sürüm yok. undefined: bu hesap için gönderim yok. */
export function uncertainAdd(ticket: Applied & { version: number; status: string; localOnly?: boolean }, sentFrom: number | null | undefined) {
  return sentFrom !== undefined && !ticket.localOnly && ticket.status === 'OPEN' &&
    !Array.isArray(ticket.appliedOps) && (sentFrom === null || sentFrom < ticket.version);
}
