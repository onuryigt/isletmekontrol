import type { ViewLine } from './ticketModel';

export type TicketGrouping = 'list' | 'time' | 'category';
type Row = { line: ViewLine; heading?: string };

/** Gruplama sadece görünümü etkiler. Aynı dakikadaki kalemlerin fiş sırası korunur. */
export function ticketRows(lines: ViewLine[], mode: TicketGrouping, zone: string | undefined, unknown: string, locale: string, localCategory?: (id: string) => string | undefined): Row[] {
  if (mode === 'list') return lines.map(line => ({ line }));
  let formatTime: ((ms: number) => string) | undefined;
  if (mode === 'time' && zone) {
    try {
      const date = new Intl.DateTimeFormat(locale, { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric' });
      const time = new Intl.DateTimeFormat(locale, { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      formatTime = ms => date.format(ms) + ' · ' + time.format(ms);
    } catch { /* Geçersiz şube saat diliminde cihaz saatiyle tahmin yapma. */ }
  }
  const groups = new Map<string | number | null, ViewLine[]>();
  for (const line of lines) {
    const stamp = line.orderedAt ?? line.createdAt;
    const minute = formatTime && stamp ? Math.floor(Date.parse(stamp) / 60000) : NaN;
    // Sunucudaki tarihsel kategoriyi bugünün menüsüyle değiştirme.
    const category = mode === 'category' && line.localAdd && line.menuItemId
      ? line.categoryName ?? localCategory?.(line.menuItemId) : line.categoryName;
    const key = mode === 'category' ? category?.trim() || null : Number.isFinite(minute) ? minute : null;
    const group = groups.get(key);
    if (group) group.push(line);
    else groups.set(key, [line]);
  }
  const keys = [...groups.keys()];
  if (mode === 'time') keys.sort((a, b) => Number(a ?? Infinity) - Number(b ?? Infinity));
  return keys.flatMap(key => {
    const title = typeof key === 'number' ? formatTime?.(key * 60000) : key;
    return groups.get(key)!.map((line, i) => ({ line, heading: i === 0 ? title ?? unknown : undefined }));
  });
}
