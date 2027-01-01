/**
 * Girilmesi unutulan düzenli alış faturaları: her ay ya da her hafta fatura kesen
 * tedarikçinin bu dönemki faturası yoksa, ne kadar beklendiği ve nereden girileceği
 * (docs/sozlesme/girilmeyen-fatura.md). Söylenecek bir şey yoksa ya da sunucu eskiyse görünmez.
 */
import { Alert, Button, Card, Link, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { EBELGE_PATHS } from '../../../lib/ebelge';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { type MissingInvoice, partyPath, useDecideMissing, useMissingInvoices } from '../../../lib/ledger';
import { NUM } from './ledgerCommon';

/** İlk bakışta gösterilen satır sayısı. */
const FIRST = 3;
const touch = { minHeight: 44 };
const pair = (x: { branchId: string; partyId: string }) => `${x.branchId}|${x.partyId}`;

function rhythm(m: MissingInvoice) {
  const gun = fmtDate(m.lastDay);
  if (m.everyDays >= 28 && m.everyDays <= 32) return t('Her ay fatura kesiyor; son fatura {gun}.', { gun });
  if (m.everyDays >= 6 && m.everyDays <= 8) return t('Her hafta fatura kesiyor; son fatura {gun}.', { gun });
  return t('Genelde {n} günde bir fatura kesiyor; son fatura {gun}.', { n: m.everyDays, gun });
}

interface RowProps {
  m: MissingInvoice;
  branch: boolean;
  busy: boolean;
  onEnter(m: MissingInvoice): void;
  onDecide(m: MissingInvoice, decision: 'SKIP' | 'STOP'): void;
}

function Row({ m, branch, busy, onEnter, onDecide }: RowProps) {
  const small = m.smallExpenses ?? (m.smallExpense ? [m.smallExpense] : []);
  return (
    <Stack component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" sx={{ columnGap: 1 }}>
        <Link component={RouterLink} to={partyPath(m.partyId)} sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', minHeight: 44, overflowWrap: 'anywhere' }}>
          <bdi>{m.name}</bdi>
        </Link>
        <Typography component="span" fontWeight={600} sx={NUM}>{t('yaklaşık {tutar}', { tutar: fmtMoney(m.amount) })}</Typography>
        {branch && <Typography component="span" variant="body2" color="text.secondary"><bdi>{m.branchName}</bdi></Typography>}
      </Stack>
      <Typography variant="body2">{rhythm(m)}{m.expenseDay && ` ${t('{gun} gününde gider olarak yazılmış, o dönem eksik sayılmadı.', { gun: fmtDate(m.expenseDay) })}`}</Typography>
      <Typography variant="body2" color="text.secondary">
        {m.missed > 1 ? t('{gun} gününden beri {n} fatura eksik.', { gun: fmtDate(m.expectedDay), n: m.missed }) : t('{gun} civarında bekleniyordu.', { gun: fmtDate(m.expectedDay) })}
        {m.deliveries > 0 && ` ${t('Son faturadan sonra {n} gün mal geldi.', { n: m.deliveries })}`}
      </Typography>
      {small.slice(0, FIRST).map((e) => (
        <Typography key={`${e.day}-${e.amount}`} variant="body2">{t('{gun} gününde {tutar} gider yazılmış. Bu dönemin faturası oysa yeniden girmeyin.', { gun: fmtDate(e.day), tutar: fmtMoney(e.amount) })}</Typography>
      ))}
      {small.length > FIRST && <Typography variant="body2" color="text.secondary">{t('ve {n} küçük gider daha yazılmış.', { n: small.length - FIRST })}</Typography>}
      {m.inbox && (
        <Typography variant="body2">{t('{gun} tarihli, {tutar} tutarındaki e-faturası gelen kutusunda aktarılmayı bekliyor.', { gun: fmtDate(m.inbox.day), tutar: fmtMoney(m.inbox.amount, m.inbox.currency) })}{m.inbox.shared && ` ${t('Bu tedarikçi başka şubenize de fatura kesiyor; hangi şubenin olduğuna bakın.')}`}</Typography>
      )}
      <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ ml: -1 }}>
        {m.inbox && (
          <Button component={RouterLink} to={`${EBELGE_PATHS.incoming}?belge=${m.inbox.id}`} sx={touch} aria-label={t('{ad}: bekleyen e-faturayı aç', { ad: m.name })}>{t('E-faturayı aç')}</Button>
        )}
        {(!m.inbox || m.inbox.shared) && m.canCreate && (
          <Button onClick={() => onEnter(m)} sx={touch} aria-label={t('{ad}: faturasını gir', { ad: m.name })}>{t('Faturayı gir')}</Button>
        )}
        {(!m.inbox || m.inbox.shared) && m.phone && (
          <Button href={`tel:${m.phone.replace(/[^\d+]/g, '')}`} sx={touch} aria-label={t('{kisi} kişisini ara', { kisi: m.name })}>{t('Telefonla ara')}</Button>
        )}
        {m.canDecide && (
          <>
            <Button color="inherit" disabled={busy} onClick={() => onDecide(m, 'SKIP')} sx={touch} aria-label={t('{ad}: bu dönem gelmeyecek', { ad: m.name })}>{t('Bu dönem gelmeyecek')}</Button>
            <Button color="inherit" disabled={busy} onClick={() => onDecide(m, 'STOP')} sx={touch} aria-label={t('{ad}: artık beklenmiyor', { ad: m.name })}>{t('Artık beklenmiyor')}</Button>
          </>
        )}
      </Stack>
    </Stack>
  );
}

