/**
 * Bugün geç kalanlar (42. aşama): vardiyası başlamış ama giriş yapmamış,
 * geç gelmiş ve zamanında gelmiş kişiler. Bugün seçiliyken ekran dakikada
 * bir kendiliğinden tazelenir; giriş yapmayana elle hatırlatma gönderilir.
 */
import DownloadIcon from '@mui/icons-material/Download';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActiveOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import AlarmOnIcon from '@mui/icons-material/AlarmOnOutlined';
import {
  Alert,
  Button,
  Card,
  Grid,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../components/table/StackedTable';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { FilterRow, StatTile, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { addDays, dayKey, fmtDate, fmtDateTime, timeOf, fmtPct } from '../../lib/format';
import { durationText, LATE_STATE, lateRowNote, type LateRow, type LateStatus, REMINDER_SETTINGS_PATH, toCsvText, useLateList } from '../../lib/notices';
import { can } from '../../lib/permissions';
import { useAccountMutation } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { t, tx } from '../../i18n';
import { CoverDialog, CoverNote } from './ShiftCover';

type Filter = 'ALL' | 'ATTENTION' | LateStatus;
type SortKey = 'status' | 'name' | 'start' | 'late';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'ATTENTION', label: tx('Dikkat isteyenler') },
  { value: 'ALL', label: tx('Tümü') },
  { value: 'ON_TIME', label: tx('Zamanında') },
  { value: 'UPCOMING', label: tx('Başlamadı') },
];

const STATUS_ORDER: Record<LateStatus, number> = { NOT_STARTED: 0, LATE: 1, ABSENT: 2, UPCOMING: 3, ON_TIME: 4, ON_LEAVE: 5 };

