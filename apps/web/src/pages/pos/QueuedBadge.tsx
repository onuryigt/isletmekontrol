/** POS-10a: kalıcı kuyrukta bekleyen kalem; durum yazıyla söylenir. */
import { Box } from '@mui/material';

import { useDs } from '../../design/ds';

export function QueuedBadge() {
  const ds = useDs();
  return <Box component="span" title="Bağlantı gelince gönderilecek" sx={{ display: 'block', fontSize: 15, fontWeight: 600, color: ds.ink }}>Kuyrukta</Box>;
}
