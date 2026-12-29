import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import type { Item, Order } from './useKitchen';

type Card = { o: Order; s?: { name: string } };
type Batch = {
  key: string; item: Item; order: Order; station?: string;
  queued: number; preparing: number; sources: Map<string, { order: Order; quantity: number }>;
};

export function preparationRows(cards: Card[]) {
  const groups = new Map<string, Batch>();
  for (const { o, s } of cards) {
    if (o.remoteCancelled) continue;
    for (const item of o.items) {
      if (item.status !== 'SENT' && item.status !== 'PREPARING') continue;
      // Menü dışı kalemler aynı adla farklı ürünleri anlatabilir.
      const key = JSON.stringify([o.stationId, o.course, o.courseName, o.channel, o.ticketNote,
        item.menuItemId, !item.menuItemId ? item.id : null, item.name, item.note, item.changeNote,
        item.detail.map(d => [d.kind, d.group, d.name, d.quantity])]);
      let row = groups.get(key);
      if (!row) {
        row = { key, item, order: o, station: s?.name, queued: 0, preparing: 0, sources: new Map() };
        groups.set(key, row);
      }
      if (item.status === 'SENT') row.queued += item.quantity;
      else row.preparing += item.quantity;
      row.sources.set(o.id, { order: o, quantity: (row.sources.get(o.id)?.quantity ?? 0) + item.quantity });
    }
  }
  return [...groups.values()];
}

const qty = (n: number) => n.toLocaleString('tr-TR');

export function PreparationList({ cards, channels, jump }: {
  cards: Card[]; channels: Record<string, string>; jump(id: string): void;
}) {
  return <Paper component="section" id="kds-preparation" aria-label="Hazırlık listesi" variant="outlined"
    sx={{ mb: 2, maxHeight: '48dvh', overflow: 'auto', overflowWrap: 'anywhere' }}>
    <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
      {preparationRows(cards).map(({ key, item, order, station, queued, preparing, sources }) =>
        <Box component="li" key={key} sx={{ display: 'grid', p: 1.5, gap: 1, alignItems: 'center',
          gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0, 3fr) 2fr minmax(0,3fr)' },
          '& + li': { borderTop: 1, borderColor: 'divider' } }}>
          <Box>
            <Typography variant="body2">{[station, order.courseName, order.channel && channels[order.channel]].filter(Boolean).join(' · ')}</Typography>
            <Typography variant="h6" fontWeight={700}>{qty(queued + preparing)} × {item.name}</Typography>
            {item.detail.map((d, i) => <Typography key={i}>{d.group && d.group + ' · '}{d.quantity != null && d.quantity !== 1 && qty(d.quantity) + ' × '}{d.name}</Typography>)}
            {item.changeNote && <Typography fontWeight={800}>Değişti · {item.changeNote}</Typography>}
            {order.ticketNote && <Typography fontWeight={700}>Sipariş notu · {order.ticketNote}</Typography>}
            {item.note && <Typography fontWeight={700}>Kalem notu · {item.note}</Typography>}
          </Box>
          <Stack direction={{ xs: 'row', md: 'column' }} flexWrap="wrap" useFlexGap spacing={1}>
            <Typography>Sırada {qty(queued)}</Typography>
            <Typography>Hazırlanıyor {qty(preparing)}</Typography>
          </Stack>
          <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
            {[...sources.values()].map(({ order: source, quantity }) =>
              <Button key={source.id} sx={{ maxWidth: '100%', textTransform: 'none' }}
                onClick={() => jump(source.id)}>#{source.number} {source.tableName} · × {qty(quantity)}</Button>)}
          </Stack>
        </Box>)}
    </Box>
  </Paper>;
}
