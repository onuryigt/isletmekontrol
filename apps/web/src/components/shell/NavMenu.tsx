/**
 * Panel ana menüsü (kabuk): açılır gruplar ve alt başlıklar, açık grupların
 * hatırlanması, etkin sayfanın grubunun kendiliğinden açılması, menü içi
 * süzgeç ve masaüstünde daraltılınca simge şeridi. Hangi öğenin görüneceğine
 * (yetki, modül, işletme türü) PanelLayout'taki navFor karar verir; burası
 * yalnız çizer.
 */
import CloseIcon from '@mui/icons-material/Close';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import SearchIcon from '@mui/icons-material/Search';
import UnfoldLessIcon from '@mui/icons-material/UnfoldLess';
import {
  Box,
  Button,
  Collapse,
  IconButton,
  InputAdornment,
  InputBase,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Menu,
  MenuItem,
  Tooltip,
  Typography,
} from '@mui/material';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, NavLink, useLocation } from 'react-router-dom';

import { NAV_KEYWORDS } from '../../lib/shellIndex';
import { activeItem, filterMenu, groupKey, initialOpen, isNew, readOpenGroups, sectionsOf, writeOpenGroups, type MenuGroupLike, type MenuItemLike } from '../../lib/navMenu';
import { openPalette, modKey } from './events';
import { navigationSelection } from './PanelIdentity';
import { t } from '../../i18n';

export interface MenuItemView extends MenuItemLike {
  icon: ReactNode;
}

export interface MenuGroupView extends MenuGroupLike<MenuItemView> {
  icon?: ReactNode;
}

interface Common {
  groups: MenuGroupView[];
  /** Öğenin sağındaki sayı rozeti (onay bekleyenler vb.). */
  badge?(item: MenuItemView): ReactNode;
  onNavigate(): void;
}

function NewChip() {
  return (
    <Box component="span" sx={{ ml: 0.75, fontSize: 13, fontWeight: 600, color: 'inherit', textDecoration: 'underline', textDecorationColor: 'currentcolor', textUnderlineOffset: '0.2em', flexShrink: 0 }}>
      {t('Yeni')}
    </Box>
  );
}

/**
 * Etkinlik `activeItem` ile hesaplanır (sorgulu sekme satırları dahil); tek
 * bir satır "bu sayfa" olarak işaretlenir.
 */
