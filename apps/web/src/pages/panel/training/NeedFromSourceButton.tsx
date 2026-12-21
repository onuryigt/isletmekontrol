/**
 * Denetim ya da şikâyet kaydından eğitim ihtiyacı açma düğmesi (kapanış
 * turu, k-egitim). Yalnız PERSONNEL_MANAGE yetkisi olana görünür; kayıttan
 * daha önce açılmış ihtiyaç varsa sayısını gösterir.
 */
import SchoolIcon from '@mui/icons-material/SchoolOutlined';
import { Button } from '@mui/material';
import { useState } from 'react';

import { can } from '../../../lib/permissions';
import { useAccess } from '../../../lib/session';
import { type NeedSource, useTrainingNeeds } from '../../../lib/trainingSessions';
import { NeedDialog } from './NeedsTab';
import { t } from '../../../i18n';

export function NeedFromSourceButton({ sourceType, sourceId, label }: { sourceType: NeedSource; sourceId: string; label?: string }) {
  const { data: access } = useAccess();
  const allowed = can(access, 'PERSONNEL_MANAGE');
  const existing = useTrainingNeeds({ sourceId }, allowed);
  const [open, setOpen] = useState(false);
  if (!allowed) return null;
  const n = existing.data?.items.length ?? 0;
  return (
    <>
      <Button size="small" variant="outlined" startIcon={<SchoolIcon />} onClick={() => setOpen(true)}>
        {n ? t('Eğitim ihtiyacı ({n})', { n }) : t('Eğitim ihtiyacı aç')}
      </Button>
      {open && <NeedDialog source={{ type: sourceType, id: sourceId, label }} onClose={() => setOpen(false)} />}
    </>
  );
}
