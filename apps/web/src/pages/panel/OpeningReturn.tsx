import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { Button } from '@mui/material';
import { Link, useLocation } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { t } from '../../i18n';
import { isOwner } from '../../lib/permissions';
import { useAccess, useSession } from '../../lib/session';

// Yalnızca panel içi geçiş. Adres kopyalanınca açılış tercihi başka birine taşınmaz.
// Geçiş bilgisi yetki vermez. Hedef sayfa şubeyi kendi güncel listesinde doğrular.
export function openingOrigin(access: MyAccess, businessId?: string, branchId?: string) {
  if (!businessId || !branchId) return undefined;
  return { opening: { accountId: access.account.id, membershipId: access.membershipId, businessId, branchId } };
}

export type OpeningOrigin = ReturnType<typeof openingOrigin>;

export function useOpeningOrigin(): OpeningOrigin {
  const { state } = useLocation();
  const { accountId, view } = useSession();
  const { data: access } = useAccess();
  const source = state?.opening;
  if (!source || !accountId || view || !access || !isOwner(access) ||
      !['ACTIVE', 'TRIAL'].includes(access.account.status) ||
      source.accountId !== accountId || accountId !== access.account.id || source.membershipId !== access.membershipId ||
      typeof source.businessId !== 'string' || typeof source.branchId !== 'string') return undefined;
  return openingOrigin(access, source.businessId, source.branchId);
}

export function OpeningReturn({ origin }: { origin: OpeningOrigin }) {
  if (!origin) return null;
  return <Button component={Link} to="/panel?kurulum=1" replace startIcon={<ArrowBackIcon />} sx={{ minHeight: 44, mb: 1 }}>
    {t('Kurulum rehberine dön')}
  </Button>;
}
