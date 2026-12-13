/**
 * Yenilikler (51. aşama): yayınlanmış notlar, okunmamış işaretiyle. Açık
 * modüllere ait notlar öne çıkar; "Dene" bağlantısı yalnız sayfayı
 * açabilen kişiye gösterilir. API notları ayrı süzülebilir.
 */
import SearchIcon from '@mui/icons-material/Search';
import { Box, Button, Chip, InputAdornment, Link, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useEffect } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { useUrlFilters } from '../../../components/table/useUrlFilters';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDay } from '../../../lib/format';
import { type ReleaseNoteItem, noteBlocks, useMarkRead, useReleaseNote, useReleaseNotes } from '../../../lib/releaseNotes';
import { useDebounced } from '../../../lib/useDebounced';

const effectiveFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
/** Yürürlük anı bir zaman damgasıdır; kullanıcının saatine göre gün olarak yazılır. */
export const effectiveText = (iso: string) => effectiveFmt.format(new Date(iso));

const KINDS = ['', 'NEW', 'IMPROVEMENT', 'FIX'] as const;
const KIND_TEXT: Record<string, string> = { '': 'Hepsi', NEW: 'Yeni', IMPROVEMENT: 'İyileştirme', FIX: 'Düzeltme' };

function NoteMeta({ n }: { n: ReleaseNoteItem }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
      <StatusBadge status={n.kind === 'NEW' ? 'info' : n.kind === 'FIX' ? 'ontrack' : 'ahead'} label={n.kindLabel} />
      {n.scope === 'API' && <Chip size="small" variant="outlined" label="API" />}
      {n.moduleLabel && <Chip size="small" variant="outlined" label={n.moduleLabel} />}
      {n.breaking && <StatusBadge status="critical" label={n.effectiveAt ? `Uyumsuz değişiklik · ${effectiveText(n.effectiveAt)}` : 'Uyumsuz değişiklik'} />}
      <Typography variant="caption" color="text.secondary">
        {fmtDay(n.publishedAt)}
      </Typography>
    </Stack>
  );
}

