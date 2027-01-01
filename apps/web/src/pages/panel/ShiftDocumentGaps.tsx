/**
 * Vardiya haftasının üstünde: çalışacağı gün zorunlu belgesi (hijyen gibi)
 * dolmuş ya da hiç olmayan kişiler. Planı engellemez; kişinin belgelerine götürür.
 */
import { Alert, Box, Button, Link } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { t as translate } from '../../i18n';
import { fmtDate, fmtLongDay } from '../../lib/format';
import { useDocumentShiftGaps } from '../../lib/personnel';

const SHOWN = 5;

export function ShiftDocumentGaps({ branchId, weekStart }: { branchId: string; weekStart: string }) {
  const rows = useDocumentShiftGaps(branchId, weekStart).data?.rows ?? [];
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const people = new Set(rows.map((r) => r.membershipId)).size;
  return (
    <Alert severity="warning" sx={{ mb: 2, '@media print': { display: 'none' } }}>
      {people === 1 ? translate('Bu hafta 1 kişi zorunlu belgesi geçerli olmadan çalışacak.') : translate('Bu hafta {n} kişi zorunlu belgesi geçerli olmadan çalışacak.', { n: people })}
      <Box component="ul" aria-label={translate('Belgesi geçerli olmayanlar')} sx={{ listStyle: 'none', p: 0, m: 0, mt: 0.5 }}>
        {(all ? rows : rows.slice(0, SHOWN)).map((r) => (
          <Box component="li" key={`${r.membershipId}-${r.typeId}`} sx={{ py: 0.5, overflowWrap: 'anywhere' }}>
            <Link component={RouterLink} to={`/panel/kisiler/${r.membershipId}?sekme=belgeler`} color="inherit" sx={{ fontWeight: 600, display: 'flex', width: 'fit-content', alignItems: 'center', minHeight: { xs: 44, md: 24 } }}>
              <bdi>{r.personName}</bdi>
            </Link>
            {r.expiresOn
              ? translate('{belge} son günü {tarih}; belgesiz ilk vardiyası {gun}', { belge: r.typeName, tarih: fmtDate(r.expiresOn), gun: fmtLongDay(new Date(`${r.days[0]}T12:00:00`)) })
              : translate('{belge} kayıtlı değil; ilk vardiyası {gun}', { belge: r.typeName, gun: fmtLongDay(new Date(`${r.days[0]}T12:00:00`)) })}
          </Box>
        ))}
      </Box>
      {rows.length > SHOWN && (
        <Button color="inherit" size="small" onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: { xs: 44, md: 32 } }}>
          {all ? translate('Daha az göster') : translate('{n} satır daha', { n: rows.length - SHOWN })}
        </Button>
      )}
    </Alert>
  );
}
