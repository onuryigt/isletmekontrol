/**
 * Üst çubuktaki asistan düğmesi: AI modülü açık ve kişide AI_USE varsa
 * görünür, sağdan açılan çekmecede asistanı gösterir.
 */
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { Box, Drawer, IconButton, Tooltip } from '@mui/material';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { can } from '../../lib/permissions';
import { useAccess } from '../../lib/session';
import { AssistantPanel } from './AssistantPanel';
import { t } from '../../i18n';

export function AssistantButton() {
  const { data: access } = useAccess();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  // Kaynak, kurulum ve bildirim bağlantıları hedef sayfayı çekmecenin altında bırakmasın.
  useEffect(() => setOpen(false), [location.key, access?.account.id]);
  if (!can(access, 'AI_USE')) return null;
  return (
    <>
      <Tooltip title={t('Asistan')}>
        <IconButton aria-label={t('Asistanı aç')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          <AutoAwesomeIcon />
        </IconButton>
      </Tooltip>
      <Drawer anchor="right" open={open} onClose={() => setOpen(false)}
        slotProps={{ paper: { role: 'dialog', 'aria-label': t('Asistan'), sx: { width: { xs: '100%', sm: 480 }, height: '100dvh', maxHeight: '100%' } } }}>
        <Box sx={{
          p: { xs: 1.5, sm: 2 },
          pt: 'max(12px, env(safe-area-inset-top))',
          pb: 'max(12px, env(safe-area-inset-bottom))',
          flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column',
        }}>
          {open && <AssistantPanel onClose={() => setOpen(false)} compact />}
        </Box>
      </Drawer>
    </>
  );
}
