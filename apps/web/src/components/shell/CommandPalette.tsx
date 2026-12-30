/**
 * Komut paleti (Ctrl/Cmd+K): sayfalar, ayarlar ve kayıtlar (kişi, fiş,
 * fatura, ürün...) tek kutudan aranır. Yalnızca kişinin açabildiği
 * sayfalar ve görebildiği kayıtlar gelir; kayıt araması sunucuda yetkiye
 * göre süzülür (GET /search). Ok tuşlarıyla gezilir, Enter ile açılır.
 */
import ArticleIcon from '@mui/icons-material/ArticleOutlined';
import HelpIcon from '@mui/icons-material/HelpOutline';
import SearchIcon from '@mui/icons-material/Search';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import SubdirectoryArrowRightIcon from '@mui/icons-material/SubdirectoryArrowRight';
import TourIcon from '@mui/icons-material/TourOutlined';
import { Box, CircularProgress, Dialog, InputAdornment, InputBase, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader, Typography } from '@mui/material';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { useDs } from '../../design/ds';
import { pageTourFor } from '../../lib/guides';
import { useRecordSearch } from '../../lib/pano';
import { pageIndex, SEARCH_TYPE_LABEL, searchPages, type ShellNavGroup } from '../../lib/shellIndex';
import { useDebounced } from '../../lib/useDebounced';
import { readRecent } from '../../lib/navMenu';
import { settingsPaletteEntries } from '../../pages/panel/settings/settingsIndex';
import { modKey, PALETTE_EVENT, startTour } from './events';
import { tourTitle } from './tourText';
import { t, useLanguage } from '../../i18n';

interface Row {
  id: string;
  section: string;
  title: string;
  subtitle?: string | null;
  icon: ReactNode;
  run(): void;
}