export function NoteRow({ n }: { n: ReleaseNoteItem }) {
  const ds = useDs();
  return (
    <Box
      component="article"
      aria-labelledby={`note-${n.id}`}
      sx={{ py: 2, borderBottom: `1px solid ${ds.line}`, display: 'flex', gap: 1.5, '&:last-of-type': { borderBottom: 0 } }}
    >
      <Box aria-hidden sx={{ width: 8, height: 8, mt: 1, borderRadius: 999, flexShrink: 0, bgcolor: n.read ? 'transparent' : ds.accent }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <NoteMeta n={n} />
        <Link id={`note-${n.id}`} component={RouterLink} to={`/panel/yenilikler/${n.slug}`} underline="hover" color="text.primary" sx={{ display: 'block', mt: 0.75, fontWeight: n.read ? 500 : 600, fontSize: 16 }}>
          {n.title}
          {!n.read && (
            <Box component="span" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
              {' '}
              (okunmadı)
            </Box>
          )}
        </Link>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
          {n.summary}
        </Typography>
        {n.relevant && n.moduleKey && (
          <Typography variant="caption" sx={{ color: ds.good, fontWeight: 500 }} component="p">
            Kullandığınız modülle ilgili
          </Typography>
        )}
      </Box>
      {n.tryPath && (
        <Box sx={{ flexShrink: 0, alignSelf: 'center' }}>
          <Button size="small" variant="outlined" component={RouterLink} to={n.tryPath}>
            Dene
          </Button>
        </Box>
      )}
    </Box>
  );
}

export function ReleaseNotesPage() {
  const { values, set, reset, active } = useUrlFilters({
    ara: { default: '' },
    tur: { default: '', valid: (v) => (KINDS as readonly string[]).includes(v) },
    kapsam: { default: '', valid: (v) => v === 'PANEL' || v === 'API' },
    modul: { default: '' },
    okunmamis: { default: '', valid: (v) => v === '1' },
  });
  const q = useDebounced(values.ara, 250);
  const list = useReleaseNotes({ q: q || undefined, kind: values.tur || undefined, scope: values.kapsam || undefined, module: values.modul || undefined, unread: values.okunmamis === '1' });
  const mark = useMarkRead();
  const data = list.data;

  return (
    <>
      <PageHeader
        title="Yenilikler"
        subtitle={data ? `${data.totals.all} not · ${data.totals.unread} okunmamış` : undefined}
        action={
          <Button variant="contained" disabled={!data?.totals.unread || mark.isPending} onClick={() => mark.mutate('all')}>
            Tümünü okundu say
          </Button>
        }
      />
      <ErrorAlert error={list.error ?? mark.error} />
      <SectionCard>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 1 }}>
          <TextField
            size="small"
            placeholder="Yeniliklerde ara"
            value={values.ara}
            onChange={(e) => set({ ara: e.target.value })}
            slotProps={{ htmlInput: { 'aria-label': 'Yeniliklerde ara' }, input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
            sx={{ minWidth: 220 }}
          />
          <ToggleButtonGroup size="small" exclusive value={values.tur} onChange={(_, v: string | null) => v !== null && set({ tur: v })} aria-label="Tür">
            {KINDS.map((k) => (
              <ToggleButton key={k} value={k}>
                {KIND_TEXT[k]}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <TextField select size="small" label="Modül" value={values.modul} onChange={(e) => set({ modul: e.target.value })} sx={{ minWidth: 160 }}>
            <MenuItem value="">Hepsi</MenuItem>
            <MenuItem value="GENEL">Genel</MenuItem>
            {(data?.modules ?? []).map((m) => (
              <MenuItem key={m.key} value={m.key}>
                {m.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label="Kapsam" value={values.kapsam} onChange={(e) => set({ kapsam: e.target.value })} sx={{ minWidth: 120 }}>
            <MenuItem value="">Hepsi</MenuItem>
            <MenuItem value="PANEL">Panel</MenuItem>
            <MenuItem value="API">API</MenuItem>
          </TextField>
          <ToggleButtonGroup size="small" exclusive value={values.okunmamis} onChange={(_, v: string | null) => v !== null && set({ okunmamis: v })} aria-label="Okunma">
            <ToggleButton value="">Hepsi</ToggleButton>
            <ToggleButton value="1">Okunmamış</ToggleButton>
          </ToggleButtonGroup>
          {active > 0 && (
            <Button size="small" onClick={reset}>
              Süzgeçleri temizle
            </Button>
          )}
        </Stack>
        {list.isPending ? (
          <Loading />
        ) : !data?.items.length ? (
          <EmptyState title={active ? 'Süzgeçlere uyan yenilik yok' : 'Henüz yenilik yok'} text={active ? 'Süzgeçleri değiştirip yeniden deneyin.' : 'Yeni özellikler eklendikçe burada duyurulur.'} />
        ) : (
          <Box>
            {data.items.map((n) => (
              <NoteRow key={n.id} n={n} />
            ))}
          </Box>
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
    <SectionCard title="API yenilikleri" subtitle="Veri API'sindeki yeni uçlar, alan değişiklikleri ve yürürlük tarihleri. Uyumsuz değişiklikler hesap sahibine önceden bildirilir.">
      {list.error && <ErrorAlert error={list.error} onRetry={() => list.refetch()} />}
      {breaking.length > 0 && (
        <Typography role="note" sx={{ mb: 1 }}>
          Yaklaşan uyumsuz değişiklik: {breaking.map((n) => `${n.title} (${effectiveText(n.effectiveAt!)})`).join(', ')}.
        </Typography>
      )}
      {list.isPending ? (
        <Loading />
      ) : !items.length ? (
        <EmptyState title="Henüz API yeniliği yok" text="API'de bir değişiklik olduğunda burada duyurulur." />
      ) : (
        <Box>
          {items.map((n) => (
            <NoteRow key={n.id} n={n} />
          ))}
        </Box>
      )}
      <Link component={RouterLink} to="/panel/yenilikler?kapsam=API" underline="hover" sx={{ display: 'inline-block', mt: 1 }}>
        Bütün yenilikler
      </Link>
    </SectionCard>
  );
}

export function ReleaseNoteDetailPage() {
  const { slug } = useParams();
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
        <PageHeader title="Yenilik" />
        <ErrorAlert error={note.error} />
        <Button component={RouterLink} to="/panel/yenilikler">
          Yeniliklere dön
        </Button>
      </>
    );
  }
  return (
    <>
      <Link component={RouterLink} to="/panel/yenilikler" underline="hover" sx={{ fontSize: 14 }}>
        ‹ Yenilikler
      </Link>
      <Box sx={{ mt: 1.5 }}>
        <PageHeader
          title={n.title}
          subtitle={n.summary}
          action={
            n.tryPath ? (
              <Button variant="contained" component={RouterLink} to={n.tryPath}>
                Dene
              </Button>
            ) : undefined
          }
        />
      </Box>
      <SectionCard>
        <NoteMeta n={n} />
        {n.breaking && n.effectiveAt && (
          <Typography sx={{ mt: 1.5 }} role="note">
            Bu değişiklik {effectiveText(n.effectiveAt)} tarihinde yürürlüğe girer. Bağlantınızı o tarihten önce güncelleyin.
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
            Bu yenilik {n.moduleLabel} modülüyle ilgili; modül hesabınızda kapalı.
          </Typography>
        )}
      </SectionCard>
      <Stack direction="row" justifyContent="space-between" sx={{ mt: 2 }}>
        {n.older ? (
          <Link component={RouterLink} to={`/panel/yenilikler/${n.older.slug}`} underline="hover">
            ‹ {n.older.title}
          </Link>
        ) : (
          <span />
        )}
        {n.newer && (
          <Link component={RouterLink} to={`/panel/yenilikler/${n.newer.slug}`} underline="hover">
            {n.newer.title} ›
          </Link>
        )}
      </Stack>
    </>
  );
}
