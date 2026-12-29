/**
 * Yenilikler (51. aşama): yayınlanmış notlar, okunmamış işaretiyle. Açık
 * modüllere ait notlar öne çıkar; "Dene" bağlantısı yalnız sayfayı
 * açabilen kişiye gösterilir. API notları ayrı süzülebilir.
 */
import SearchIcon from '@mui/icons-material/Search';
import TableRowsIcon from '@mui/icons-material/TableRowsOutlined';
import ViewAgendaIcon from '@mui/icons-material/ViewAgendaOutlined';
import {
  Box,
  Button,
  Chip,
  InputAdornment,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink, useLocation, useParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { useUrlFilters } from '../../../components/table/useUrlFilters';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDay, fmtNumber } from '../../../lib/format';
import { type ReleaseNoteItem, noteBlocks, useMarkRead, useReleaseNote, useReleaseNotes } from '../../../lib/releaseNotes';
import { useDebounced } from '../../../lib/useDebounced';
import { srOnly } from '../srOnly';
import { dateFormat, t, tx } from '../../../i18n';

/** Yürürlük anı bir zaman damgasıdır; kullanıcının saatine göre gün olarak yazılır. */
export const effectiveText = (iso: string) => dateFormat({ day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));

const KINDS = ['', 'NEW', 'IMPROVEMENT', 'FIX'] as const;
const PAGE_SIZES = ['10', '20', '50'];

/** Nottan dönünce liste aynı süzgeç ve sayfayla açılsın diye bağlantı listenin adresini taşır. */
const useListState = () => {
  const { pathname, search } = useLocation();
  return pathname === '/panel/yenilikler' && search ? { liste: search } : undefined;
};
const KIND_TEXT: Record<string, string> = { '': tx('Hepsi'), NEW: tx('Yeni'), IMPROVEMENT: tx('İyileştirme'), FIX: tx('Düzeltme') };

function NoteMeta({ n }: { n: ReleaseNoteItem }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
      <StatusBadge status={n.kind === 'NEW' ? 'info' : n.kind === 'FIX' ? 'ontrack' : 'ahead'} label={KIND_TEXT[n.kind] ? t(KIND_TEXT[n.kind]!) : n.kindLabel} />
      {n.scope === 'API' && <Chip size="small" variant="outlined" label="API" />}
      {n.moduleLabel && <Chip size="small" variant="outlined" label={n.moduleLabel} />}
      {n.breaking && <StatusBadge status="critical" label={n.effectiveAt ? t('Uyumsuz değişiklik · {effectiveText}', { effectiveText: effectiveText(n.effectiveAt) }) : t('Uyumsuz değişiklik')} />}
      <Typography variant="caption" color="text.secondary">
        {fmtDay(n.publishedAt)}
      </Typography>
    </Stack>
  );
}

