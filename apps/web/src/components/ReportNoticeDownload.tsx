/** Rapor hazır bildiriminde, sayfadan ayrılmadan indirme düğmesi. Yalnız açık hesabın dosyasında çıkar. */
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { Box, Button } from '@mui/material';
import { useMutation } from '@tanstack/react-query';

import type { NotificationItem } from '../api/types';
import { t } from '../i18n';
import { saveBlob } from '../lib/download';
import { useSession } from '../lib/session';
import { ErrorAlert } from './common';
import { notificationTarget } from './NotificationBell';

export function ReportNoticeDownload({ n, onDone }: { n: NotificationItem; onDone(): void }) {
  const { api, accountId } = useSession();
  // Adresi doğrulayan tek yer bildirimin hedefidir: bozuk kimlikte düğme çıkmaz.
  const target = n.kind === 'REPORT_FILE_READY' ? notificationTarget(n, 'panel') : null;
  const q = new URLSearchParams(target?.split('?')[1]);
  const id = q.get('dosya');
  const owner = q.get('hesap');
  const get = useMutation({
    mutationFn: () => api.download(`/report-files/${id}/download`, t('Rapor')),
    onSuccess: (out) => {
      saveBlob(out.blob, out.filename);
      onDone();
    },
  });
  if (!id || (owner && owner !== accountId)) return null;
  return (
    <Box>
      <Button size="small" startIcon={<DownloadIcon />} sx={{ minHeight: 44 }} disabled={get.isPending} aria-label={t('Dosyayı indir: {title}', { title: n.title })} onClick={() => get.mutate()}>
        {get.isPending ? t('İndiriliyor…') : t('İndir')}
      </Button>
      <ErrorAlert error={get.error} />
    </Box>
  );
}