function ItemLink({ item, badge, onNavigate, indent, current }: { item: MenuItemView; badge?: Common['badge']; onNavigate(): void; indent?: boolean; current: boolean }) {
  const row = useRef<HTMLAnchorElement>(null);
  // Uzun menüde bulunulan sayfa görünmeyen yerde kalmasın.
  useEffect(() => {
    if (current) row.current?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);
  return (
    <ListItemButton
      ref={row}
      component={RouterLink}
      to={item.to}
      aria-current={current ? 'page' : undefined}
      onClick={onNavigate}
      sx={{
        mb: 0.25,
        py: 0.5,
        pl: indent ? 5.75 : 1.5,
        pr: 1.5,
        minHeight: 38,
        '@media (pointer: coarse)': { minHeight: 44 },
        color: 'text.secondary',
        '& .MuiListItemIcon-root svg': { fontSize: 19 },
        ...navigationSelection,
      }}
    >
      {!indent && <ListItemIcon>{item.icon}</ListItemIcon>}
      <ListItemText primary={item.label} slotProps={{ primary: { sx: { fontSize: 15, fontWeight: 'inherit' } } }} />
      {isNew(item) && <NewChip />}
      {badge?.(item)}
    </ListItemButton>
  );
}

function GroupItems({ group, badge, onNavigate, indent, current }: { group: MenuGroupView; badge?: Common['badge']; onNavigate(): void; indent?: boolean; current?: MenuItemLike }) {
  return (
    <>
      {sectionsOf(group.items).map((s) => (
        <Box key={s.section ?? '-'} role="group" aria-label={s.section}>
          {s.section && (
            <Typography component="div" sx={{ pl: indent ? 5.75 : 1.5, pt: 1, pb: 0.25, fontSize: 13, fontWeight: 500, color: 'text.secondary' }}>
              {s.section}
            </Typography>
          )}
          {s.items.map((i) => (
            <ItemLink key={`${i.to}:${i.label}`} item={i} badge={badge} onNavigate={onNavigate} indent={indent} current={current === i} />
          ))}
        </Box>
      ))}
    </>
  );
}

/**
 * Açık menü. `scope` saklama anahtarıdır (hesap üyeliği): aynı tarayıcıda
 * başka hesabın menü düzeni karışmaz.
 */
export function NavMenu({ groups, badge, onNavigate, scope, footer }: Common & { scope: string; footer?: ReactNode }) {
  const { pathname, search } = useLocation();
  const baseId = useId();
  const [q, setQ] = useState('');
  const active = activeItem(groups, pathname, search);
  const activeKey = active && !active.group.pinned ? groupKey(active.group) : undefined;
  const [open, setOpen] = useState<string[]>(() => initialOpen(readOpenGroups(scope), activeKey));
  const scopeRef = useRef(scope);

  // Hesap değişince o hesabın saklı düzeni yüklenir.
  useEffect(() => {
    if (scopeRef.current === scope) return;
    scopeRef.current = scope;
    setOpen(initialOpen(readOpenGroups(scope), activeKey));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  // Başka bir gruptaki sayfaya geçilince (palet, bağlantı, geri tuşu) o grup açılır.
  useEffect(() => {
    if (activeKey) setOpen((o) => (o.includes(activeKey) ? o : [...o, activeKey]));
  }, [activeKey]);

  const toggle = (key: string) => {
    setOpen((o) => {
      const next = o.includes(key) ? o.filter((k) => k !== key) : [...o, key];
      writeOpenGroups(scope, next);
      return next;
    });
  };
  const collapseAll = () => {
    const next = activeKey ? [activeKey] : [];
    setOpen(next);
    writeOpenGroups(scope, next);
  };

  const filtering = q.trim().length > 0;
  const shown = useMemo(() => filterMenu(groups, q, NAV_KEYWORDS), [groups, q]);
  const collapsible = groups.filter((g) => !g.pinned);
  const anyOpen = collapsible.some((g) => open.includes(groupKey(g)) && groupKey(g) !== activeKey);

  return (
    <Box component="nav" sx={{ px: 1, flex: 1, overflowY: 'auto', overscrollBehavior: 'contain', scrollbarWidth: 'thin' }} aria-label={t('Ana menü')}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 0.5, pb: 1, position: 'sticky', top: 0, zIndex: 1, bgcolor: 'background.paper' }}>
        <InputBase
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && q) {
              e.stopPropagation();
              setQ('');
            }
          }}
          placeholder={t('Menüde ara')}
          inputProps={{ 'aria-label': t('Menüde ara'), type: 'search' }}
          startAdornment={
            <InputAdornment position="start">
              <SearchIcon sx={{ fontSize: 18 }} />
            </InputAdornment>
          }
          endAdornment={
            q ? (
              <IconButton size="small" aria-label={t('Süzgeci temizle')} onClick={() => setQ('')} sx={{ p: 0.5 }}>
                <CloseIcon sx={{ fontSize: 16 }} />
              </IconButton>
            ) : undefined
          }
          sx={{ flex: 1, fontSize: 14, px: 1, py: 0.25, minHeight: 36, borderRadius: 1.5, border: '1px solid', borderColor: 'divider', '&.Mui-focused': { borderColor: 'info.main', boxShadow: '0 0 0 1px currentColor' } }}
        />
        {!filtering && anyOpen && (
          <Tooltip title={t('Bütün grupları daralt')}>
            <IconButton size="small" onClick={collapseAll} aria-label={t('Bütün grupları daralt')} sx={{ minWidth: 36, minHeight: 36 }}>
              <UnfoldLessIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
        )}
      </Box>

      {filtering && shown.length === 0 && (
        <Box sx={{ px: 1.5, py: 2 }}>
          <Typography variant="body2" color="text.secondary">
            {t('Menüde "{trim}" ile eşleşen sayfa yok.', { trim: q.trim() })}
          </Typography>
          <Button size="small" sx={{ mt: 1, px: 0 }} onClick={() => { openPalette(); setQ(''); }}>
            {t('Her yerde ara ({kisayol})', { kisayol: `${modKey()}+K` })}
          </Button>
        </Box>
      )}

      {shown.map((g) => {
        const key = groupKey(g);
        const listId = `${baseId}-${key.replace(/[^a-zA-Z0-9]/g, '')}`;
        if (g.pinned) {
          return (
            <List key={key} dense disablePadding aria-label={g.label} sx={{ mb: 1 }}>
              <GroupItems group={g} badge={badge} onNavigate={onNavigate} current={active?.item} />
            </List>
          );
        }
        const isOpen = filtering || open.includes(key);
        const isActive = key === activeKey;
        const hasNew = g.items.some((i) => isNew(i));
        return (
          <Box key={key} sx={{ mb: 0.25 }}>
            <ListItemButton
              onClick={() => !filtering && toggle(key)}
              aria-expanded={isOpen}
              aria-controls={listId}
              data-nav-group={key}
              sx={{
                py: 0.5,
                px: 1.5,
                minHeight: 38,
                borderRadius: 1.5,
                '@media (pointer: coarse)': { minHeight: 44 },
                color: isActive ? 'info.main' : 'text.primary',
                '& .MuiListItemIcon-root': { color: 'inherit' },
                '& .MuiListItemIcon-root svg': { fontSize: 19 },
              }}
            >
              {g.icon && <ListItemIcon>{g.icon}</ListItemIcon>}
              <ListItemText primary={g.label} slotProps={{ primary: { sx: { fontSize: 15, fontWeight: 550 } } }} />
              {hasNew && !isOpen && <NewChip />}
              <ExpandMoreIcon sx={{ fontSize: 18, ml: 0.5, color: 'text.secondary', transition: 'transform 150ms', transform: isOpen ? 'rotate(180deg)' : 'none' }} />
            </ListItemButton>
            <Collapse in={isOpen} timeout={filtering ? 0 : 'auto'}>
              <List id={listId} dense disablePadding aria-label={g.label} sx={{ pb: 0.75 }}>
                <GroupItems group={g} badge={badge} onNavigate={onNavigate} indent current={active?.item} />
              </List>
            </Collapse>
          </Box>
        );
      })}
      {!filtering && footer}
    </Box>
  );
}