export function NoteRow({ n }: { n: ReleaseNoteItem }) {
  const ds = useDs();
  const state = useListState();
  return (
    <Box
      component="article"
      aria-labelledby={`note-${n.id}`}
      sx={{ py: 2, borderBottom: `1px solid ${ds.line}`, display: 'flex', gap: 1.5, '&:last-of-type': { borderBottom: 0 } }}
    >
      <Box aria-hidden sx={{ width: 8, height: 8, mt: 1, borderRadius: '50%', flexShrink: 0, bgcolor: n.read ? 'transparent' : ds.accent }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <NoteMeta n={n} />
        <Link id={`note-${n.id}`} component={RouterLink} to={`/panel/yenilikler/${n.slug}`} state={state} underline="hover" color="text.primary" sx={{ display: 'block', mt: 0.75, fontWeight: n.read ? 500 : 600, fontSize: 16 }}>
          {n.title}
          {!n.read && (
            <Box component="span" sx={srOnly}>
              {' '}
              {t('(okunmadı)')}
            </Box>
          )}
        </Link>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
          {n.summary}
        </Typography>
        {n.relevant && n.moduleKey && (
          <Typography variant="caption" sx={{ color: ds.good, fontWeight: 500 }} component="p">
            {t('Kullandığınız modülle ilgili')}
          </Typography>
        )}
      </Box>
      {n.tryPath && (
        <Box sx={{ flexShrink: 0, alignSelf: 'center' }}>
          <Button size="small" variant="outlined" component={RouterLink} to={n.tryPath}>
            {t('Dene')}
          </Button>
        </Box>
      )}
    </Box>
  );
}

/** Görünüm seçimi bu tarayıcıda hatırlanır. */
export const RELEASE_VIEW_KEY = 'ik.yenilikler.gorunum';
export type ReleaseView = 'kart' | 'tablo';

export function readReleaseView(): ReleaseView {
  try {
    return localStorage.getItem(RELEASE_VIEW_KEY) === 'tablo' ? 'tablo' : 'kart';
  } catch {
    return 'kart';
  }
}

function useReleaseView(): [ReleaseView, (v: ReleaseView) => void] {
  const [view, setView] = useState<ReleaseView>(readReleaseView);
  const set = (v: ReleaseView) => {
    setView(v);
    try {
      localStorage.setItem(RELEASE_VIEW_KEY, v);
    } catch {
      // Gizli pencerede depolama kapalı olabilir: seçim yalnız bu oturumda geçerli kalır.
    }
  };
  return [view, set];
}

/** Tablo görünümü: Yenilik, Tür, Modüller, Tarih. */
export function NotesTable({ items }: { items: ReleaseNoteItem[] }) {
  const state = useListState();
  return (
    <TableContainer>
      <Table size="small" aria-label={t('Yenilikler tablosu')}>
        <TableHead>
          <TableRow>
            <TableCell>{t('Yenilik')}</TableCell>
            <TableCell>{t('Tür')}</TableCell>
            <TableCell>{t('Modüller')}</TableCell>
            <TableCell>{t('Tarih')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {items.map((n) => (
            <TableRow key={n.id} hover>
              <TableCell sx={{ minWidth: 220 }}>
                <Link component={RouterLink} to={`/panel/yenilikler/${n.slug}`} state={state} underline="hover" color="text.primary" sx={{ fontWeight: n.read ? 500 : 600 }}>
                  {n.title}
                  {!n.read && (
                    <Box component="span" sx={srOnly}>
                      {' '}
                      {t('(okunmadı)')}
                    </Box>
                  )}
                </Link>
                <Typography variant="body2" color="text.secondary">
                  {n.summary}
                </Typography>
              </TableCell>
              <TableCell>
                <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                  <StatusBadge status={n.kind === 'NEW' ? 'info' : n.kind === 'FIX' ? 'ontrack' : 'ahead'} label={KIND_TEXT[n.kind] ? t(KIND_TEXT[n.kind]!) : n.kindLabel} />
                  {n.breaking && <StatusBadge status="critical" label={t('Uyumsuz')} />}
                </Stack>
              </TableCell>
              <TableCell>
                <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                  <Chip size="small" variant="outlined" label={n.moduleLabel ?? t('Genel')} />
                  {n.scope === 'API' && <Chip size="small" variant="outlined" label="API" />}
                </Stack>
              </TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(n.publishedAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export function ReleaseNotesPage() {
  const theme = useTheme();
  // Dar ekranda tablo okunmaz: seçim ne olursa olsun kart gösterilir.
  const narrow = useMediaQuery(theme.breakpoints.down('md'));
  const [view, setView] = useReleaseView();
  const { values, set: setUrl, reset, active: changed } = useUrlFilters({
    ara: { default: '' },
    tur: { default: '', valid: (v) => (KINDS as readonly string[]).includes(v) },
    kapsam: { default: '', valid: (v) => v === 'PANEL' || v === 'API' },
    modul: { default: '' },
    okunmamis: { default: '', valid: (v) => v === '1' },
    sayfa: { default: '1', valid: (v) => /^[1-9]\d{0,3}$/.test(v) },
    adet: { default: '20', valid: (v) => PAGE_SIZES.includes(v) },
  });
  // Süzgeç değişince ilk sayfaya dönülür; sayfa ve satır sayısı süzgeç sayılmaz.
  const set = (patch: Partial<typeof values>) => setUrl({ sayfa: null, ...patch });
  const active = changed - Number(values.sayfa !== '1') - Number(values.adet !== '20');
  const q = useDebounced(values.ara, 250);
  const list = useReleaseNotes({ q: q || undefined, kind: values.tur || undefined, scope: values.kapsam || undefined, module: values.modul || undefined, unread: values.okunmamis === '1' });
  const mark = useMarkRead();
  const data = list.data;
  const count = data?.items.length ?? 0;
  const size = Number(values.adet);
  const page = Math.min(Number(values.sayfa), Math.max(1, Math.ceil(count / size))) - 1;
  const items = data?.items.slice(page * size, (page + 1) * size) ?? [];

  return (
    <>
      <PageHeader
        title={t('Yenilikler')}
        subtitle={data ? t('{all} not · {unread} okunmamış', { all: data.totals.all, unread: data.totals.unread }) : undefined}
        action={
          <Button variant="contained" disabled={!data?.totals.unread || mark.isPending} onClick={() => mark.mutate('all')}>
            {t('Tümünü okundu say')}
          </Button>
        }
      />
      <ErrorAlert error={list.error ?? mark.error} />
      <SectionCard>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} useFlexGap flexWrap={{ md: 'wrap' }} alignItems={{ md: 'center' }} sx={{ mb: 1 }}>
          <TextField
            size="small"
            placeholder={t('Yeniliklerde ara')}
            value={values.ara}
            onChange={(e) => set({ ara: e.target.value })}
            slotProps={{ htmlInput: { 'aria-label': t('Yeniliklerde ara') }, input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
            sx={{ minWidth: 220 }}
          />
          <ToggleButtonGroup size="small" exclusive value={values.tur} onChange={(_, v: string | null) => v !== null && set({ tur: v })} aria-label={t('Tür')}>
            {KINDS.map((k) => (
              <ToggleButton key={k} value={k}>
                {t(KIND_TEXT[k])}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <TextField select size="small" label={t('Modül')} value={values.modul} onChange={(e) => set({ modul: e.target.value })} sx={{ minWidth: 160 }}>
            <MenuItem value="">{t('Hepsi')}</MenuItem>
            <MenuItem value="GENEL">{t('Genel')}</MenuItem>
            {(data?.modules ?? []).map((m) => (
              <MenuItem key={m.key} value={m.key}>
                {m.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={t('Kapsam')} value={values.kapsam} onChange={(e) => set({ kapsam: e.target.value })} sx={{ minWidth: 120 }}>
            <MenuItem value="">{t('Hepsi')}</MenuItem>
            <MenuItem value="PANEL">{t('Panel')}</MenuItem>
            <MenuItem value={t('API')}>{t('API')}</MenuItem>
          </TextField>
          <ToggleButtonGroup size="small" exclusive value={values.okunmamis} onChange={(_, v: string | null) => v !== null && set({ okunmamis: v })} aria-label={t('Okunma')}>
            <ToggleButton value="">{t('Hepsi')}</ToggleButton>
            <ToggleButton value="1">{t('Okunmamış')}</ToggleButton>
          </ToggleButtonGroup>
          {active > 0 && (
            <Button size="small" onClick={reset}>
              {t('Süzgeçleri temizle')}
            </Button>
          )}
          {!narrow && (
            <ToggleButtonGroup
              size="small"
              exclusive
              value={view}
              onChange={(_, v: ReleaseView | null) => v && setView(v)}
              aria-label={t('Görünüm|liste')}
              sx={{ ml: { md: 'auto' } }}
            >
              <ToggleButton value="kart" aria-label={t('Kart görünümü')}>
                <Tooltip title={t('Kart görünümü')}>
                  <ViewAgendaIcon fontSize="small" />
                </Tooltip>
              </ToggleButton>
              <ToggleButton value="tablo" aria-label={t('Tablo görünümü')}>
                <Tooltip title={t('Tablo görünümü')}>
                  <TableRowsIcon fontSize="small" />
                </Tooltip>
              </ToggleButton>
            </ToggleButtonGroup>
          )}
        </Stack>
        {list.isPending ? (
          <Loading />
        ) : !data?.items.length ? (
          <EmptyState title={active ? t('Süzgeçlere uyan yenilik yok') : t('Henüz yenilik yok')} text={active ? t('Süzgeçleri değiştirip yeniden deneyin.') : t('Yeni özellikler eklendikçe burada duyurulur.')} />
        ) : view === 'tablo' && !narrow ? (
          <NotesTable items={items} />
        ) : (
          <Box>
            {items.map((n) => (
              <NoteRow key={n.id} n={n} />
            ))}
          </Box>
        )}
        {/* Düğmeler baştan dizilir: sağ alttaki yardım düğmesinin altında kalmaz. */}
        {count > Number(PAGE_SIZES[0]) && (
          <TablePagination
            component="div"
            sx={{ '& .MuiTablePagination-spacer': { display: 'none' }, '& .MuiIconButton-root': { width: 44, height: 44 }, '& .MuiTablePagination-select': { minHeight: 44, display: 'flex', alignItems: 'center' } }}
            count={count}
            page={page}
            rowsPerPage={size}
            rowsPerPageOptions={PAGE_SIZES.map(Number)}
            onPageChange={(_, n) => { set({ sayfa: String(n + 1) }); window.scrollTo({ top: 0 }); }}
            onRowsPerPageChange={(e) => set({ adet: e.target.value })}
            labelRowsPerPage={t('Sayfa başına')}
            labelDisplayedRows={({ from, to, count: all }) => t('{from}–{to} / {count}', { from: fmtNumber(from), to: fmtNumber(to), count: fmtNumber(all) })}
          />
        )}
      </SectionCard>
    </>
  );
}

/** API sayfasındaki "Yenilikler" sekmesi: kapsamı API olan notlar (52. aşamanın sayfasına bağlanır). */
export function ApiReleaseNotesTab() {
  const list = useReleaseNotes({ scope: 'API' });
  const items = list.data?.items ?? [];
  const breaking = items.filter((n) => n.breaking && n.effectiveAt && new Date(n.effectiveAt).getTime() > Date.now());
  return (
    <SectionCard title={t('API yenilikleri')} subtitle={t('Veri API\'sindeki yeni uçlar, alan değişiklikleri ve yürürlük tarihleri. Uyumsuz değişiklikler hesap sahibine önceden bildirilir.')}>
      {list.error && <ErrorAlert error={list.error} onRetry={() => list.refetch()} />}
      {breaking.length > 0 && (
        <Typography role="note" sx={{ mb: 1 }}>
          {t('Yaklaşan uyumsuz değişiklik:')}{' '}{breaking.map((n) => `${n.title} (${effectiveText(n.effectiveAt!)})`).join(', ')}.
        </Typography>
      )}
      {list.isPending ? (
        <Loading />
      ) : !items.length ? (
        <EmptyState title={t('Henüz API yeniliği yok')} text={t('API\'de bir değişiklik olduğunda burada duyurulur.')} />
      ) : (
        <Box>
          {items.map((n) => (
            <NoteRow key={n.id} n={n} />
          ))}
        </Box>
      )}
      <Link component={RouterLink} to="/panel/yenilikler?kapsam=API" underline="hover" sx={{ display: 'inline-block', mt: 1 }}>
        {t('Bütün yenilikler')}
      </Link>
    </SectionCard>
  );
}

export function ReleaseNoteDetailPage() {
  const { slug } = useParams();
  const state = useLocation().state as { liste?: string } | null;
  const back = `/panel/yenilikler${state?.liste ?? ''}`;
  const note = useReleaseNote(slug);
  const mark = useMarkRead();
  const n = note.data;
  const markRead = mark.mutate;

  // Açılan not okundu sayılır.
  useEffect(() => {
    if (n && !n.read) markRead(n.id);
  }, [n, markRead]);

  if (note.isPending) return <Loading />;
  if (note.error || !n) {
    return (
      <>
        <PageHeader title={t('Yenilik')} />
        <ErrorAlert error={note.error} />
        <Button component={RouterLink} to={back}>
          {t('Yeniliklere dön')}
        </Button>
      </>
    );
  }
  return (
    <>
      <Link component={RouterLink} to={back} underline="hover" sx={{ fontSize: 14 }}>
        {t('‹ Yenilikler')}
      </Link>
      <Box sx={{ mt: 1.5 }}>
        <PageHeader
          title={n.title}
          subtitle={n.summary}
          action={
            n.tryPath ? (
              <Button variant="contained" component={RouterLink} to={n.tryPath}>
                {t('Dene')}
              </Button>
            ) : undefined
          }
        />
      </Box>
      <SectionCard>
        <NoteMeta n={n} />
        {n.breaking && n.effectiveAt && (
          <Typography sx={{ mt: 1.5 }} role="note">
            {t('Bu değişiklik {tarih} tarihinde yürürlüğe girer. Bağlantınızı o tarihten önce güncelleyin.', { tarih: effectiveText(n.effectiveAt) })}
          </Typography>
        )}
        <Box sx={{ mt: 2, maxWidth: 720, '& p': { mt: 0, mb: 1.5, lineHeight: 1.6 }, '& ul': { mt: 0, mb: 1.5, pl: 3 } }}>
          {noteBlocks(n.body).map((b, i) =>
            b.kind === 'p' ? (
              <Typography key={i} component="p">
                {b.text}
              </Typography>
            ) : (
              <Box component="ul" key={i}>
                {b.items.map((it, j) => (
                  <Typography component="li" key={j} sx={{ mb: 0.5 }}>
                    {it}
                  </Typography>
                ))}
              </Box>
            ),
          )}
        </Box>
        {!n.tryPath && n.moduleLabel && !n.relevant && (
          <Typography variant="body2" color="text.secondary">
            {t('Bu yenilik {modul} modülüyle ilgili; modül hesabınızda kapalı.', { modul: n.moduleLabel })}
          </Typography>
        )}
      </SectionCard>
      <Stack direction="row" justifyContent="space-between" sx={{ mt: 2 }}>
        {n.older ? (
          <Link component={RouterLink} to={`/panel/yenilikler/${n.older.slug}`} state={state} underline="hover">
            ‹ {n.older.title}
          </Link>
        ) : (
          <span />
        )}
        {n.newer && (
          <Link component={RouterLink} to={`/panel/yenilikler/${n.newer.slug}`} state={state} underline="hover">
            {n.newer.title} ›
          </Link>
        )}
      </Stack>
    </>
  );
}
