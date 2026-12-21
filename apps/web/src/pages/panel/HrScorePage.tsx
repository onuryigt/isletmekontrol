/**
 * İK karnesi (54. aşama): seçilen dönemde kişi başına 0-5 puan. Ölçütler
 * dakiklik, devamsızlık, mola aşımı, görev başarısı ve değerlendirmesi,
 * denetim puanı (şubenin puanı, kişinin o şubede çalıştığı payla) ve uyarı /
 * teşekkür kayıtları. Ağırlıklar işletme ayarıdır. Excel ve PDF olarak
 * indirilir.
 */
import DownloadIcon from '@mui/icons-material/Download';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import TuneIcon from '@mui/icons-material/Tune';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Link,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { HrMetric, HrScoreReport, HrScoreRow, HrScoreSettings } from '../../api/phase54';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { saveBlob } from '../../lib/download';
import { fmtDate } from '../../lib/format';
import { can } from '../../lib/permissions';
import { fmtScore, HR_KEYS, HR_METRIC_ORDER, HR_PERIOD_LABEL, hrPeriod, qs, scoreTone, useHrScore, useHrScoreSettings } from '../../lib/phase54';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';

type PeriodKey = keyof typeof HR_PERIOD_LABEL;

/** Bir kişinin ölçüt ölçüt dökümü (araç ipucu ve kişi kartı için). */
export function factText(r: HrScoreRow): string {
  const f = r.facts;
  const parts = [`${f.shifts} vardiya: ${f.onTime} zamanında, ${f.late} geç, ${f.absent} gelmedi`];
  if (f.onLeave) parts.push(`${f.onLeave} gün izinli`);
  if (f.breaks) parts.push(`${f.breaks} mola, ${f.overrunBreaks} aşım`);
  if (f.tasksDue) parts.push(`${f.tasksDue} görev, ${f.tasksOnTime} zamanında`);
  if (f.warnings || f.reprimands || f.commendations) parts.push(`${f.warnings} uyarı, ${f.reprimands} kınama, ${f.commendations} teşekkür`);
  return parts.join(' · ');
}

export function ScoreChip({ value, label }: { value: number | null; label?: string }) {
  return <Chip size="small" color={scoreTone(value)} variant={value === null ? 'outlined' : 'filled'} label={label ? `${label} ${fmtScore(value)}` : fmtScore(value)} />;
}

