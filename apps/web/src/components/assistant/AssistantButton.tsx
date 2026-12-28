/**
 * Üst çubuktaki asistan düğmesi: AI modülü açık ve kişide AI_USE varsa
 * görünür, sağdan açılan çekmecede asistanı gösterir.
 */
import AssistantIcon from '@mui/icons-material/ChatBubbleOutline';
import { Badge, Box, Drawer, IconButton, Tooltip } from '@mui/material';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { useAiUnread } from '../../lib/ai';
import { can } from '../../lib/permissions';
import { useAccess } from '../../lib/session';
import { AssistantPanel } from './AssistantPanel';
import { t } from '../../i18n';

export function AssistantButton() {
  const { data: access } = useAccess();
  const [open, setOpen] = useState(false);
  const allowed = can(access, 'AI_USE');
  const unread = useAiUnread(allowed);
  const account = access?.account.id;
  // Çekmece kapanınca açık sohbet unutulmaz; başka hesaba taşınmaz.
  const [last, setLast] = useState<{ account?: string; id: string | null }>({ id: null });
  const [start, setStart] = useState<string | null>(null);
  const location = useLocation();
  // Kaynak, kurulum ve bildirim bağlantıları hedef sayfayı çekmecenin altında bırakmasın.
  useEffect(() => setOpen(false), [location.key, account]);
  if (!allowed) return null;
  const show = () => {
    setStart(unread ? 'unread' : last.account === account ? last.id : null);
    setOpen(true);
  };
  return (
    <>
      <Tooltip title={t('Asistan')}>
        <IconButton aria-label={unread ? t('Asistanı aç, {n} okunmamış yanıt', { n: unread }) : t('Asistanı aç')} aria-haspopup="dialog" aria-expanded={open} onClick={show}>
          <Badge variant="dot" color="success" invisible={!unread}><AssistantIcon /></Badge>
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
          {open && <AssistantPanel onClose={() => setOpen(false)} compact start={start} onConversation={(id) => setLast({ account, id })} />}
        </Box>
      </Drawer>
    </>
  );
}