export function CommandPalette({ groups, access, recentScope }: { groups: ShellNavGroup[]; access: MyAccess | undefined; recentScope?: string }) {
  const ds = useDs();
  // Sağdan sola düzende yön gösteren ok aynalanır (dil değişince kabuk yeniden kurulur).
  const { dir } = useLanguage();
  const flip = dir === 'rtl' ? { transform: 'scaleX(-1)' } : undefined;
  const navigate = useNavigate();
  const { pathname, search: locSearch } = useLocation();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const debounced = useDebounced(q, 200);
  const records = useRecordSearch(debounced, open);
  const pages = useMemo(() => pageIndex(groups, access), [groups, access]);
  /**
   * Ayar sonuçları: ayarlar merkezinin dizini (54. aşama) ve menüde ayar
   * sayılan sayfalar. Aynı sayfaya giden menü girişi dizindeki kartla
   * zaten kapsanıyorsa tekrar gösterilmez.
   */
  const settings = useMemo(() => {
    const fromIndex = settingsPaletteEntries(access);
    const covered = new Set(fromIndex.map((e) => e.to.split('?')[0]));
    const fromNav = pages.filter((p) => p.setting && !covered.has(p.to)).map((p) => ({ ...p, id: p.to }));
    return [...fromIndex, ...fromNav];
  }, [pages, access]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLocaleLowerCase('en') === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(PALETTE_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setQ('');
      setActive(0);
    }
  }, [open]);

  const go = (to: string) => {
    setOpen(false);
    navigate(to);
  };

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const term = q.trim();
    // Boş aramada kişinin son açtığı sayfalar (yetkisi kalmayanlar düşer); hiç yoksa menünün başı.
    const recent = term || !open ? [] : readRecent(recentScope ?? '').flatMap((to) => pages.find((p) => p.to === to) ?? []);
    const pageHits = term ? searchPages(pages.filter((p) => !p.setting), term, 6) : recent.length ? recent : pages.filter((p) => !p.setting).slice(0, 6);
    if (term) {
      // Aramada sonuçlar menü gruplarının başlıkları altında; grup sırası en iyi eşleşmenin sırası.
      const order: string[] = [];
      for (const p of pageHits) if (!order.includes(p.group)) order.push(p.group);
      for (const g of order) {
        for (const p of pageHits) {
          if (p.group !== g) continue;
          out.push({ id: `p:${p.to}`, section: g, title: p.label, subtitle: p.desc ?? (p.section ? `${p.group} › ${p.section}` : p.group), icon: <SubdirectoryArrowRightIcon fontSize="small" sx={flip} />, run: () => go(p.to) });
        }
      }
    } else {
      const pageSection = recent.length ? t('Son açılanlar') : t('Sık kullanılanlar');
      for (const p of pageHits) out.push({ id: `p:${p.to}`, section: pageSection, title: p.label, subtitle: p.desc ? `${p.group} · ${p.desc}` : p.group, icon: <SubdirectoryArrowRightIcon fontSize="small" sx={flip} />, run: () => go(p.to) });
    }
    const settingHits = term ? searchPages(settings, term, 5) : [];
    for (const p of settingHits) out.push({ id: `s:${p.id}`, section: t('Ayarlar'), title: p.label, subtitle: p.group, icon: <SettingsIcon fontSize="small" />, run: () => go(p.to) });
    if (term.length >= 2 && records.data && records.data.q === debounced.trim()) {
      for (const g of records.data.groups) {
        for (const h of g.items) {
          out.push({ id: `r:${h.type}:${h.id}`, section: g.label || (SEARCH_TYPE_LABEL[h.type] && t(SEARCH_TYPE_LABEL[h.type])) || t('Kayıtlar'), title: h.title, subtitle: h.subtitle, icon: <ArticleIcon fontSize="small" />, run: () => go(h.link) });
        }
      }
    }
    const tour = pageTourFor(access, pathname + locSearch, groups);
    const actions: Row[] = [
      ...(tour ? [{ id: 'a:tour', section: t('Eylemler'), title: t('Bu sayfanın turunu başlat: {title}', { title: tourTitle(tour) }), icon: <TourIcon fontSize="small" />, run: () => { setOpen(false); startTour(tour.key); } }] : []),
      { id: 'a:guides', section: t('Eylemler'), title: t('Rehberler'), subtitle: t('Bütün turlar ve kurulum adımları'), icon: <TourIcon fontSize="small" />, run: () => go('/panel/rehberler') },
      { id: 'a:news', section: t('Eylemler'), title: t('Yenilikler'), icon: <ArticleIcon fontSize="small" />, run: () => go('/panel/yenilikler') },
      { id: 'a:help', section: t('Eylemler'), title: t('Yardım'), icon: <HelpIcon fontSize="small" />, run: () => go('/panel/yardim') },
    ];
    for (const a of actions) if (!term || searchPages([{ to: a.id, label: a.title, group: 'Eylemler', keywords: 'tur rehber yardım yenilik destek', setting: false }], term, 1).length) out.push(a);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, pages, settings, records.data, debounced, pathname, locSearch, access, open, recentScope, groups]);

  useEffect(() => {
    if (active >= rows.length) setActive(Math.max(0, rows.length - 1));
  }, [rows.length, active]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (rows.length ? (i + 1) % rows.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (rows.length ? (i - 1 + rows.length) % rows.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      rows[active]?.run();
    }
  };

  const searching = q.trim().length >= 2 && (records.isFetching || debounced !== q);
  const sections: string[] = [];
  for (const r of rows) if (!sections.includes(r.section)) sections.push(r.section);

  return (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      fullWidth
      maxWidth="sm"
      slotProps={{ paper: { 'aria-label': t('Komut paleti') } as object }}
      sx={{ '& .MuiDialog-container': { alignItems: 'flex-start' }, '& .MuiDialog-paper': { mt: { xs: 2, sm: 10 } } }}
    >
      <Box sx={{ px: 2, py: 1.25, borderBottom: `1px solid ${ds.line}` }}>
        <InputBase
          autoFocus
          fullWidth
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder={t('Sayfa, ayar, kişi, fiş, fatura ya da ürün arayın')}
          inputProps={{ 'aria-label': t('Komut paletinde ara'), role: 'combobox', 'aria-expanded': true, 'aria-controls': 'palette-list', 'aria-activedescendant': rows[active] ? `palette-${active}` : undefined }}
          startAdornment={
            <InputAdornment position="start">
              <SearchIcon />
            </InputAdornment>
          }
          endAdornment={searching ? <CircularProgress size={16} aria-label={t('Kayıtlar aranıyor')} /> : undefined}
          sx={{ fontSize: 16 }}
        />
      </Box>
      <List id="palette-list" ref={listRef} role="listbox" dense sx={{ maxHeight: 420, overflowY: 'auto', py: 0 }}>
        {sections.map((s) => (
          <li key={s}>
            <ul style={{ padding: 0 }}>
              <ListSubheader sx={{ lineHeight: '30px', fontSize: 11.5, bgcolor: 'background.paper' }}>{s}</ListSubheader>
              {rows.map((r, i) =>
                r.section !== s ? null : (
                  <ListItemButton
                    key={r.id}
                    id={`palette-${i}`}
                    data-index={i}
                    role="option"
                    aria-selected={i === active}
                    selected={i === active}
                    onMouseMove={() => setActive(i)}
                    onClick={() => r.run()}
                  >
                    <ListItemIcon sx={{ minWidth: 34, color: 'text.secondary' }}>{r.icon}</ListItemIcon>
                    <ListItemText primary={r.title} secondary={r.subtitle} slotProps={{ primary: { noWrap: true }, secondary: { noWrap: true } }} />
                  </ListItemButton>
                ),
              )}
            </ul>
          </li>
        ))}
        {q.trim().length >= 2 && !searching && rows.length === 0 && (
          <Typography sx={{ p: 3, textAlign: 'center' }} color="text.secondary">
            {t('"{q}" için sonuç yok.', { q: q.trim() })}
          </Typography>
        )}
        {q.trim().length === 1 && (
          <Typography sx={{ px: 2, pb: 1.5 }} variant="caption" color="text.secondary" component="p">
            {t('Kayıt araması için en az iki harf yazın.')}
          </Typography>
        )}
      </List>
      <Box sx={{ px: 2, py: 1, borderTop: `1px solid ${ds.line}`, display: 'flex', gap: 2, fontSize: 12, color: 'text.secondary' }}>
        <span>{t('↑↓ gezin')}</span>
        <span>{t('Enter aç')}</span>
        <span>{t('Esc kapat')}</span>
        <Box component="span" sx={{ ml: 'auto' }}>
          {`${modKey()}+K`}
        </Box>
      </Box>
    </Dialog>
  );
}
