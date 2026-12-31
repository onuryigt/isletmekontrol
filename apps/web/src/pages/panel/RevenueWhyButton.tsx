/** Ciro farkının yanındaki "Neden?" düğmesi; pencere ancak basınca yüklenir. */
import { Button, type SxProps, type Theme } from '@mui/material';
import { lazy, Suspense, useState } from 'react';

import { t as translate } from '../../i18n';
import type { RevenueWhyScope, WhyCompare } from '../../lib/revenueWhy';

const RevenueWhyDialog = lazy(() => import('./RevenueWhyDialog').then((m) => ({ default: m.RevenueWhyDialog })));

export function RevenueWhyButton({ scope, compare, label, sx }: { scope: RevenueWhyScope; compare: WhyCompare; label?: string; sx?: SxProps<Theme> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="small" onClick={() => setOpen(true)} aria-label={translate('Ciro neden değişti?')} sx={[{ minHeight: 44 }, ...(Array.isArray(sx) ? sx : [sx])]}>{label ?? translate('Neden?')}</Button>
      {open && <Suspense fallback={null}><RevenueWhyDialog scope={scope} compare={compare} onClose={() => setOpen(false)} /></Suspense>}
    </>
  );
}
