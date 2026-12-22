import ChartIcon from '@mui/icons-material/QueryStatsOutlined';
import {
  Button, Dialog, DialogActions, DialogContent, DialogTitle, ListItemButton, ListItemText,
  MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import type { NotificationPreferences } from '../../api/types';
import { useAccess, useSession } from '../../lib/session';
import { t } from '../../i18n';
import { datePresets, REPORTS_PATH, useSalesReportCatalog } from '../../lib/salesReports';
import { fold } from '../../lib/shellIndex';
import { ErrorAlert, Loading } from '../common';
import { businessDate, ReportAnswer, reportQuestions, type ReportSelection } from './ReportAnswers';
/** Arama cihazda kalır. Yalnız katalog alınır, kayıtlar rapor sayfasında açılır. */
function ReportList({ close }: { close(): void }) {
  const { api, accountId } = useSession();
  const access = useAccess();
  // Raporlar tek başına satış iznine bakar. Asistan özetine yalnız sunucunun
  // iki izin ve iki modül için birlikte onayladığı şubeler alınır.
  const scope = useQuery({
    queryKey: ['assistant-report-scope', accountId, access.data?.membershipId],
    queryFn: () => api.get<NotificationPreferences>('/notifications/preferences'),
    enabled: !!accountId && !!access.data?.membershipId, gcTime: 0, retry: false,
  });
  // Yeniden kontrol sırasında açık yanıtı koru. Hata veya yetki kaybında eski kapsamı kullanma.
  const branches = scope.isSuccess ? scope.data.assistantBriefBranches ?? [] : [];
  const catalog = useSalesReportCatalog();
  const [term, setTerm] = useState('');
  const [range, setRange] = useState('month');
  const [slug, setSlug] = useState('');
  const [chosen, setChosen] = useState<ReportSelection | null>(null);
  const questions = branches.length && !catalog.error ? reportQuestions().filter(q =>
    catalog.data?.some(r => r.slug === q.slug && !r.hidden && r.filters.includes('range'))) : [];
  const question = questions.find(q => q.title === chosen?.title);
  if (chosen && question) return <ReportAnswer branches={branches} question={question} selection={chosen}
    update={setChosen} back={() => setChosen(null)} close={close} />;
  const words = fold(term).split(/\s+/).filter(Boolean);
  const matched = questions.filter(q => words.every(w => fold(q.title).includes(w)));
  const rows = (catalog.data ?? []).filter((r) => {
    if (r.hidden || !/^[a-z0-9-]+$/.test(r.slug)) return false;
    const haystack = fold([r.title, r.group, r.description].join(' '));
    return words.every((w) => haystack.includes(w));
  });
  const selected = rows.find((r) => r.slug === slug);
  const single = branches.length === 1 ? branches[0] : undefined;
  const ranges = datePresets(single ? businessDate(single) : undefined).filter((p) => ['today', 'yesterday', '7', '30', 'month', 'prevMonth'].includes(p.key));
  const dates = selected?.filters.includes('range') ? ranges.find((p) => p.key === range) : null;
  const target = selected && REPORTS_PATH + '/' + selected.slug + (dates ? '?from=' + dates.from + '&to=' + dates.to : '');
  return (
    <>
      <DialogTitle>{t('Satış raporları')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.25}>
          <TextField label={t('Rapor ara')} size="small" type="search" value={term}
            onChange={(e) => { setChosen(null); setTerm(e.target.value); setSlug(''); }} />
          {catalog.isPending && <Loading rows={3} />}
          <ErrorAlert error={catalog.error} onRetry={() => void catalog.refetch()} />
          <ErrorAlert error={scope.error} onRetry={() => void scope.refetch()} />
          {catalog.data && !rows.length && !matched.length && <Typography role="status" variant="body2">{t('Bu aramaya uyan rapor yok')}</Typography>}
          <Stack component="nav" aria-label={t('Rapor seçin')} sx={{ maxHeight: '36dvh', overflowY: 'auto' }}>
            {!!matched.length && <Typography variant="caption" color="text.secondary">{t('Hazır sorular kredi harcamaz.')}</Typography>}
            {matched.map(q => (
              <ListItemButton key={q.title} onClick={() => setChosen({ title: q.title, period: q.period ?? 'month', branchId: single?.id ?? '' })}
                sx={{ flexShrink: 0, minHeight: 48, px: 1 }}>
                <ListItemText primary={q.title} />
              </ListItemButton>
            ))}
            {!!matched.length && !!rows.length && <Typography variant="caption" color="text.secondary">{t('Bütün raporlar')}</Typography>}
            {rows.map((r) => (
              <ListItemButton key={r.slug} selected={r.slug === slug} aria-pressed={r.slug === slug} onClick={() => { setChosen(null); setSlug(r.slug); }}
                sx={{ flexShrink: 0, minHeight: 48, borderRadius: 1, py: 0.75 }}>
                <ListItemText primary={r.title} secondary={r.group} />
              </ListItemButton>
            ))}
          </Stack>
          {selected && (
            <Stack spacing={1.5} aria-live="polite">
              <Typography variant="body2"><strong>{selected.title}</strong> · {selected.description}</Typography>
              {dates && (
                <TextField select size="small" label={t('Tarih aralığı')} value={dates.key}
                  onChange={(e) => setRange(e.target.value)} helperText={dates.from + ' – ' + dates.to}>
                  {ranges.map((p) => <MenuItem key={p.key} value={p.key}>{p.label}</MenuItem>)}
                </TextField>
              )}
            </Stack>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} sx={{ minHeight: 44 }}>{t('Kapat')}</Button>
        {target && !catalog.error && (
          <Button component={Link} to={target} onClick={close} variant="contained" sx={{ minHeight: 44 }}>{t('Raporu aç')}</Button>
        )}
      </DialogActions>
    </>
  );
}

export function ReportFinder() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)} startIcon={<ChartIcon />} sx={{ minHeight: 44 }}>{t('Rapor ara')}</Button>
      <Dialog open={open} onClose={() => setOpen(false)} aria-label={t('Satış raporları')} maxWidth="sm" fullWidth>
        {open && <ReportList close={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}