export function LateTodayPage() {
  const { data: access } = useAccess();
  const [params, setParams] = useSearchParams();
  const day = params.get('gun') ?? '';
  const branchId = params.get('sube') ?? '';
  const filter = (params.get('durum') as Filter | null) ?? 'ATTENTION';
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'status', dir: 'asc' });
  const [remindRow, setRemindRow] = useState<LateRow | null>(null);
  const [coverRow, setCoverRow] = useState<LateRow | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const live = !day;
  const list = useLateList({ day: day || undefined, branchId: branchId || undefined }, live);
  const data = list.data;
  const remind = useAccountMutation((api, shiftId: string) => api.post(`/attendance/late/${shiftId}/remind`), ['late-list', 'notice-log']);

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    const picked = all.filter((r) => {
      if (filter === 'ALL') return true;
      if (filter === 'ATTENTION') return r.status === 'NOT_STARTED' || r.status === 'LATE' || r.status === 'ABSENT';
      return r.status === filter;
    });
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...picked].sort((a, b) => {
      if (sort.key === 'name') return dir * a.personName.localeCompare(b.personName, 'tr');
      if (sort.key === 'start') return dir * (new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
      if (sort.key === 'late') return dir * (a.lateMinutes - b.lateMinutes);
      return dir * (STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.lateMinutes - a.lateMinutes);
    });
  }, [data, filter, sort]);

  const s = data?.summary;
  const header = (key: SortKey, label: string, align?: 'right') => (
    <TableCell align={align} sortDirection={sort.key === key ? sort.dir : false}>
      <TableSortLabel active={sort.key === key} direction={sort.key === key ? sort.dir : 'asc'} onClick={() => setSort((p) => ({ key, dir: p.key === key && p.dir === 'asc' ? 'desc' : 'asc' }))}>
        {label}
      </TableSortLabel>
    </TableCell>
  );

  function exportCsv() {
    const out = toCsvText(
      [t('Kişi'), t('Şube'), t('Vardiya'), t('Durum'), t('Gecikme (dk)'), t('İlk giriş'), t('Son bildirim')],
      rows.map((r) => [
        r.personName,
        r.branchName,
        `${timeOf(r.startsAt)}-${timeOf(r.endsAt)}`,
        r.statusLabel,
        r.status === 'LATE' || r.status === 'NOT_STARTED' ? String(r.lateMinutes) : '',
        r.firstClockIn ? timeOf(r.firstClockIn) : '',
        r.lastNoticeAt ? fmtDateTime(r.lastNoticeAt) : '',
      ]),
    );
    saveBlob(new Blob([out], { type: 'text/csv;charset=utf-8' }), `gec-kalanlar-${data?.day ?? ''}.csv`);
  }

  const today = data?.today ?? dayKey(new Date());
  const yesterday = dayKey(addDays(new Date(`${today}T12:00:00`), -1));
  const dayChoice = day === '' ? 'today' : day === yesterday ? 'yesterday' : 'other';
  return (
    <>
      <PageHeader
        title={t('Bugün geç kalanlar')}
        subtitle={t('Vardiyası başladığı halde giriş yapmayanlar, geç gelenler ve zamanında gelenler. Ekran dakikada bir kendiliğinden tazelenir.')}
        action={
          <Stack direction="row" spacing={1}>
            {can(access, 'BUSINESS_UPDATE') && (
              <Button component={RouterLink} to={REMINDER_SETTINGS_PATH} variant="outlined" startIcon={<AlarmOnIcon />}>
                {t('Hatırlatma ayarları')}
              </Button>
            )}
            <Button variant="outlined" startIcon={<DownloadIcon />} disabled={!rows.length} onClick={exportCsv}>
              {t('CSV indir')}
            </Button>
          </Stack>
        }
      />
      <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
      {done && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setDone(null)}>
          {done}
        </Alert>
      )}
      <Card sx={{ p: 2, mb: 2 }}>
        <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} flexWrap="wrap" useFlexGap>
          <ToggleButtonGroup size="small" exclusive value={dayChoice} aria-label={t('Gün')}>
            <ToggleButton value="today" onClick={() => set('gun', '')}>
              {t('Bugün')}
            </ToggleButton>
            <ToggleButton value="yesterday" onClick={() => set('gun', yesterday)}>
              {t('Dün')}
            </ToggleButton>
          </ToggleButtonGroup>
          <TextField
            size="small"
            type="date"
            label={t('Gün')}
            value={day || today}
            onChange={(e) => set('gun', e.target.value && e.target.value !== today ? e.target.value : '')}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: today } }}
          />
          <TextField select size="small" label={t('Şube')} value={branchId} onChange={(e) => set('sube', e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="">{t('Bütün şubeler')}</MenuItem>
            {(data?.branches ?? []).map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.businessName} › {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={t('Durum')} value={filter} onChange={(e) => set('durum', e.target.value === 'ATTENTION' ? '' : e.target.value)} sx={{ minWidth: 180 }}>
            {FILTERS.map((f) => (
              <MenuItem key={f.value} value={f.value}>
                {t(f.label)}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ ml: { md: 'auto' } }}>
            <Typography variant="body2" color="text.secondary">
              {data ? t('{gun} · {saat} itibarıyla', { gun: live ? t('Canlı') : fmtDate(data.day), saat: timeOf(data.generatedAt) }) : ''}
            </Typography>
            <Button size="small" startIcon={<RefreshIcon />} onClick={() => void list.refetch()} disabled={list.isFetching}>
              {t('Tazele')}
            </Button>
          </Stack>
        </FilterRow>
      </Card>

      {s && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Henüz gelmeyen')} value={String(s.notStarted)} note={s.notStarted ? <StatusBadge status="critical" label={t('Ulaşın')} /> : t('herkes geldi')} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Geç gelen')} value={String(s.late)} note={s.averageLateMinutes !== null ? t('ortalama {sure}', { sure: durationText(s.averageLateMinutes) }) : t('geç gelen yok')} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Zamanında gelme')} value={s.onTimePercent === null ? '-' : fmtPct(s.onTimePercent, 2)} note={t('{zamaninda} / {gelen} kişi', { zamaninda: s.onTime, gelen: s.started })} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Vardiyası olan')} value={String(s.scheduled)} note={[s.upcoming ? t('{n} başlamadı', { n: s.upcoming }) : null, s.absent ? t('{n} gelmedi', { n: s.absent }) : null, s.onLeave ? t('{n} izinli', { n: s.onLeave }) : null].filter(Boolean).join(', ') || undefined} />
          </Grid>
        </Grid>
      )}

      {list.isPending ? (
        <Loading />
      ) : !data || rows.length === 0 ? (
        !list.error && (
          <EmptyState
            icon={<NotificationsActiveIcon />}
            title={data?.rows.length ? t('Bu süzgece uyan kimse yok') : t('Bu gün vardiyası olan yok')}
            text={data?.rows.length ? t('Durum seçimini "Tümü" yapın.') : t('Vardiya planında bu güne vardiya yazıldığında kişiler burada görünür.')}
          />
        )
      ) : (
        <Card>
          <StackedTable>
            <Table size="small" aria-label={t('Geç kalanlar')}>
              <TableHead>
                <TableRow>
                  {header('name', t('Kişi'))}
                  <TableCell>{t('Şube')}</TableCell>
                  {header('start', t('Vardiya'))}
                  {header('status', t('Durum'))}
                  {header('late', t('Gecikme'), 'right')}
                  <TableCell>{t('Son bildirim')}</TableCell>
                  <TableCell align="right" />
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.shiftId}>
                    <TableCell>
                      <Typography fontWeight={600}>{r.personName}</Typography>
                      {!r.confirmed && (
                        <Typography variant="body2" color="text.secondary">
                          {t('Vardiyayı onaylamadı')}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{r.branchName}</TableCell>
                    <TableCell>
                      {timeOf(r.startsAt)}–{timeOf(r.endsAt)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={LATE_STATE[r.status].status} label={r.statusLabel} />
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                        {lateRowNote(r)}
                      </Typography>
                      {r.cover && <Typography variant="body2" sx={{ mt: 0.5 }}><CoverNote cover={r.cover} /></Typography>}
                    </TableCell>
                    <TableCell align="right">{r.status === 'LATE' || r.status === 'NOT_STARTED' ? durationText(r.lateMinutes) : ''}</TableCell>
                    <TableCell>{r.lastNoticeAt ? `${timeOf(r.lastNoticeAt)} ${r.lastNoticeKind === 'NOT_STARTED_MANUAL' ? '(elle)' : '(otomatik)'}` : ''}</TableCell>
                    <TableCell align="right">
                      {r.status === 'NOT_STARTED' && r.cover === null && can(access, 'SHIFT_MANAGE') && (
                        <Button size="small" variant="outlined" sx={{ minHeight: 44, m: 0.5 }} aria-label={t('{kisi} yerine kim gelebilir', { kisi: r.personName })} onClick={() => setCoverRow(r)}>
                          {t('Yerine kim gelebilir')}
                        </Button>
                      )}
                      {r.status === 'NOT_STARTED' && live && (r.canRemind || r.remindWaitMinutes > 0) && (
                        <Button size="small" variant="outlined" disabled={!r.canRemind} onClick={() => setRemindRow(r)}>
                          {r.canRemind ? t('Hatırlat') : t('{n} dk sonra', { n: r.remindWaitMinutes })}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </StackedTable>
        </Card>
      )}

      {data && data.perBranch.length > 1 && (
        <Card sx={{ mt: 2 }}>
          <StackedTable>
            <Table size="small" aria-label={t('Şube özeti')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Şube')}</TableCell>
                  <TableCell align="right">{t('Vardiya')}</TableCell>
                  <TableCell align="right">{t('Geç')}</TableCell>
                  <TableCell align="right">{t('Gelmedi / gelmeyen')}</TableCell>
                  <TableCell align="right">{t('Zamanında')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.perBranch.map((b) => (
                  <TableRow key={b.branchId} hover sx={{ cursor: 'pointer' }} onClick={() => set('sube', b.branchId)}>
                    <TableCell>
                      {b.businessName} › {b.branchName}
                    </TableCell>
                    <TableCell align="right">{b.scheduled}</TableCell>
                    <TableCell align="right">{b.late}</TableCell>
                    <TableCell align="right">{b.absent + b.notStarted}</TableCell>
                    <TableCell align="right">{b.onTimePercent === null ? '-' : fmtPct(b.onTimePercent, 2)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </StackedTable>
        </Card>
      )}

      {coverRow && <CoverDialog target={coverRow} onClose={() => setCoverRow(null)} onDone={setDone} />}
      <ConfirmDialog
        open={!!remindRow}
        title={t('Hatırlatma gönderilsin mi?')}
        text={remindRow ? t('{kisi} kişisinin telefonuna "Vardiyanız başladı, giriş yapmadınız" bildirimi gider. Aynı kişiye 15 dakikada bir gönderilebilir.', { kisi: remindRow.personName }) : ''}
        confirmLabel={t('Hatırlat')}
        busy={remind.isPending}
        error={remind.error}
        onClose={() => {
          setRemindRow(null);
          remind.reset();
        }}
        onConfirm={() =>
          remindRow &&
          remind.mutate(remindRow.shiftId, {
            onSuccess: () => {
              setDone(t('{kisi} kişisine hatırlatma gönderildi.', { kisi: remindRow.personName }));
              setRemindRow(null);
            },
          })
        }
      />
    </>
  );
}
