/** POS-10a: kalıcı kuyrukta bekleyen kalemin rozeti (simge + metin; yalnız renge dayanmaz). */
import ScheduleSendOutlinedIcon from '@mui/icons-material/ScheduleSendOutlined';
import { Box } from '@mui/material';

import { useDs } from '../../design/ds';

export function QueuedBadge() {
  const ds = useDs();
  return (
    <Box
      component="span"
      title="Bağlantı gelince gönderilecek"
      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, ml: 0.75, px: 0.6, py: '1px', borderRadius: '6px', bgcolor: ds.warnSoft, color: ds.warn, fontSize: 12, fontWeight: 700, verticalAlign: 'middle', lineHeight: 1.4 }}
    >
      <ScheduleSendOutlinedIcon sx={{ fontSize: 14 }} aria-hidden />
      Kuyrukta
    </Box>
  );
}
