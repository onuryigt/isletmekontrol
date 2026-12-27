// Sadece görüntüde ayıkla. Sunucunun yanıtı gelmeden kuyruk ve fiş kayıtlarını silme.
type Applied = { appliedOps?: string[] };

export function unapplied<T extends { opId: string }>(ticket: Applied | null, entries: T[]): T[] {
  if (!entries.length || !Array.isArray(ticket?.appliedOps) || !ticket.appliedOps.length) return entries;
  const applied = new Set(ticket.appliedOps.map(id => id.toLowerCase()));
  return entries.filter(entry => !applied.has(entry.opId.toLowerCase()));
}
