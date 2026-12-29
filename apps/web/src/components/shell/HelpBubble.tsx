/**
 * Sağ alttaki yardım balonu (kabuk): bulunulan sayfaya göre yardım. Açılınca
 * sayfanın adı ve tek satırlık açıklaması, sayfanın turu (süresi ve durumu),
 * panel turu, rehberler, yardım merkezi, bu sayfa hakkında destek talebi ve
 * her yerde arama. Kişi balonu gizleyebilir; seçim hesap üyeliğine göre
 * tarayıcıda hatırlanır ve üst çubuktaki yardım menüsünden geri açılır.
 *
 * Telefonda balon küçük bir simgeye iner (sayfa düğmelerini örtmesin diye
 * sayfanın altından biraz yukarıda durur) ve açılınca alttan kısaltılmış
 * bir sayfa açılır: bu sayfanın turu, destek talebi, öneri gönder, arama ve
 * gizle.
 *
 * İlk girişte "bu sayfayı göstereyim mi?" önerisi `TourHost`taki öneri
 * kartıdır (erteleme ve "bir daha gösterme" sunucuda saklanır); balon o
 * kartın altında durur, ikisi çakışmaz.
 */
import CloseIcon from '@mui/icons-material/Close';
import HelpIcon from '@mui/icons-material/HelpOutline';
import LockIcon from '@mui/icons-material/LockOutlined';
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrowRounded';
import SearchIcon from '@mui/icons-material/Search';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import TourIcon from '@mui/icons-material/TourOutlined';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOffOutlined';
import LightbulbIcon from '@mui/icons-material/LightbulbOutlined';
import { Box, Divider, Drawer, Fab, IconButton, List, ListItemButton, ListItemIcon, ListItemText, Popover, Tooltip, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { SUPPORT_PHONE, SUPPORT_WHATSAPP } from '../../config';
import { canSeeTour, lockOf, TOURS, toursForPath, useGuideProgress } from '../../lib/guides';
import { can } from '../../lib/permissions';
import { supportLink } from '../../lib/phase54';
import { modKey, openPalette, startTour } from './events';
import { tourMinutes } from './PageGuideChip';
import { t as translate, tx } from '../../i18n';
import { tourTitle } from './tourText';

const hiddenKey = (scope: string) => `panel.yardim-balonu.gizli.${scope}`;

export function readBubbleHidden(scope: string): boolean {
  try {
    return localStorage.getItem(hiddenKey(scope)) === '1';
  } catch {
    return false;
  }
}

export function writeBubbleHidden(scope: string, hidden: boolean): void {
  try {
    if (hidden) localStorage.setItem(hiddenKey(scope), '1');
    else localStorage.removeItem(hiddenKey(scope));
  } catch {
    /* Depolama kapalı: bu sekmede geçerli. */
  }
  window.dispatchEvent(new CustomEvent(BUBBLE_EVENT));
}

/** Balon gizlenince/geri açılınca üst çubuktaki menü de güncellenir. */
export const BUBBLE_EVENT = 'ik:yardim-balonu';

const STATUS_TEXT: Record<string, string> = { DONE: tx('tamamlandı'), SKIPPED: tx('atlandı'), STARTED: tx('yarıda kaldı'), SNOOZED: tx('ertelendi'), DISMISSED: tx('önerilmiyor') };

export interface HelpBubbleProps {
  access: MyAccess | undefined;
  /** Saklama anahtarı (hesap üyeliği). */
  scope: string;
  /** Bulunulan sayfanın menüdeki adı ve açıklaması. */
  page?: { label: string; group?: string; desc?: string };
  hidden: boolean;
  onHide(): void;
}

export function HelpBubble({ access, scope, page: source, hidden, onHide }: HelpBubbleProps) {
  // Menü adı, grubu ve açıklaması Türkçe kaynak metindir; burada etkin dile çevrilir.
  const page = source && {
    label: translate(source.label),
    group: source.group?.split(' › ').map((g) => translate(g)).join(' › '),
    desc: source.desc && translate(source.desc),
  };
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [tour, ...others] = toursForPath(access, pathname + search);
  const shellTour = TOURS.find((t) => t.key === 'kabuk' && canSeeTour(access, t));
  const progress = useGuideProgress(!!access && !!anchor);
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  if (hidden) return null;

  const row = tour && progress.data?.items.find((i) => i.guideKey === tour.key);
  const lock = tour && lockOf(tour, progress.data);
  const close = () => setAnchor(null);
  const go = (to: string) => {
    close();
    navigate(to);
  };
  const run = (key: string) => {
    close();
    startTour(key);
  };
  const titleId = `yardim-balonu-${scope.replace(/[^a-zA-Z0-9]/g, '')}`;
  const feedbackLink = `/panel/oneriler?yeni=1&sayfa=${encodeURIComponent(pathname)}`;

  /** Sayfanın turu ve aynı sayfanın öbür rehberleri; ön koşulu eksikse gereken sayfaya götürür. */
  const guideRows = tour && (
    <>
      <ListItemButton onClick={() => (lock ? go(lock.to) : run(tour.key))}>
        <ListItemIcon>{lock ? <LockIcon /> : <PlayArrowIcon color="info" />}</ListItemIcon>
        <ListItemText
          primary={lock ? translate(lock.text) : translate('Bu sayfayı göster')}
          secondary={`${tourTitle(tour)} · ${translate('~{n} dk', { n: tourMinutes(tour) })}${row?.status && STATUS_TEXT[row.status] ? ` · ${translate(STATUS_TEXT[row.status])}` : ''}`}
        />
      </ListItemButton>
      {others.map((t) => (
        <ListItemButton key={t.key} onClick={() => run(t.key)}>
          <ListItemIcon>
            <PlayArrowIcon />
          </ListItemIcon>
          <ListItemText primary={tourTitle(t)} secondary={translate('~{n} dk', { n: tourMinutes(t) })} />
        </ListItemButton>
      ))}
    </>
  );
  /** Doğrudan destek yolları: numara tanımlıysa görünür. */
  const contactRows = (
    <>
      {SUPPORT_WHATSAPP && (
        <ListItemButton component="a" href={`https://wa.me/${SUPPORT_WHATSAPP}`} target="_blank" rel="noopener noreferrer">
          <ListItemIcon>
            <WhatsAppIcon />
          </ListItemIcon>
          <ListItemText primary={translate("WhatsApp'tan yazın")} />
        </ListItemButton>
      )}
      {SUPPORT_PHONE && (
        <ListItemButton component="a" href={`tel:${SUPPORT_PHONE.replace(/\s+/g, '')}`}>
          <ListItemIcon>
            <PhoneIcon />
          </ListItemIcon>
          <ListItemText primary={translate('Destek hattı')} secondary={SUPPORT_PHONE} />
        </ListItemButton>
      )}
    </>
  );

  if (phone) {
    return (
      <>
        <Fab
          size="small"
          color="default"
          aria-label={translate('Bu sayfada yardım')}
          aria-haspopup="dialog"
          aria-expanded={!!anchor}
          onClick={(e) => setAnchor(e.currentTarget)}
          data-testid="help-bubble-phone"
          sx={{ position: 'fixed', right: 12, bottom: 72, zIndex: 1100, bgcolor: 'background.paper', color: 'info.main', border: '1px solid', borderColor: 'divider', boxShadow: 2, opacity: 0.92 }}
        >
          <HelpIcon fontSize="small" />
        </Fab>
        <Drawer anchor="bottom" open={!!anchor} onClose={close} slotProps={{ paper: { role: 'dialog', 'aria-labelledby': titleId, sx: { borderTopLeftRadius: 12, borderTopRightRadius: 12 } } as object }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, pt: 1.5, pb: 0.5 }}>
            <Typography id={titleId} fontWeight={700} sx={{ flex: 1, minWidth: 0 }} noWrap>
              {page?.label ?? translate('Yardım')}
            </Typography>
            <IconButton size="small" onClick={close} aria-label={translate('Yardımı kapat')}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Box>
          <List dense disablePadding sx={{ pb: 1 }}>
            {guideRows}
            {can(access, 'SUPPORT_CREATE') && (
              <ListItemButton onClick={() => go(supportLink(pathname))}>
                <ListItemIcon>
                  <SupportAgentIcon />
                </ListItemIcon>
                <ListItemText primary={translate('Destek talebi')} />
              </ListItemButton>
            )}
            {contactRows}
            <ListItemButton onClick={() => go(feedbackLink)}>
              <ListItemIcon>
                <LightbulbIcon />
              </ListItemIcon>
              <ListItemText primary={translate('Öneri gönder')} />
            </ListItemButton>
            <ListItemButton
              onClick={() => {
                close();
                openPalette();
              }}
            >
              <ListItemIcon>
                <SearchIcon />
              </ListItemIcon>
              <ListItemText primary={translate('Her yerde ara')} />
            </ListItemButton>
            <ListItemButton
              onClick={() => {
                close();
                onHide();
              }}
            >
              <ListItemIcon>
                <VisibilityOffIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText primary={translate('Balonu gizle')} />
            </ListItemButton>
          </List>
        </Drawer>
      </>
    );
  }

  return (
    <>
      <Tooltip title={translate('Yardım')} placement="left">
        <Fab
          size="medium"
          color="default"
          aria-label={translate('Bu sayfada yardım')}
          aria-haspopup="dialog"
          aria-expanded={!!anchor}
          onClick={(e) => setAnchor(e.currentTarget)}
          data-testid="help-bubble"
          sx={{
            position: 'fixed',
            right: 'calc(24px + var(--assistant-dock, 0px))',
            bottom: 24,
            zIndex: 1100,
            bgcolor: 'background.paper',
            color: 'info.main',
            border: '1px solid',
            borderColor: 'divider',
            boxShadow: 3,
          }}
        >
          <HelpIcon />
        </Fab>
      </Tooltip>
      <Popover
        open={!!anchor}
        anchorEl={anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        slotProps={{ paper: { role: 'dialog', 'aria-labelledby': titleId, sx: { mb: 1, width: 340, maxWidth: 'calc(100vw - 24px)' } } as object }}
      >
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, px: 2, pt: 1.5, pb: 1 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography id={titleId} fontWeight={700}>
              {page?.label ?? translate('Yardım')}
            </Typography>
            {page?.group && (
              <Typography variant="caption" color="text.secondary" component="p">
                {page.group}
              </Typography>
            )}
            {page?.desc && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {page.desc}
              </Typography>
            )}
          </Box>
          <IconButton size="small" onClick={close} aria-label={translate('Yardımı kapat')}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Box>
        <Divider />
        <List dense disablePadding sx={{ py: 0.5 }}>
          {guideRows ?? (
            <ListItemButton disabled>
              <ListItemIcon>
                <PlayArrowIcon />
              </ListItemIcon>
              <ListItemText primary={translate('Bu sayfanın turu henüz yok')} secondary={translate('Rehberlerde diğer turları bulabilirsiniz')} />
            </ListItemButton>
          )}
          {shellTour && shellTour.key !== tour?.key && (
            <ListItemButton onClick={() => run(shellTour.key)}>
              <ListItemIcon>
                <TourIcon />
              </ListItemIcon>
              <ListItemText primary={translate('Panel turu')} secondary={translate('Menü, arama, bildirimler ve yardım')} />
            </ListItemButton>
          )}
          <ListItemButton onClick={() => go('/panel/rehberler')}>
            <ListItemIcon>
              <MenuBookIcon />
            </ListItemIcon>
            <ListItemText primary={translate('Rehberler')} secondary={translate('Bütün turlar ve kurulum adımları')} />
          </ListItemButton>
          <ListItemButton onClick={() => go('/panel/yardim')}>
            <ListItemIcon>
              <HelpIcon />
            </ListItemIcon>
            <ListItemText primary={translate('Yardım merkezi')} secondary={translate('Sık sorulan sorular')} />
          </ListItemButton>
          {can(access, 'SUPPORT_CREATE') && (
            <ListItemButton onClick={() => go(supportLink(pathname))}>
              <ListItemIcon>
                <SupportAgentIcon />
              </ListItemIcon>
              <ListItemText primary={translate('Bu sayfa için destek talebi')} secondary={translate('Açık olan sayfa talebe eklenir')} />
            </ListItemButton>
          )}
          {contactRows}
          <ListItemButton onClick={() => go(feedbackLink)}>
            <ListItemIcon>
              <LightbulbIcon />
            </ListItemIcon>
            <ListItemText primary={translate('Öneri ya da geri bildirim')} secondary={translate('Ürün ekibine yazın; yanıtı burada izlersiniz')} />
          </ListItemButton>
          <ListItemButton
            onClick={() => {
              close();
              openPalette();
            }}
          >
            <ListItemIcon>
              <SearchIcon />
            </ListItemIcon>
            <ListItemText primary={translate('Her yerde ara')} secondary={`${modKey()}+K`} />
          </ListItemButton>
          <Divider sx={{ my: 0.5 }} />
          <ListItemButton
            onClick={() => {
              close();
              onHide();
            }}
          >
            <ListItemIcon>
              <VisibilityOffIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText primary={translate('Balonu gizle')} secondary={translate('Üst çubuktaki yardım menüsünden geri açılır')} />
          </ListItemButton>
        </List>
      </Popover>
    </>
  );
}