/**
 * Daraltılmış menü (masaüstü): her grup bir simge; üzerine basınca grubun
 * sayfaları açılır pencerede listelenir. Etkin sayfanın grubu vurgulanır.
 */
export function NavRail({ groups, badge, onNavigate }: Common) {
  const { pathname, search } = useLocation();
  const [anchor, setAnchor] = useState<{ el: HTMLElement; key: string } | null>(null);
  const active = activeItem(groups, pathname, search);
  const current = anchor ? groups.find((g) => groupKey(g) === anchor.key) : undefined;
  const close = () => setAnchor(null);
  const railSelection = { '&, &:hover': { color: 'primary.contrastText', bgcolor: 'primary.main' } } as const;
  const railButton = { width: 44, height: 44, borderRadius: '50%', color: 'text.secondary' } as const;
  return (
    <Box component="nav" aria-label={t('Daraltılmış ana menü')} sx={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.5, py: 1, scrollbarWidth: 'none' }}>
      {groups.map((g) => {
        if (g.pinned) {
          return g.items.map((i) => {
            const on = active?.item === i;
            return (
              <Tooltip key={i.to} title={i.label} placement="right">
                <IconButton component={NavLink} to={i.to} end={i.to === '/panel' || i.end} aria-label={i.label} aria-current={on ? 'page' : undefined} onClick={onNavigate}
                  sx={{ ...railButton, ...(on && railSelection) }}>
                  {i.icon}
                </IconButton>
              </Tooltip>
            );
          });
        }
        const key = groupKey(g);
        const on = active?.group === g;
        return (
          <Tooltip key={key} title={g.label} placement="right">
            <IconButton
              aria-label={g.label}
              aria-haspopup="menu"
              data-nav-group={key}
              aria-expanded={anchor?.key === key}
              onClick={(e) => setAnchor({ el: e.currentTarget, key })}
              sx={{ ...railButton, ...(on && railSelection) }}
            >
              {g.icon ?? <Typography fontWeight={700}>{g.label.slice(0, 1)}</Typography>}
            </IconButton>
          </Tooltip>
        );
      })}
      <Menu
        anchorEl={anchor?.el}
        open={!!current}
        onClose={close}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{ paper: { sx: { ml: 1, minWidth: 240, maxHeight: '70vh' } }, list: { 'aria-label': current?.label, dense: true } }}
      >
        {current && <ListSubheader sx={{ lineHeight: '32px', fontWeight: 700, color: 'text.primary' }}>{current.label}</ListSubheader>}
        {current &&
          sectionsOf(current.items).flatMap((s) => [
            ...(s.section ? [<ListSubheader key={`s:${s.section}`} sx={{ lineHeight: '26px', fontSize: 13 }}>{s.section}</ListSubheader>] : []),
            ...s.items.map((i) => (
              <MenuItem
                key={`${i.to}:${i.label}`}
                component={RouterLink}
                to={i.to}
                selected={active?.item === i}
                aria-current={active?.item === i ? 'page' : undefined}
                onClick={() => { close(); onNavigate(); }}
                sx={{ minHeight: 40, gap: 1.25 }}
              >
                <Box component="span" sx={{ display: 'inline-flex', color: 'text.secondary', '& svg': { fontSize: 19 } }}>{i.icon}</Box>
                <Box component="span" sx={{ flex: 1 }}>{i.label}</Box>
                {isNew(i) && <NewChip />}
                {badge?.(i)}
              </MenuItem>
            )),
          ])}
      </Menu>
    </Box>
  );
}
