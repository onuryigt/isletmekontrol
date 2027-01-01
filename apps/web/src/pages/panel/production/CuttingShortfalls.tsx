/**
 * Parçalamada olağandan çok fire: alıştığından çok fire veren kayıtlar ve aynı
 * işi öteki şubelerden sürekli çok fireyle yapan şubeler (docs/sozlesme/parcalama.md).
 * Söylenecek bir şey yoksa ve eski sunucuda görünmez.
 */
import { Alert, Box, Button, Link, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtDate, fmtMoney, fmtPct } from '../../../lib/format';
import { type CuttingShortfall, useCuttingShortfalls } from '../../../lib/production';
import { fmtQty } from '../../../lib/stock';

const touch = { minHeight: 44 };
/** Açılmadan gösterilen kayıt. */
const FIRST = 3;

function extraText(x: { extra: number; unit: string; amount: number | null }): string {
  const miktar = `${fmtQty(x.extra)} ${x.unit}`;
  return x.amount === null ? t('{miktar} fazla fire.', { miktar }) : t('{miktar} fazla fire, {tutar}.', { miktar, tutar: fmtMoney(x.amount) });
}

function CutLine({ i, many, onOpen }: { i: CuttingShortfall; many: boolean; onOpen(id: string): void }) {
  return (
    <Box component="li" sx={{ py: 0.5, overflowWrap: 'anywhere' }}>
      <Link component="button" type="button" color="inherit" onClick={() => onOpen(i.id)} aria-label={t('Parçalama #{no} ayrıntısı', { no: i.no })} sx={{ textAlign: 'start', minHeight: 44, fontWeight: 600 }}>
        #{i.no} · <bdi>{i.product.name}</bdi> · {fmtDate(i.day)}{many && <> · <bdi>{i.branch.name}</bdi></>}
      </Link>
      <Typography variant="body2">
        {t('Fire {oran}, genelde {genelde}.', { oran: fmtPct(i.wastePercent), genelde: fmtPct(i.usualPercent) })} {extraText(i)}{' '}
        {i.piece && t('En çok eksik çıkan: {parca} {miktar}.', { parca: i.piece.product.name, miktar: `${fmtQty(i.piece.missing)} ${i.unit}` })}{' '}
        {i.createdByName && t('Kaydeden: {kisi}.', { kisi: i.createdByName })}
      </Typography>
    </Box>
  );
}

export function CuttingShortfalls({ filter, onOpen }: { filter: Parameters<typeof useCuttingShortfalls>[0]; onOpen(id: string): void }) {
  const [all, setAll] = useState(false);
  const q = useCuttingShortfalls(filter);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  if (!d?.items || (!d.items.length && !d.branches.length)) return null;
  const range = { bas: fmtDate(d.from), bit: fmtDate(d.to) };
  const many = !filter.branchId;
  return (
    <Box component="section" aria-label={t('Olağandan çok fire')} sx={{ mb: 2 }}>
    <Alert severity="warning" sx={{ '& .MuiAlert-message': { minWidth: 0, flex: 1 } }}>
      {d.items.length > 0 && (
        <>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {d.count === 1 ? t('{bas} ile {bit} arasında 1 parçalama olağandan çok fire verdi.', range) : t('{bas} ile {bit} arasında {n} parçalama olağandan çok fire verdi.', { ...range, n: d.count })}{' '}
            {d.count > 1 && d.amount !== null && t('Toplam {tutar}.', { tutar: fmtMoney(d.amount) })}
          </Typography>
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>{(all ? d.items : d.items.slice(0, FIRST)).map((i) => <CutLine key={i.id} i={i} many={many} onOpen={onOpen} />)}</Box>
          {d.items.length > FIRST && <Button color="inherit" onClick={() => setAll(!all)} aria-expanded={all} sx={{ ...touch, ml: -1 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: d.items.length })}</Button>}
        </>
      )}
      {d.branches.length > 0 && (
        <Box component="ul" aria-label={t('Öteki şubelerden çok fire veren şubeler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {d.branches.map((b) => (
            <Box component="li" key={`${b.branch.id}|${b.product.id}`} sx={{ py: 0.5, overflowWrap: 'anywhere' }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}><bdi>{b.branch.name}</bdi> · <bdi>{b.product.name}</bdi></Typography>
              <Typography variant="body2">{t('Genelde {oran} fire veriyor, öteki şubelerde {genelde}.', { oran: fmtPct(b.wastePercent), genelde: fmtPct(b.othersPercent) })}</Typography>
              <Typography variant="body2">{t('Bu aralıkta {n} kayıt:', { n: b.cuttings })} {extraText(b)}</Typography>
            </Box>
          ))}
        </Box>
      )}
      <Typography variant="body2" sx={{ mt: 0.5 }}>{t('Aynı parçaların çıktığı kayıtlar kıyaslanır. Tartıyı, kesimi ve gelen malı kontrol edin.')}</Typography>
    </Alert>
    </Box>
  );
}
