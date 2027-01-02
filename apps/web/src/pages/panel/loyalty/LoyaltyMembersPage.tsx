/**
 * Sadakat üyeleri (55. aşama): arama, sıralama, arşiv; üye ayrıntısında
 * bakiye, son hareketler, puan verme ve ödül, bakiye düzeltme, arşivleme ve
 * silme (silmede kişisel bilgiler silinir, hareketler tutarlarıyla kalır).
 */
import { useSafePost } from '../../../lib/safePost';
import { useQuery } from '@tanstack/react-query';
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { FilterRow, KEEP_VISIBLE, NOT_A_FILTER, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtNumber } from '../../../lib/format';
import { partyPath } from '../../../lib/ledger';
import { balanceLabel, LOYALTY_INVALIDATE, LOYALTY_PATHS, type LoyaltyMember, type MemberDetail, pointsLabel, TX_KIND_LABEL, useLoyaltyMember, useLoyaltyMembers } from '../../../lib/loyalty';
import { moduleOn } from '../../../lib/modules';
import { can, canAny } from '../../../lib/permissions';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { LoyaltyCurrency, useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { NUM, PartySelect } from '../finance/ledgerCommon';
import { BalanceView, MemberCreateDialog, OperatePanel, TierLine, UnitSelects, useLoyaltyUnits, useMemberAt } from './common';
import { t as translate } from '../../../i18n';
import { MemberBirthdayPanel } from './LoyaltyBirthday';
import { MemberGiftCards } from './MemberGiftCards';
import { MemberSeries } from './MemberReport';

const UUID = /^[0-9a-f-]{36}$/i;

function EditMemberDialog({ member, onClose }: { member: MemberDetail; onClose(): void }) {
  const { data: access } = useAccess();
  const financeOn = moduleOn(access, 'FINANCE') && canAny(access, ['FINANCE_VIEW', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE']);
  const [name, setName] = useState(member.name);
  const [phone, setPhone] = useState(member.phone ?? '');
  const [note, setNote] = useState(member.note ?? '');
  const [partyId, setPartyId] = useState<string | null>(member.partyId);
  const save = useAccountMutation((api, body: object) => api.patch(`/loyalty/members/${member.id}`, body), LOYALTY_INVALIDATE);
  const submit = () =>
    save.mutate(
      {
        name: name.trim(),
        ...(phone.trim() !== (member.phone ?? '') ? { phone: phone.trim() || null } : {}),
        note: note.trim() || null,
        ...(financeOn ? { partyId } : {}),
      },
      { onSuccess: onClose },
    );
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="member-edit-title">
      <DialogTitle id="member-edit-title">{translate('Üyeyi düzenle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={translate('Ad soyad')} value={name} onChange={(e) => setName(e.target.value)} required slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField size="small" label={translate('Cep telefonu')} value={phone} onChange={(e) => setPhone(e.target.value)} helperText={translate('Silerseniz SMS ile ödül kodu gönderilemez.')} slotProps={{ htmlInput: { maxLength: 30, inputMode: 'tel' } }} />
          {financeOn && <PartySelect businessId={member.businessId} role="CUSTOMER" value={partyId} fallbackName={member.partyName} onChange={(p) => setPartyId(p?.id ?? null)} label={translate('Müşteri cari kartı (isteğe bağlı)')} />}
          <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || !name.trim()}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function AdjustDialog({ member, branches, initialBranchId, onClose }: { member: MemberDetail; branches: LoyaltyBranch[]; initialBranchId: string | undefined; onClose(): void }) {
  const currency = useLoyaltyCurrency();
  // Ayrılmış şubenin bakiyesi ayrıdır; hangisinin düzeltileceği açıkça seçilir.
  const own = branches.filter((b) => b.ownProgram && b.canManage);
  const [target, setTarget] = useState(own.some((b) => b.id === initialBranchId) ? initialBranchId! : '');
  const balance = target ? (member.branchBalances?.find((b) => b.branchId === target)?.balance ?? 0) : member.balance;
  const points = member.program.type === 'POINTS';
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const safe = useSafePost();
  const adjust = useAccountMutation((api, body: object) => safe.post(api, `/loyalty/members/${member.id}/adjust`, body), LOYALTY_INVALIDATE);
  const submit = () => {
    const t = value.trim().replace(',', '.');
    if (!/^-?\d+(\.\d{1,2})?$/.test(t) || Number(t) === 0) return setError(points ? translate('Eklenecek ya da düşülecek puanı TL olarak yazın (eksi: düşer).') : translate('Eklenecek ya da düşülecek damga sayısını yazın (eksi: düşer).'));
    if (!points && !/^-?\d+$/.test(t)) return setError(translate('Damga sayısı tam sayı olmalı.'));
    if (note.trim().length < 3) return setError(translate('Düzeltmenin nedenini yazın.'));
    setError(null);
    adjust.mutate({ points: points ? Math.round(Number(t) * 100) : Number(t), note: note.trim(), ...(target ? { branchId: target } : {}) }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={adjust.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="adjust-title">
      <DialogTitle id="adjust-title">{translate('Bakiyeyi düzelt')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {own.length > 0 && (
            <TextField select size="small" label={translate('Düzeltilecek bakiye')} value={target} onChange={(e) => setTarget(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value="">{translate('Ortak program')}</MenuItem>
              {own.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <Typography variant="body2">{translate('Şu anki bakiye: {bakiye}', { bakiye: balanceLabel(member.program.type, balance, currency) })}</Typography>
          <TextField size="small" label={points ? translate('Puan (TL, eksi düşer)') : translate('Damga (eksi düşer)')} value={value} onChange={(e) => setValue(e.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }} />
          <TextField size="small" label={translate('Neden')} value={note} onChange={(e) => setNote(e.target.value)} required slotProps={{ htmlInput: { maxLength: 200 } }} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={adjust.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={adjust.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={adjust.isPending}>
          {translate('Düzeltmeyi kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

type LoyaltyBranch = ReturnType<typeof useLoyaltyUnits>['businessBranches'][number];

interface MemberRight { id: string; name: string; personal: boolean; applyMode: string; endsAt: string | null; limit: number | null; limitDays: number | null; used: number; left: number | null }

/** Üyenin kullanabileceği kampanyalar ve kalan hakkı. Satış ekranını yönetemeyene ve eski sunucuda çıkmaz. */
function MemberPromotions({ memberId }: { memberId: string }) {
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const q = useQuery({ queryKey: ['loyalty-member', accountId, memberId, 'kampanya'], retry: false, enabled: can(access, 'POS_MANAGE'), queryFn: () => api.get<{ promotions: MemberRight[] }>(`/pos/ops/promotions/members/${memberId}`) });
  if (!q.data?.promotions.length) return null;
  return (
    <Box>
      <Typography variant="subtitle2" component="h3" id="member-promos">{translate('Kampanyaları ve kalan hakkı')}</Typography>
      <Stack component="ul" aria-labelledby="member-promos" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {q.data.promotions.map((p) => (
          <Stack key={p.id} component="li" direction="row" spacing={1} justifyContent="space-between" alignItems="baseline">
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{p.name}</Typography>
              <Typography variant="caption" color="text.secondary">
                {[p.personal && translate('Kişiye özel'), p.limitDays && translate('son {n} gün içinde', { n: p.limitDays }), p.endsAt && translate('{tarih} tarihine kadar', { tarih: fmtDateTime(p.endsAt) })].filter(Boolean).join(' · ')}
              </Typography>
            </Box>
            <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>{p.left === null ? translate('Sınırsız') : translate('Kalan hak: {n}', { n: fmtNumber(p.left) })}</Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

function MemberDialog({ id, branch, branches, smsEnabled, series, activity, onClose }: { id: string; branch: LoyaltyBranch | undefined; branches: LoyaltyBranch[]; smsEnabled: boolean; series: boolean; activity: boolean; onClose(): void }) {
  const currency = useLoyaltyCurrency();
  const q = useLoyaltyMember(id);
  const m = q.data;
  const at = useMemberAt(m, branch);
  const [dialog, setDialog] = useState<'edit' | 'adjust' | 'delete' | null>(null);
  const archive = useAccountMutation((api, v: boolean) => api.post(`/loyalty/members/${id}/${v ? 'archive' : 'restore'}`, {}), LOYALTY_INVALIDATE);
  const remove = useAccountMutation((api) => api.delete(`/loyalty/members/${id}`), LOYALTY_INVALIDATE);
  const canEdit = !!m?.program.canEdit;
  const [showSeries, setShowSeries] = useState(false);
  return (
    <Dialog open onClose={archive.isPending ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="member-title">
      <DialogTitle id="member-title">{m ? m.name : translate('Üye')}</DialogTitle>
      <DialogContent>
        {q.isPending && <Loading />}
        <ErrorAlert error={q.error ?? at.error ?? archive.error} />
        {m && (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              {translate('Kart kodu {kod} · {telefon} · rıza {tarih}', { kod: m.code, telefon: m.phone ?? translate('telefon yok'), tarih: fmtDate(m.consentAt.slice(0, 10)) })}
              {!!m.phoneVerifiedAt && ` · ${translate('telefonu {tarih} doğrulandı', { tarih: fmtDate(m.phoneVerifiedAt.slice(0, 10)) })}`}
              {m.partyId && (
                <>
                  {' · '}
                  <RouterLink to={partyPath(m.partyId, 'sadakat')}>{m.partyName ?? translate('cari kart')}</RouterLink>
                </>
              )}
            </Typography>
            {m.archivedAt && <Alert severity="info">{translate('Üye arşivde. Geri alınca puan verilebilir.')}</Alert>}
            <Grid container spacing={2}>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Bakiye')} value={balanceLabel(m.program.type, m.balance, currency)} note={m.expiresAt ? translate('{tarih} tarihinde düşer', { tarih: fmtDate(m.expiresAt.slice(0, 10)) }) : undefined} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Ziyaret')} value={String(m.visitCount)} note={m.lastVisitAt ? translate('son {tarih}', { tarih: fmtDate(m.lastVisitAt.slice(0, 10)) }) : undefined} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Kazanılan')} value={pointsLabel(m.program.type, m.earnedTotal, currency).replace('+', '')} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Kullanılan')} value={pointsLabel(m.program.type, m.redeemedTotal, currency).replace('+', '')} />
              </Grid>
            </Grid>
            <BalanceView program={m.program} member={m} />
            <TierLine tier={m.tier} />
            {!!m.branchBalances?.length && m.program.type !== 'DISCOUNT' && (
              <Box>
                <Typography variant="subtitle2">{translate('Kendi programı olan şubelerde')}</Typography>
                {m.branchBalances.map((b) => (
                  <Typography key={b.branchId} variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                    {`${b.branchName} (${b.programName}): ${balanceLabel(m.program.type, b.balance, currency)}`}
                  </Typography>
                ))}
              </Box>
            )}
            {canEdit && !m.deleted && <MemberBirthdayPanel memberId={m.id} />}
            {!m.archivedAt && branch && at.member && (
              <Card variant="outlined" sx={{ p: 2 }}>
                {at.own && (
                  <Typography variant="body2" sx={{ mb: 1.5, overflowWrap: 'anywhere' }}>
                    {translate('{sube} kendi programını kullanıyor: {bakiye}', { sube: branch.name, bakiye: balanceLabel(m.program.type, at.member.balance, currency) })}
                  </Typography>
                )}
                <OperatePanel key={branch.id} member={at.member} program={{ ...m.program, ...at.own }} branchId={branch.id} smsEnabled={smsEnabled} ownRules={!!at.own || !!m.tier} />
              </Card>
            )}
            {!m.deleted && !m.archivedAt && <MemberPromotions memberId={m.id} />}
            {canEdit && !m.deleted && !m.archivedAt && <MemberGiftCards member={m} currency={currency} />}
            {series && !m.deleted && (
              <Box>
                <Button size="small" onClick={() => setShowSeries(!showSeries)} aria-expanded={showSeries}>{showSeries ? translate('Dönem dökümünü gizle') : translate('Dönem dökümünü göster')}</Button>
                {activity && <Button size="small" component={RouterLink} to={`${LOYALTY_PATHS.transactions}?gorunum=paket-kart&uye=${m.id}`}>{translate('Paket ve kart hareketleri')}</Button>}
                {showSeries && <Box sx={{ mt: 1 }}><MemberSeries memberId={m.id} type={m.program.type} /></Box>}
              </Box>
            )}
            <Divider />
            <Typography variant="subtitle2">{translate('Son hareketler')}</Typography>
            {m.transactions.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {translate('Henüz hareket yok.')}
              </Typography>
            ) : (
              <TableContainer>
                <Table size="small" aria-label={translate('Üye hareketleri')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Zaman')}</TableCell>
                      <TableCell>{translate('İşlem')}</TableCell>
                      <TableCell align="right">{translate('Puan')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Şube')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Not')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {m.transactions.map((t) => (
                      <TableRow key={t.id}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(t.createdAt)}</TableCell>
                        <TableCell>
                          {translate(TX_KIND_LABEL[t.kind])}
                          {t.fromSale ? translate(' (satıştan)') : ''}
                          {t.reversed && (
                            <Box component="span" sx={{ ml: 1 }}>
                              <StatusBadge status="info" label={translate('Geri alındı')} />
                            </Box>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={NUM}>
                          {pointsLabel(m.program.type, t.points, currency)}
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t.branchName ?? '–'}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t.note ?? ''}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {m && canEdit && (
          <>
            <Button color="error" onClick={() => setDialog('delete')}>
              {translate('Üyeyi sil')}
            </Button>
            <Button onClick={() => archive.mutate(!m.archivedAt)} disabled={archive.isPending}>
              {m.archivedAt ? translate('Arşivden çıkar') : translate('Arşivle')}
            </Button>
            {m.program.type !== 'DISCOUNT' && <Button onClick={() => setDialog('adjust')}>{translate('Bakiyeyi düzelt')}</Button>}
            <Button onClick={() => setDialog('edit')}>{translate('Düzenle')}</Button>
          </>
        )}
        <Button onClick={onClose} disabled={archive.isPending}>{translate('Kapat')}</Button>
      </DialogActions>
      {m && dialog === 'edit' && <EditMemberDialog member={m} onClose={() => setDialog(null)} />}
      {m && dialog === 'adjust' && <AdjustDialog member={m} branches={branches} initialBranchId={branch?.id} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={dialog === 'delete'}
        title={translate('Üye silinsin mi?')}
        text={translate('Üyenin adı, telefonu, notu ve cari bağlantısı kalıcı olarak silinir; bakiyesi kullanılamaz. Raporlar bozulmasın diye hareketler tutarlarıyla, isimsiz kalır. Bu işlem geri alınamaz.')}
        confirmLabel={translate('Kişisel bilgileri sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => remove.mutate(undefined, { onSuccess: onClose })}
        onClose={() => setDialog(null)}
      />
    </Dialog>
  );
}

export function LoyaltyMembersPage() {
  const units = useLoyaltyUnits();
  const currency = units.business?.currency;
  const [params, setParams] = useSearchParams();
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const q = params.get('q') ?? '';
  const sort = params.get('sirala') ?? 'recent';
  const archived = params.get('arsiv') === '1';
  const verified = ['yes', 'no'].includes(params.get('telefon') ?? '') ? params.get('telefon')! : '';
  const openId = UUID.test(params.get('uye') ?? '') ? params.get('uye') : null;
  const list = useLoyaltyMembers({ businessId: units.businessId, q: q.trim(), archived, sort, ...(verified ? { phoneVerified: verified } : {}), limit: 100, ...(units.branch?.ownProgram ? { branchId: units.branch.id } : {}) });
  const [creating, setCreating] = useState(false);
  const data = list.data;
  const program = units.business;

  return (
    <LoyaltyCurrency.Provider value={currency}>
      <PageHeader
        title={translate('Sadakat üyeleri')}
        subtitle={translate('Üye kartları, bakiyeler ve son ziyaretler. Telefon kişisel veridir; yalnızca açık rızayla kaydedilir.')}
        action={
          units.businessId && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
              {translate('Üye kaydet')}
            </Button>
          )
        }
      />
      {program && !program.programActive && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          action={
            program.canManage && (
              <Button color="inherit" size="small" component={RouterLink} to={LOYALTY_PATHS.program}>
                {translate('Programı kur')}
              </Button>
            )
          }
        >
          {translate('Sadakat programı etkin değil. Üye kaydedebilirsiniz; puan verme program etkinleşince başlar.')}
          {!program.canManage && ` ${translate('Programı işletmenin tamamında sadakat yöneten kişi kurar.')}`}
        </Alert>
      )}
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={translate('Süzgeçler')} data-tour="c-sadakat-uye-suzgec">
        <UnitSelects units={units} />
        <TextField {...KEEP_VISIBLE} size="small" label={translate('Ara')} placeholder={translate('Ad, telefon ya da kart kodu')} value={q} onChange={(e) => setParam('q', e.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} />
        <TextField select {...NOT_A_FILTER} size="small" label={translate('Sırala')} value={sort} onChange={(e) => setParam('sirala', e.target.value === 'recent' ? '' : e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="recent">{translate('Son ziyaret')}</MenuItem>
          <MenuItem value="name">{translate('Ad')}</MenuItem>
          <MenuItem value="balance">{translate('Bakiye')}</MenuItem>
          <MenuItem value="visits">{translate('Ziyaret sayısı')}</MenuItem>
        </TextField>
        {(data?.phoneVerification || verified) && !data?.searchOnly && (
          <TextField select size="small" label={translate('Telefon')} value={verified} onChange={(e) => setParam('telefon', e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">{translate('Hepsi')}</MenuItem>
            <MenuItem value="yes">{translate('Doğrulanmış')}</MenuItem>
            <MenuItem value="no">{translate('Doğrulanmamış')}</MenuItem>
          </TextField>
        )}
        <FormControlLabel control={<Switch checked={archived} onChange={(e) => setParam('arsiv', e.target.checked ? '1' : '')} />} label={translate('Arşivdekiler')} />
      </FilterRow>
      {(units.scope.isPending || list.isPending) && <Loading />}
      <ErrorAlert error={units.scope.error ?? list.error} />
      {units.branch?.ownProgram && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2, overflowWrap: 'anywhere' }}>
          {translate('{sube} kendi programını kullanıyor; bakiyeler {program} bakiyesidir.', { sube: units.branch.name, program: units.branch.ownProgram.name })}
        </Typography>
      )}
      {data?.searchOnly && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {translate('Üyeyi bulmak için adının, telefonunun ya da kart kodunun en az üç hanesini yazın.')}
        </Alert>
      )}
      {data &&
        !data.searchOnly &&
        (data.items.length === 0 ? (
          <EmptyState title={q ? translate('Aramaya uyan üye yok') : verified ? translate('Bu süzgece uyan üye yok') : archived ? translate('Arşivde üye yok') : translate('Henüz üye yok')} text={q || archived || verified ? undefined : translate('İlk üyeyi kaydedin. Satış alımında müşteri telefonu ya da kart kodu gelirse puan kendiliğinden işlenir.')} />
        ) : (
          <TableContainer component={Card}>
            <Table size="small" aria-label={translate('Üyeler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Üye')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Telefon')}</TableCell>
                  <TableCell align="right">{translate('Bakiye')}</TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                    {translate('Ziyaret')}
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Son ziyaret')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.map((m: LoyaltyMember) => (
                  <TableRow key={m.id} hover>
                    <TableCell>
                      {m.name}
                      <Typography variant="caption" color="text.secondary" component="div">
                        {m.code}
                        {m.partyName ? ` · ${m.partyName}` : ''}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>
                      {m.phone ?? '–'}
                      {!!m.phoneVerifiedAt && <Typography variant="caption" color="success.main" component="div">{translate('Doğrulanmış')}</Typography>}
                    </TableCell>
                    <TableCell align="right" sx={NUM}>
                      {balanceLabel(program?.programType, m.balance, currency)}
                    </TableCell>
                    <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', md: 'table-cell' } }}>
                      {m.visitCount}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{m.lastVisitAt ? fmtDate(m.lastVisitAt.slice(0, 10)) : '–'}</TableCell>
                    <TableCell align="right">
                      <Button size="small" onClick={() => setParam('uye', m.id)} aria-label={translate('{ad} üyesini aç', { ad: m.name })}>
                        {translate('Aç')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ))}
      {data && !data.searchOnly && data.total > data.items.length && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {translate('{toplam} üyeden ilk {n} gösteriliyor; aramayı daraltın.', { toplam: fmtNumber(data.total), n: fmtNumber(data.items.length) })}
        </Typography>
      )}
      {creating && units.businessId && (
        <MemberCreateDialog
          businessId={units.businessId}
          branchId={units.branch?.id}
          onClose={() => setCreating(false)}
          onCreated={(m) => {
            setCreating(false);
            setParam('uye', m.id);
          }}
        />
      )}
      {openId && <MemberDialog key={openId} id={openId} branch={units.branch} branches={units.businessBranches} smsEnabled={units.smsEnabled} series={!!units.scope.data?.memberReport && !!program?.canManage} activity={!!units.scope.data?.memberActivity} onClose={() => setParam('uye', '')} />}
    </LoyaltyCurrency.Provider>
  );
}
