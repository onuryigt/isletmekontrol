/**
 * Rapor sayfasındaki "Arka planda hazırla" düğmesi: anında indirmenin
 * yanında durur; büyük raporu sıraya alır, hazır olunca "Rapor dosyaları"
 * sayfasından indirilir. Ekrandaki süzgeçler aynen gönderilir.
 */
import ScheduleSendIcon from '@mui/icons-material/ScheduleSend';
import { Alert, Button, Link, Menu, MenuItem, Snackbar } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { errorText } from '../../../components/common';
import { useAccountMutation } from '../../../lib/queries';
import { REPORT_DELIVERY_PATH, REPORT_FILES_KEY, type ReportFormat } from '../../../lib/reportDelivery';
import { t } from '../../../i18n';

export function BackgroundExportButton({ slug, qs, formats, disabled }: { slug: string; qs: string; formats?: ReportFormat[]; disabled?: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [done, setDone] = useState<{ ok: boolean; text: string } | null>(null);
  const create = useAccountMutation(
    (api, format: ReportFormat) => {
      const params = Object.fromEntries([...new URLSearchParams(qs).entries()].filter(([k]) => k !== 'limit' && k !== 'offset'));
      return api.post('/report-files', { slug, format, params });
    },
    [REPORT_FILES_KEY],
  );
  const run = (format: ReportFormat) => {
    setAnchor(null);
    create.mutate(format, {
      onSuccess: () => setDone({ ok: true, text: t('Dosya sıraya alındı. Hazır olunca Rapor dosyaları sayfasından indirebilirsiniz.') }),
      onError: (e) => setDone({ ok: false, text: errorText(e) }),
    });
  };
  return (
    <>
      <Button
        size="small"
        startIcon={<ScheduleSendIcon />}
        disabled={disabled || create.isPending}
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
      >
        {create.isPending ? t('Sıraya alınıyor') : t('Arka planda hazırla')}
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        <MenuItem onClick={() => run('xlsx')}>{t('Excel dosyası hazırla')}</MenuItem>
        <MenuItem onClick={() => run('csv')}>{t('CSV dosyası hazırla')}</MenuItem>
        {formats?.includes('pdf') && <MenuItem onClick={() => run('pdf')}>{t('PDF dosyası hazırla')}</MenuItem>}
      </Menu>
      <Snackbar open={!!done} autoHideDuration={8000} onClose={() => setDone(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert
          severity={done?.ok ? 'success' : 'error'}
          onClose={() => setDone(null)}
          action={
            done?.ok ? (
              <Link component={RouterLink} to={REPORT_DELIVERY_PATH} color="inherit" sx={{ fontWeight: 600, alignSelf: 'center', mr: 1 }}>
                {t('Dosyalara git')}
              </Link>
            ) : undefined
          }
        >
          {done?.text}
        </Alert>
      </Snackbar>
    </>
  );
}
