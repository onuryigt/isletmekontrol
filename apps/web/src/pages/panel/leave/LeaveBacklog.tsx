/**
 * Birikmiş yıllık izin: kim kullanmalı, kalanın yaklaşık karşılığı ve izne
 * çıkmak için uygun tarih (docs/sozlesme/birikmis-izin.md). Söylenecek kişi
 * yoksa ya da sunucu eskiyse görünmez. İzni kişi atar, kendisi kayıt yazmaz.
 */
import { Alert, Box, Button, Card, Link, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtDate, fmtMoneyWhole } from '../../../lib/format';
import { fmtDays, fmtNum } from '../../../lib/leaveTerms';
import { can } from '../../../lib/permissions';
import { useAccountQuery } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { AssignLeaveDialog } from './AssignLeaveDialog';

/** Açılmadan gösterilen kişi sayısı. */
const FIRST = 3;
const touch = { minHeight: 44 };

export interface LeaveBacklogRow {
  membershipId: string;
  personName: string;
  branchNames: string[];
  kind: 'LOST' | 'OLD' | 'SOON';
  left: number;
  old: number;
  lost: number;
  renewsOn: string;
  /** Kuruş; ücreti görülmüyorsa ya da girilmemişse null. */
  cost: number | null;
  window: { from: string; to: string; workDays: number; away: number; awaySameRole: number; sales: number | null } | null;
  canAssign: boolean;
}
export interface LeaveBacklogList {
  today: string;
  maxCarryDays: number | null;
  rows: LeaveBacklogRow[];
  /** Uygulamadan önceki izinleri bilinmeyenler; birikimi hesaplanmaz. */
  unknown: { membershipId: string; personName: string }[];
  debt: { amount: number; people: number; noRate: number } | null;
}

function why(r: LeaveBacklogRow): string {
  if (r.kind === 'LOST') return t('{n} günü yeni izin yılına geçmeyecek; {tarih} gününden önce kullanılmalı.', { n: fmtNum(r.lost), tarih: fmtDate(r.renewsOn) });
  if (r.kind === 'OLD') return t('{n} günü önceki yıllardan kalma.', { n: fmtNum(r.old) });
  return t('{tarih} günü yeni hakkı doğuyor.', { tarih: fmtDate(r.renewsOn) });
}

function windowNote(w: NonNullable<LeaveBacklogRow['window']>): string {
  const pct = w.sales === null ? 0 : Math.round((w.sales - 1) * 100);
  return [
    w.away === 0 ? t('O günlerde şubede izinli yok.') : w.awaySameRole > 0 ? t('O günlerde {n} kişi daha izinli; {m} kişi aynı görevden.', { n: w.away, m: w.awaySameRole }) : t('O günlerde {n} kişi daha izinli.', { n: w.away }),
    pct <= -10 && t('Geçen yıl bu günler ortalamadan %{n} sakindi.', { n: -pct }),
    pct >= 10 && t('Geçen yıl bu günler ortalamadan %{n} yoğundu.', { n: pct }),
  ]
    .filter(Boolean)
    .join(' ');
}

function Unknown({ people }: { people: LeaveBacklogList['unknown'] }) {
  const access = useAccess().data;
  const [all, setAll] = useState(false);
  return (
    <Alert severity="info" sx={{ mt: 1 }}>
      <Typography variant="body2">{t('{n} kişinin uygulamaya eklenmeden önce kullandığı izin girilmemiş; birikmiş izni bilinmiyor. Kişinin izinler sayfasında Düzeltme ekle ile açılış bakiyesini yazın.', { n: people.length })}</Typography>
      <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" sx={{ columnGap: 2 }}>
        {(all ? people : people.slice(0, FIRST)).map((p) =>
          can(access, 'MEMBER_VIEW') ? (
            <Link key={p.membershipId} component={RouterLink} to={`/panel/kisiler/${p.membershipId}?sekme=izinler`} sx={{ display: 'inline-flex', alignItems: 'center', ...touch }}><bdi>{p.personName}</bdi></Link>
          ) : (
            <Typography key={p.membershipId} variant="body2"><bdi>{p.personName}</bdi></Typography>
          ),
        )}
        {people.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={touch}>{all ? t('Daha az göster') : t('{n} kişi daha', { n: people.length - FIRST })}</Button>}
      </Stack>
    </Alert>
  );
}

