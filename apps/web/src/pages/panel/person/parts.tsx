/** Personel kartı sekmelerinin ortak küçük parçaları. */
import LockIcon from '@mui/icons-material/LockOutlined';
import { Alert, Box, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { PersonCard } from '../../../api/types';
export { Fact, FactGrid } from '../../../components/personnel/Fact';
import { addDays, startOfWeek } from '../../../lib/format';
import { MODULE_LABEL, type ModuleKey, MODULES_PATH } from '../../../lib/modules';
import { t, tx } from '../../../i18n';

/** Sekmelere verilen bağlam: kişinin kimliği ve kart yanıtı (haklar dahil). */
export interface PersonTabProps {
  id: string;
  card: PersonCard;
  /** Başka bir sekmeye geçer (ör. genel görünümden belgelere). */
  goTo(slug: string): void;
}

/** Modülü kapalı sekme: var olan "modül kapalı" anlatımıyla aynı. */
export function LockedTab({ module, canManage }: { module?: string; canManage: boolean }) {
  const label = MODULE_LABEL[module as ModuleKey] ? t(MODULE_LABEL[module as ModuleKey]) : t('Bu');
  return (
    <Box sx={{ maxWidth: 560 }}>
      <Alert
        severity="info"
        icon={<LockIcon fontSize="inherit" />}
        action={
          canManage && (
            <Button color="inherit" size="small" component={RouterLink} to={MODULES_PATH}>
              {t('Modüller')}
            </Button>
          )
        }
      >
        {t('{modul} modülü bu hesapta kapalı.', { modul: label })}{' '}{canManage ? t('Ayarlar > Modüller sayfasından açabilirsiniz.') : t('Açılması için hesap sahibiyle görüşün.')}
      </Alert>
    </Box>
  );
}

export type RangeKey = 'week' | 'next4' | 'last4' | 'last12';
export const RANGE_LABEL: Record<RangeKey, string> = {
  week: tx('Bu hafta'),
  next4: tx('Önümüzdeki 4 hafta'),
  last4: tx('Son 4 hafta'),
  last12: tx('Son 12 hafta'),
};

/** Seçilen aralığın başı ve sonu (bitiş hariç), yerel gece yarısından. */
export function rangeOf(key: RangeKey, now = new Date()): { from: string; to: string } {
  const monday = startOfWeek(now);
  const tomorrow = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), 1);
  if (key === 'week') return { from: monday.toISOString(), to: addDays(monday, 7).toISOString() };
  if (key === 'next4') return { from: monday.toISOString(), to: addDays(monday, 28).toISOString() };
  if (key === 'last4') return { from: addDays(tomorrow, -28).toISOString(), to: tomorrow.toISOString() };
  return { from: addDays(tomorrow, -84).toISOString(), to: tomorrow.toISOString() };
}

export function RangeSelect({ value, onChange, options }: { value: RangeKey; onChange(v: RangeKey): void; options: RangeKey[] }) {
  return (
    <TextField select label={t('Dönem')} value={value} onChange={(e) => onChange(e.target.value as RangeKey)} sx={{ minWidth: 220 }}>
      {options.map((k) => (
        <MenuItem key={k} value={k}>
          {t(RANGE_LABEL[k])}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Tablo üstündeki süzgeç ve özet satırı. */
export function TabToolbar({ children, summary }: { children?: ReactNode; summary?: ReactNode }) {
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
      {children}
      <Box sx={{ flex: 1 }} />
      {summary && (
        <Typography variant="body2" color="text.secondary">
          {summary}
        </Typography>
      )}
    </Stack>
  );
}