export function MissingInvoices({ branchId, onEnter }: { branchId: string; onEnter(m: MissingInvoice): void }) {
  const list = useMissingInvoices(branchId);
  const d = list.data;
  const decide = useDecideMissing();
  const [all, setAll] = useState(false);
  const [showStopped, setShowStopped] = useState(false);
  const [done, setDone] = useState<{ m: MissingInvoice; decision: 'SKIP' | 'STOP' } | null>(null);
  if (!d?.items) return null;
  const stopped = d.stopped ?? [];
  if (!d.items.length && !stopped.length && !done) return null;
  // Karar tutmadıysa satır eskimiştir: liste kendiliğinden yenilenir.
  const save = (m: MissingInvoice, decision: 'SKIP' | 'STOP') => {
    setDone(null);
    decide.mutate({ branchId: m.branchId, partyId: m.partyId, decision, expectedDay: m.expectedDay }, { onSuccess: () => setDone({ m, decision }), onError: () => void list.refetch() });
  };
  const back = (x: { branchId: string; partyId: string }) => decide.mutate({ branchId: x.branchId, partyId: x.partyId, decision: 'EXPECT' }, { onSuccess: () => setDone(null) });
  const many = new Set([...d.items, ...stopped].map((x) => x.branchId)).size > 1;
  return (
    <Card component="section" aria-label={t('Girilmemiş düzenli faturalar')} sx={{ p: 2, mb: 2 }}>
      {d.items.length > 0 && (
        <>
          <Typography variant="subtitle1" component="h2">{t('Düzenli gelen {n} tedarikçinin faturası girilmemiş', { n: d.items.length })}</Typography>
          <Typography variant="body2" color="text.secondary">
            {t('Girilmeyen fatura gideri az, kârı fazla gösterir. Tahmini eksik toplam {tutar}; tutar önceki faturalara bakılarak hesaplandı.', { tutar: fmtMoney(d.total) })}
          </Typography>
        </>
      )}
      {done && (
        <Alert severity="success" sx={{ mt: 1 }} action={<Button color="inherit" disabled={decide.isPending} onClick={() => back(done.m)} sx={{ ...touch, whiteSpace: 'nowrap' }}>{t('Geri al')}</Button>}>
          {done.decision === 'SKIP'
            ? t('{ad} bu dönem sorulmayacak, sonraki dönem yeniden bakılacak.', { ad: done.m.name })
            : t('{ad} artık beklenmiyor. Yeni faturası girilirse yeniden izlenir.', { ad: done.m.name })}
        </Alert>
      )}
      <ErrorAlert error={decide.error} />
      {d.items.length > 0 && (
        <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
          {(all ? d.items : d.items.slice(0, FIRST)).map((m) => <Row key={pair(m)} m={m} branch={many} busy={decide.isPending} onEnter={onEnter} onDecide={save} />)}
        </Stack>
      )}
      {d.items.length > FIRST && (
        <Button onClick={() => setAll(!all)} sx={touch}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: d.items.length })}</Button>
      )}
      {stopped.length > 0 && (
        <Button color="inherit" aria-expanded={showStopped} onClick={() => setShowStopped(!showStopped)} sx={touch}>{t('Faturası artık beklenmeyenler ({n})', { n: stopped.length })}</Button>
      )}
      {showStopped && stopped.length > 0 && (
        <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {stopped.map((s) => (
            <Stack component="li" key={pair(s)} direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" sx={{ columnGap: 2, borderTop: 1, borderColor: 'divider' }}>
              <Typography variant="body2" sx={{ py: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                <bdi>{s.name}</bdi>{many && <> · <bdi>{s.branchName}</bdi></>} · {t('son fatura {gun}', { gun: fmtDate(s.lastDay) })} · <bdi>{s.decidedByName}</bdi>
              </Typography>
              {s.canDecide && <Button disabled={decide.isPending} onClick={() => back(s)} sx={touch} aria-label={t('{ad}: yeniden bekle', { ad: s.name })}>{t('Yeniden bekle')}</Button>}
            </Stack>
          ))}
        </Stack>
      )}
    </Card>
  );
}