function Person({ r, onAssign }: { r: LeaveBacklogRow; onAssign(): void }) {
  const access = useAccess().data;
  return (
    <Box component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
        {can(access, 'MEMBER_VIEW') ? (
          <Link component={RouterLink} to={`/panel/kisiler/${r.membershipId}?sekme=izinler`} sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', minHeight: 44, overflowWrap: 'anywhere' }}><bdi>{r.personName}</bdi></Link>
        ) : (
          <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}><bdi>{r.personName}</bdi></Typography>
        )}
        <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }} color={r.kind === 'LOST' ? 'error' : undefined}>{fmtDays(r.left)}</Typography>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} sx={{ columnGap: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body2" color={r.kind === 'LOST' ? 'error' : undefined}>
            {why(r)}
            {r.cost !== null && ` ${t('Bugün ayrılsa kalan izni için yaklaşık {tutar} ödenir.', { tutar: fmtMoneyWhole(r.cost) })}`}
          </Typography>
          {r.window ? (
            <Typography variant="body2" color="text.secondary">
              {t('Uygun tarih: {bas} ile {son} arası, {n} iş günü.', { bas: fmtDate(r.window.from), son: fmtDate(r.window.to), n: r.window.workDays })} {windowNote(r.window)}
            </Typography>
          ) : (
            <Typography variant="body2" color="text.secondary">{r.kind === 'LOST' ? t('Yeni izin yılından önce boş hafta kalmadı; kişiyle konuşun.') : t('Önümüzdeki dört ayda boş hafta bulunamadı.')}</Typography>
          )}
        </Box>
        {r.canAssign && r.window && <Button onClick={onAssign} aria-label={t('{ad} için bu tarihe izin ata', { ad: r.personName })} sx={{ ...touch, flexShrink: 0, ml: { xs: -1, sm: 0 } }}>{t('Bu tarihe izin ata')}</Button>}
      </Stack>
    </Box>
  );
}

export function LeaveBacklog({ branchId }: { branchId?: string }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const [assigning, setAssigning] = useState<LeaveBacklogRow | null>(null);
  const [done, setDone] = useState('');
  const q = useAccountQuery<LeaveBacklogList>('leave-balances', `/leave-balances/backlog${branchId ? `?branchId=${branchId}` : ''}`, true, ['backlog', branchId]);
  // Eski sunucu bu adresi kişi numarası sanıp 400 döner.
  const old = isOldServer(q.error) || (q.error instanceof ApiError && q.error.status === 400);
  if (q.error) return old ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const rows = q.data?.rows ?? [];
  const unknown = q.data?.unknown ?? [];
  const debt = q.data?.debt;
  if (!rows.length && !unknown.length && !done) return null;
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('İzne çıkması gerekenler')}</Typography>
      <Typography variant="body2" color="text.secondary">
        {rows.length ? t('{n} kişinin izni birikmiş ya da yakında yenilenecek.', { n: rows.length }) : t('Birikmiş izni olan yok.')}
        {!!debt?.people && ` ${t('Ekipte kullanılmayan iznin karşılığı yaklaşık {tutar}.', { tutar: fmtMoneyWhole(debt.amount) })}`}
        {!!debt?.people && debt.noRate > 0 && ` ${t('{n} kişinin ücreti girilmemiş, buna dahil değil.', { n: debt.noRate })}`}
      </Typography>
      {unknown.length > 0 && <Unknown people={unknown} />}
      {done && <Alert severity="success" onClose={() => setDone('')} sx={{ mt: 1 }}>{done}</Alert>}
      {rows.length > 0 && (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
          {(all ? rows : rows.slice(0, FIRST)).map((r) => <Person key={r.membershipId} r={r} onAssign={() => setAssigning(r)} />)}
        </Box>
      )}
      {rows.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={touch}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: rows.length })}</Button>}
      {rows.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t('Tarih, aynı görevden ve şubeden en az kişinin izinli olduğu haftadan seçilir. Kanuna göre yıllık izin bölünürse bir bölümü en az 10 gün olmalıdır.')}
        </Typography>
      )}
      {assigning?.window && (
        <AssignLeaveDialog open onClose={() => setAssigning(null)} membershipId={assigning.membershipId} personName={assigning.personName} day={assigning.window.from} until={assigning.window.to} onDone={setDone} />
      )}
    </Card>
  );
}
