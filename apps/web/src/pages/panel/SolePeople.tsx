/**
 * Yedeği olmayan işler: hep aynı kişinin yaptığı istasyon, açılış ve kapanış.
 * O kişinin yaklaşan izni varsa açık gelir, yoksa tek satırdır. Planı değiştirmez.
 */
import { Alert, Box, Button, Typography } from '@mui/material';
import { useState } from 'react';

import { t } from '../../i18n';
import { fmtDate } from '../../lib/format';
import { type SoleJob, useSolePeople } from '../../lib/solePeople';

const jobName = (j: SoleJob) => (j.kind === 'OPEN' ? t('Şubeyi açma') : j.kind === 'CLOSE' ? t('Şubeyi kapatma') : t('{istasyon} istasyonu', { istasyon: j.station?.name ?? '' }));

function Job({ j }: { j: SoleJob }) {
  const range = j.leave && { bas: fmtDate(j.leave.from), bit: fmtDate(j.leave.to) };
  return (
    <Box component="li" sx={{ py: 0.5, overflowWrap: 'anywhere' }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{jobName(j)} · <bdi>{j.person.name}</bdi></Typography>
      <Typography variant="body2">
        {range && <b>{range.bas === range.bit ? (j.leave!.pending ? t('{gun} için izin istedi.', { gun: range.bas }) : t('{gun} günü izinli.', { gun: range.bas })) : j.leave!.pending ? t('{bas} ile {bit} arası için izin istedi.', range) : t('{bas} ile {bit} arasında izinli.', range)} </b>}
        {j.leave?.covered && <>{t('O günlere başka biri yazılmış.')} </>}
        {t('Son sekiz haftada bakılan {n} günün {k} gününde bu işteydi.', { n: j.days, k: j.personDays })}{' '}
        {j.backup ? t('Bu işi yapmış öteki kişi: {kisi} ({n} gün).', { kisi: j.backup.name, n: j.backup.days }) : t('Bu işi başka yapan olmadı.')}
      </Typography>
    </Box>
  );
}

export function SolePeople({ branchId }: { branchId: string }) {
  const [all, setAll] = useState(false);
  const items = useSolePeople(branchId).data?.items ?? [];
  if (!items.length) return null;
  const urgent = items.filter((j) => j.leave && !j.leave.covered);
  const shown = all ? items : urgent;
  return (
    <Alert severity={urgent.length ? 'warning' : 'info'} sx={{ mb: 2, '@media print': { display: 'none' }, '& .MuiAlert-message': { minWidth: 0, flex: 1 } }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {urgent.length ? t('İşi hep kendisi yapan biri yakında izinli olabilir. Yerine kim bakacak?') : t('Hep aynı kişinin yaptığı işler var: {isler}.', { isler: items.map(jobName).join(', ') })}
      </Typography>
      {shown.length > 0 && <Box component="ul" aria-label={t('Yedeği olmayan işler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>{shown.map((j) => <Job key={`${j.kind}-${j.station?.id ?? ''}`} j={j} />)}</Box>}
      {all && <Typography variant="body2" sx={{ mt: 0.5 }}>{t('O kişi gelmezse iş aksamasın diye birkaç vardiyada yanına başka birini yazın.')}</Typography>}
      {(all || urgent.length < items.length) && (
        <Button color="inherit" onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44, ml: -1 }}>{all ? t('Daha az göster') : t('Ayrıntıyı göster')}</Button>
      )}
    </Alert>
  );
}
