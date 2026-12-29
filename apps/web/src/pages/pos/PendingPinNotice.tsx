import { Box, Button } from '@mui/material';
import { useDs } from '../../design/ds';
import { useOfflineOptional } from './offline/OfflineContext';
import { useLanguage } from './terminalLanguage';

type VisibleStaff = readonly { membershipId: string; name: string }[];

export function PendingPinNotice({ staff }: { staff?: VisibleStaff }) {
  const off = useOfflineOptional();
  const { t } = useLanguage();
  const ds = useDs();
  if (!off?.pending || (!staff && !off.auth.length)) return null;

  // Kilitliyken yalnız giriş listesinde görünen adları göster, işlem ayrıntılarını açma.
  return <Box sx={{ flex: '1 1 100%', minWidth: 0, display: 'flex', alignItems: 'center',
    bgcolor: ds.warnSoft, color: ds.warn, px: 1, gap: 1, borderRadius: '8px' }}>
    <Box role="status" aria-live="polite" aria-atomic="true" sx={{ flex: 1, minWidth: 0, py: 0.5,
      maxHeight: '6em', overflowY: 'auto', overflowWrap: 'anywhere', fontSize: 14, fontWeight: 600 }}>
      {staff && <div>{t(`Kuyrukta ${off.pending} işlem`, 'Queued: {n}').replace('{n}', String(off.pending))}</div>}
      {off.auth.map(({ membershipId, staffName, count, qrOnly }) => {
        const name = staff ? staff.find(s => s.membershipId === membershipId)?.name : staffName;
        return <div key={membershipId}>{name && <><bdi>{name}</bdi>: </>}
          {qrOnly ? t('Telefonla giriş', 'Sign in by phone') + ' · ' + t('Bekleyen işlem', 'Pending operations') + ' ' + count
            : t(`${count} işlem PIN bekliyor`, 'Awaiting PIN: {n}').replace('{n}', String(count))}
        </div>;
      })}
    </Box>
    {!staff && <Button color="inherit" aria-haspopup="dialog" onClick={off.openPanel} sx={{ minHeight: 44 }}>
      {t('Ayrıntılar', 'Details')}
    </Button>}
  </Box>;
}