export function HrScorePage() {
  const { data: access } = useAccess();
  const businesses = useBusinesses();
  const branches = useBranches();
  const [params, setParams] = useSearchParams();
  const periodKey = (params.get('donem') as PeriodKey | null) ?? 'lastMonth';
  const preset = HR_PERIOD_LABEL[periodKey] ? hrPeriod(periodKey) : hrPeriod('lastMonth');
  const from = params.get('baslangic') ?? preset.from;
  const to = params.get('bitis') ?? preset.to;
  const businessId = params.get('isletme') ?? businesses.data?.[0]?.id;
  const branchId = params.get('sube') ?? undefined;
  const report = useHrScore({ businessId, branchId, from, to }, !!businessId);
  const { api } = useSession();
  const settingsOpen = params.get('ayarlar') === '1';
  const canEditSettings = can(access, 'BUSINESS_UPDATE');

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const exportFile = useMutation({
    mutationFn: async (format: 'xlsx' | 'pdf') => {
      const { blob, filename } = await api.download(`/hr-score${qs({ businessId, branchId, from, to, format })}`, `ik-karnesi.${format}`);
      saveBlob(blob, filename);
    },
  });

  const bizBranches = (branches.data ?? []).filter((b) => b.businessId === businessId);

  return (
    <Box>
      <PageHeader
        title="İK karnesi"
        subtitle="Kişi başına 0-5 puan: dakiklik, devamsızlık, mola, görev, denetim ve kayıtlar."
        action={
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {canEditSettings && (
              <Button data-tour="c-ik-karnesi-agirlik" variant="outlined" startIcon={<TuneIcon />} onClick={() => set({ ayarlar: '1' })}>
                Ağırlıklar
              </Button>
            )}
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => exportFile.mutate('xlsx')} disabled={exportFile.isPending || !report.data}>
              Excel
            </Button>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => exportFile.mutate('pdf')} disabled={exportFile.isPending || !report.data}>
              PDF
            </Button>
          </Stack>
        }
      />
      <ErrorAlert error={exportFile.error} />
      <Card sx={{ p: 2, mb: 2 }} data-tour="c-ik-karnesi-suzgec">
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} flexWrap="wrap" useFlexGap>
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select size="small" label="İşletme" value={businessId ?? ''} onChange={(e) => set({ isletme: e.target.value, sube: null })} sx={{ minWidth: 180 }}>
              {businesses.data!.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField select size="small" label="Şube" value={branchId ?? ''} onChange={(e) => set({ sube: e.target.value || null })} sx={{ minWidth: 160 }}>
            <MenuItem value="">Bütün şubeler</MenuItem>
            {bizBranches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Dönem"
            value={params.get('baslangic') ? 'custom' : periodKey}
            onChange={(e) => (e.target.value === 'custom' ? set({ baslangic: from, bitis: to }) : set({ donem: e.target.value, baslangic: null, bitis: null }))}
            sx={{ minWidth: 150 }}
          >
            {Object.entries(HR_PERIOD_LABEL).map(([k, v]) => (
              <MenuItem key={k} value={k}>
                {v}
              </MenuItem>
            ))}
            <MenuItem value="custom">Tarih seç</MenuItem>
          </TextField>
          {params.get('baslangic') && (
            <>
              <TextField size="small" type="date" label="Başlangıç" value={from} onChange={(e) => set({ baslangic: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField size="small" type="date" label="Bitiş" value={to} onChange={(e) => set({ bitis: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
            </>
          )}
        </Stack>
      </Card>
      <ErrorAlert error={report.error ?? businesses.error} />
      {report.isPending ? <Loading /> : report.data && <ReportBody report={report.data} />}
      {settingsOpen && businessId && <HrSettingsDialog businessId={businessId} onClose={() => set({ ayarlar: null })} />}
    </Box>
  );
}

function ReportBody({ report }: { report: HrScoreReport }) {
  const rows = [...report.rows].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return (
    <>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <Card sx={{ p: 2, flex: 1 }} component="section" aria-label="Dönemin en iyisi" data-tour="c-ik-karnesi-eniyi">
          <Stack direction="row" spacing={1.5} alignItems="center">
            <EmojiEventsIcon color="warning" />
            <Box>
              <Typography variant="body2" color="text.secondary">
                Dönemin en iyisi ({fmtDate(report.from)} - {fmtDate(report.to)})
              </Typography>
              {report.best ? (
                <Typography variant="h6" component="p">
                  <Link component={RouterLink} to={`/panel/kisiler/${report.best.membershipId}?sekme=ik-karnesi`}>
                    {report.best.personName}
                  </Link>{' '}
                  · {fmtScore(report.best.score)}
                </Typography>
              ) : (
                <Typography>En az {report.bestMinShifts} vardiyası olan kimse yok.</Typography>
              )}
            </Box>
          </Stack>
        </Card>
        <Card sx={{ p: 2, flex: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Ağırlıklar
          </Typography>
          <Typography variant="body2">
            {HR_METRIC_ORDER.map((m) => `${report.metricLabels[m]} %${report.settings.weights[m]}`).join(' · ')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Geç kalma toleransı {report.settings.graceMinutes} dakika
          </Typography>
        </Card>
      </Stack>
      {rows.length === 0 ? (
        <EmptyState title="Kişi yok" text="Bu işletmede görebildiğiniz çalışan yok." />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label="İK karnesi">
            <TableHead>
              <TableRow>
                <TableCell>Kişi</TableCell>
                <TableCell>Genel</TableCell>
                {HR_METRIC_ORDER.map((m) => (
                  <TableCell key={m}>{report.metricLabels[m]}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.membershipId} hover>
                  <TableCell>
                    <Tooltip title={factText(r)} describeChild>
                      <Link component={RouterLink} to={`/panel/kisiler/${r.membershipId}?sekme=ik-karnesi`}>
                        {r.personName}
                      </Link>
                    </Tooltip>
                  </TableCell>
                  <TableCell>
                    <ScoreChip value={r.score} />
                  </TableCell>
                  {HR_METRIC_ORDER.map((m) => (
                    <TableCell key={m}>{fmtScore(r.metrics[m as HrMetric])}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        "-" o ölçütte veri olmadığını gösterir; genel puan yalnız verisi olan ölçütlerden hesaplanır.
      </Typography>
    </>
  );
}

function HrSettingsDialog({ businessId, onClose }: { businessId: string; onClose(): void }) {
  const settings = useHrScoreSettings(businessId);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>İK karnesi ayarları</DialogTitle>
      {settings.isPending ? (
        <DialogContent>
          <Loading rows={4} />
        </DialogContent>
      ) : settings.data ? (
        <HrSettingsForm data={settings.data} onClose={onClose} />
      ) : (
        <DialogContent>
          <ErrorAlert error={settings.error} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function HrSettingsForm({ data, onClose }: { data: HrScoreSettings; onClose(): void }) {
  const [weights, setWeights] = useState<Record<string, string>>(() => Object.fromEntries(HR_METRIC_ORDER.map((m) => [m, String(data.weights[m])])));
  const [grace, setGrace] = useState(String(data.graceMinutes));
  const [staffCanSee, setStaffCanSee] = useState(data.staffCanSee);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setProblem(null), [weights, grace]);
  const save = useAccountMutation<Record<string, unknown>>((api, body) => api.put('/hr-score/settings', body), HR_KEYS);

  function submit() {
    const parsed: Record<string, number> = {};
    for (const m of HR_METRIC_ORDER) {
      const n = Number(weights[m]);
      if (!Number.isInteger(n) || n < 0 || n > 100) return setProblem('Ağırlıklar 0 ile 100 arasında tam sayı olmalı.');
      parsed[m] = n;
    }
    if (!Object.values(parsed).some((v) => v > 0)) return setProblem('En az bir ölçütün ağırlığı sıfırdan büyük olmalı.');
    const g = Number(grace);
    if (!Number.isInteger(g) || g < 0 || g > 60) return setProblem('Tolerans 0 ile 60 dakika arasında olmalı.');
    save.mutate({ businessId: data.businessId, weights: parsed, graceMinutes: g, staffCanSee }, { onSuccess: onClose });
  }

  const total = HR_METRIC_ORDER.reduce((a, m) => a + (Number(weights[m]) || 0), 0);

  return (
    <>
      <DialogContent>
        <ErrorAlert error={save.error} />
        {problem && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {problem}
          </Alert>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Ağırlıklar birbirine oranla değerlendirilir (toplam {total}). Verisi olmayan ölçüt hesaba katılmaz.
        </Typography>
        <Stack spacing={1.5}>
          {HR_METRIC_ORDER.map((m) => (
            <TextField
              key={m}
              size="small"
              type="number"
              label={data.metricLabels[m]}
              value={weights[m]}
              disabled={!data.canEdit}
              onChange={(e) => setWeights({ ...weights, [m]: e.target.value })}
              helperText={`Varsayılan ${data.defaults[m]}`}
              slotProps={{ htmlInput: { min: 0, max: 100 } }}
            />
          ))}
          <TextField
            size="small"
            type="number"
            label="Geç kalma toleransı (dakika)"
            value={grace}
            disabled={!data.canEdit}
            onChange={(e) => setGrace(e.target.value)}
            slotProps={{ htmlInput: { min: 0, max: 60 } }}
          />
          <FormControlLabel
            control={<Switch checked={staffCanSee} disabled={!data.canEdit} onChange={(e) => setStaffCanSee(e.target.checked)} />}
            label="Çalışanlar kendi karnesini görsün"
          />
        </Stack>
        {data.updatedAt && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            Son değişiklik: {data.updatedByName ?? 'bilinmiyor'}
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button
          onClick={() => {
            setWeights(Object.fromEntries(HR_METRIC_ORDER.map((m) => [m, String(data.defaults[m])])));
            setGrace('5');
          }}
          disabled={!data.canEdit}
        >
          Varsayılana dön
        </Button>
        <Button onClick={onClose}>Vazgeç</Button>
        {data.canEdit && (
          <Button variant="contained" onClick={submit} disabled={save.isPending}>
            Kaydet
          </Button>
        )}
      </DialogActions>
    </>
  );
}
