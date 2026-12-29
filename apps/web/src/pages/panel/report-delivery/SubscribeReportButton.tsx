/** Rapor sayfasındaki "Düzenli gönder": ekrandaki süzgeç ve sütunlarla abonelik penceresini açar. */
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import { Alert, Button, Link, Snackbar } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { t } from '../../../i18n';
import { REPORT_DELIVERY_PATH, savedReportParams } from '../../../lib/reportDelivery';
import { SubscriptionDialog } from './SubscriptionDialog';

export function SubscribeReportButton({ slug, title, qs }: { slug: string; title: string; qs: string }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const params = Object.fromEntries(new URLSearchParams(qs));
  return (
    <>
      <Button size="small" startIcon={<MailOutlineIcon />} onClick={() => setOpen(true)} aria-haspopup="dialog">
        {t('Düzenli gönder')}
      </Button>
      {open && (
        <SubscriptionDialog
          initial={null}
          preset={{
            name: title.slice(0, 80),
            sections: [],
            // Şube seçiliyse sunucu işletmeyi ayrıca saklamaz.
            businessId: params.branchId ? null : (params.businessId ?? null),
            branchId: params.branchId ?? null,
            report: { slug, format: 'xlsx', params: savedReportParams(slug, params) },
          }}
          onSaved={() => setSaved(true)}
          onClose={() => setOpen(false)}
        />
      )}
      <Snackbar open={saved} autoHideDuration={8000} onClose={() => setSaved(false)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert
          severity="success"
          onClose={() => setSaved(false)}
          action={
            <Link component={RouterLink} to={`${REPORT_DELIVERY_PATH}?sekme=abonelikler`} color="inherit" sx={{ fontWeight: 600, alignSelf: 'center', mr: 1 }}>
              {t('Aboneliklere git')}
            </Link>
          }
        >
          {t('Rapor aboneliği kuruldu.')}
        </Alert>
      </Snackbar>
    </>
  );
}
