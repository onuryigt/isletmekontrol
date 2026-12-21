/**
 * Üst çubuktaki asistan düğmesi: AI modülü açık ve kişide AI_USE varsa
 * görünür, sağdan açılan çekmecede asistanı gösterir.
 */
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { Box, Drawer, IconButton, Tooltip } from '@mui/material';
import { useState } from 'react';

import { can } from '../../lib/permissions';
import { useAccess } from '../../lib/session';
import { AssistantPanel } from './AssistantPanel';
import { t } from '../../i18n';

export function AssistantButton() {
  const { data: access } = useAccess();
  const [open, setOpen] = useState(false);
  if (!can(access, 'AI_USE')) return null;
  return (
    <>
      <Tooltip title={t('Asistan')}>
        <IconButton aria-label={t('Asistanı aç')} onClick={() => setOpen(true)}>
          <AutoAwesomeIcon />
        </IconButton>
      </Tooltip>
      <Drawer anchor="right" open={open} onClose={() => setOpen(false)} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 440 } } } }}>
        <Box sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column' }} role="dialog" aria-label={t('Asistan')}>
          {open && <AssistantPanel onClose={() => setOpen(false)} compact />}
        </Box>
      </Drawer>
    </>
  );
}
