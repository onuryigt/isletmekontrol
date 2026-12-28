/** E-postayla gönderilen dosyalar ve kişiye gelen raporlar (`docs/sozlesme/rapor-aboneligi.md`). */
import DownloadIcon from '@mui/icons-material/Download';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import { Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { t } from '../../../i18n';
import { saveBlob } from '../../../lib/download';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { type DeliveryFile, fmtBytes, useReceivedReports } from '../../../lib/reportDelivery';
import { useSession } from '../../../lib/session';

export function periodRange(from: string | null, to: string | null): string | null {
  if (!from) return null;
  return !to || from === to ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`;
}

/** İndirme düğmeleri. Kişi içeriği artık göremiyorsa düğme kapalıdır, nedeni yanında yazar. */
export function DeliveryFiles({ files }: { files: DeliveryFile[] }) {
  const { api } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Hesap değişirken biten indirme kaydedilmez.
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  if (!files.length) return null;
  async function download(f: DeliveryFile) {
    setBusy(f.id);
    setError(null);
    try {
      const out = await api.download(`/report-deliveries/files/${f.id}/download`, f.fileName);
      if (active.current) saveBlob(out.blob, out.filename);
    } catch (e) {
      if (active.current) setError(e);
    } finally {
      if (active.current) setBusy(null);
    }
  }
  return (
    <Box sx={{ flexBasis: '100%', minWidth: 0 }}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        {files.map((f) => (
          <Button
            key={f.id}
            size="small"
            variant="outlined"
            startIcon={<DownloadIcon />}
            disabled={!f.downloadable || busy !== null}
            onClick={() => void download(f)}
            aria-label={t('{title} dosyasını indir', { title: f.fileName })}
            sx={{ maxWidth: '100%', textAlign: 'start', overflowWrap: 'anywhere' }}
          >
            {busy === f.id ? t('İniyor') : `${f.fileName} · ${fmtBytes(f.sizeBytes)}`}
          </Button>
        ))}
      </Stack>
      {files.some((f) => !f.downloadable) && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {t('Kapalı dosyalar, artık görme izniniz olmayan bilgiler içeriyor.')}
        </Typography>
      )}
      <ErrorAlert error={error} />
    </Box>
  );
}

/** Kişiye gelen rapor dosyaları. Satış izni istemez: yalnız stok bölümü alan kişi de açar. */
export function ReceivedReportsPage() {
  const received = useReceivedReports();
  const data = received.data;
  return (
    <Box>
      <PageHeader title={t('Bana gelen raporlar')} subtitle={t('Alıcı olduğunuz aboneliklerin gönderilen dosyaları.')} />
      <ErrorAlert error={received.error} onRetry={() => void received.refetch()} />
      {received.isLoading && <Loading label={t('Gelen raporlar yükleniyor')} />}
      {data && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('Size e-postayla gönderilen dosyalar {gun} gün saklanır, sonra kendiliğinden silinir.', { gun: data.ttlDays })}
        </Typography>
      )}
      {data && data.items.length === 0 && <EmptyState icon={<MailOutlineIcon />} title={t('Size gelen rapor dosyası yok')} text={t('Alıcı olduğunuz bir abonelik gönderildiğinde dosyaları burada görünür.')} />}
      {data && data.items.length > 0 && (
        <Stack data-tour="e-rapor-gelen-liste" spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={t('Bana gelen raporlar')}>
          {data.items.map((d) => (
            <Paper key={d.id} component="li" variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{d.name}</Typography>
                {d.isTest && <Chip size="small" variant="outlined" label={t('Deneme')} />}
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {[periodRange(d.periodFrom, d.periodTo), t('Gönderildi: {zaman}', { zaman: fmtDateTime(d.createdAt) })].filter(Boolean).join(' · ')}
              </Typography>
              <DeliveryFiles files={d.files} />
            </Paper>
          ))}
        </Stack>
      )}
    </Box>
  );
}
