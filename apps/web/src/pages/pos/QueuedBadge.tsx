/** POS-10a: kalıcı kuyrukta bekleyen kalem; durum yazıyla söylenir. */
import { Box } from '@mui/material';

import { useDs } from '../../design/ds';
import { useLanguage } from './terminalLanguage';

export function QueuedBadge() {
  const ds = useDs();
  const { t: tr } = useLanguage();
  return <Box component="span" title={tr('Bağlantı gelince gönderilecek', 'It is sent when the connection is back')} sx={{ display: 'block', fontSize: 15, fontWeight: 600, color: ds.ink }}>{tr('Kuyrukta', 'Queued')}</Box>;
}
