/**
 * Üst çubuktaki asistan düğmesi: AI modülü açık ve kişide AI_USE varsa
 * görünür. Asistan sağdan açılan çekmecede gelir; geniş ekranda yana
 * sabitlenirse sayfalar arasında açık kalır ve içerik yanında daralır.
 */
import AssistantIcon from '@mui/icons-material/ChatBubbleOutline';
import CloseIcon from '@mui/icons-material/Close';
import { Badge, Box, Drawer, IconButton, Tooltip, useMediaQuery } from '@mui/material';
import { lazy, type PointerEvent, Suspense, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { AI_PATH, useAiUnread } from '../../lib/ai';
import { can } from '../../lib/permissions';
import { useAccess } from '../../lib/session';
import { Loading } from '../common';
import { PageBoundary } from '../PageBoundary';
import { clampDock, DOCK_MIN, dockKey, dockMax, useAssistantDock, useDockSpace } from './assistantDock';
import { t } from '../../i18n';

/** Asistan açılınca iner: panel sayfaları onu beklemez. */
const AssistantPanel = lazy(() => import('./AssistantPanel').then((m) => ({ default: m.AssistantPanel })));

/** Yana sabitlemeye yer olan en dar ekran; daha darında sayfa ve üst çubuk sıkışır. */
const WIDE = '(min-width: 1440px)';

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
  const wide = useMediaQuery(WIDE, { noSsr: true });
  const { pref, change } = useAssistantDock();
  // Asistanın kendi sayfasında ikinci bir asistan açılmaz.
  const canDock = wide && location.pathname !== AI_PATH;
  const docked = allowed && canDock && pref.pinned && pref.open;
  const [drag, setDrag] = useState<number | null>(null);
  const width = drag ?? clampDock(pref.width);
  useDockSpace(docked ? width : null);
  // Kaynak, kurulum ve bildirim bağlantıları hedef sayfayı çekmecenin altında bırakmasın.
  useEffect(() => setOpen(false), [location.key, account]);
  if (!allowed) return null;
  const show = () => {
    setStart(unread ? 'unread' : last.account === account ? last.id : null);
    if (canDock && pref.pinned) change({ open: true });
    else setOpen(true);
  };
  const close = () => {
    setOpen(false);
    if (docked) change({ open: false });
  };
  const pin = () => {
    // Açık sohbet yeni yerinde sürer.
    setStart(last.account === account ? last.id : null);
    setOpen(docked);
    change(docked ? { pinned: false, open: false } : { pinned: true, open: true });
  };
  const at = (e: PointerEvent) => clampDock(document.documentElement.dir === 'rtl' ? e.clientX : window.innerWidth - e.clientX);
  // Asistanın dosyası inene kadar ya da inmezse pencere yine kapanabilsin: telefonda ekranın tamamını kaplar.
  const closeRow = (
    <IconButton sx={{ alignSelf: 'flex-end', width: 44, height: 44 }} aria-label={t('Asistanı kapat')} onClick={close}><CloseIcon /></IconButton>
  );
  const panel = (
    <Box sx={{
      p: { xs: 1.5, sm: 2 },
      pt: 'max(12px, env(safe-area-inset-top))',
      pb: 'max(12px, env(safe-area-inset-bottom))',
      flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column',
    }}>
      <PageBoundary auto={false} head={closeRow}>
      <Suspense fallback={<>{closeRow}<Loading /></>}>
        <AssistantPanel onClose={close} compact start={start} onConversation={(id) => setLast({ account, id })} pin={canDock ? { on: docked, toggle: pin } : undefined} />
      </Suspense>
      </PageBoundary>
    </Box>
  );
  return (
    <>
      <Tooltip title={t('Asistan')}>
        <IconButton aria-label={unread ? t('Asistanı aç, {n} okunmamış yanıt', { n: unread }) : t('Asistanı aç')} aria-haspopup="dialog" aria-expanded={open || docked} onClick={show}>
          <Badge variant="dot" color="success" invisible={!unread}><AssistantIcon /></Badge>
        </IconButton>
      </Tooltip>
      {docked ? (
        <Drawer variant="persistent" anchor="right" open
          slotProps={{ paper: { component: 'aside', 'aria-label': t('Asistan'), sx: { width, height: '100dvh', overflow: 'visible', '@media print': { display: 'none' } } } as object }}>
          <Box role="separator" aria-orientation="vertical" aria-label={t('Asistan genişliği')} aria-valuemin={DOCK_MIN} aria-valuemax={dockMax()} aria-valuenow={width} tabIndex={0}
            onKeyDown={(e) => {
              const next = dockKey(e.key, width);
              if (next === null) return;
              e.preventDefault();
              change({ width: next });
            }}
            onDoubleClick={() => change({ width: DOCK_MIN })}
            onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); setDrag(width); }}
            onPointerMove={(e) => drag !== null && setDrag(at(e))}
            onPointerUp={(e) => { if (drag !== null) { change({ width: at(e) }); setDrag(null); } }}
            onPointerCancel={() => setDrag(null)}
            sx={{ position: 'absolute', insetBlock: 0, left: -4, width: 8, cursor: 'col-resize', touchAction: 'none', zIndex: 1, '&:hover, &:focus-visible': { bgcolor: 'action.selected' } }} />
          {panel}
        </Drawer>
      ) : (
        <Drawer anchor="right" open={open} onClose={() => setOpen(false)}
          slotProps={{ paper: { role: 'dialog', 'aria-label': t('Asistan'), sx: { width: { xs: '100%', sm: 480 }, height: '100dvh', maxHeight: '100%' } } }}>
          {open && panel}
        </Drawer>
      )}
    </>
  );
}
