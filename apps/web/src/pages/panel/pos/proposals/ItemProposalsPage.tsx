/** Ürün önerileri: şube merkeze ürün önerir, merkez onaylar ya da reddeder. */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Box, Button, Link as MuiLink, MenuItem, Pagination, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../../components/common';
import { ResponsiveTable } from '../../../../components/ResponsiveTable';
import { SectionCard, type Status, StatusBadge } from '../../../../components/ui';
import { t } from '../../../../i18n';
import { fmtDateTime, fmtMoney } from '../../../../lib/format';
import { alreadyDecided, ITEM_PROPOSALS_INVALIDATE, type ItemProposal, type MenuWithProposals, PROPOSAL_STATUS_LABEL, type ProposalStatus, useItemProposals } from '../../../../lib/itemProposals';
import { categoryPath } from '../../../../lib/menuTree';
import { itemPath } from '../../../../lib/posD1b';
import { usePosMenu } from '../../../../lib/posPanel';
import { useAccountMutation } from '../../../../lib/queries';
import { BusinessPicker, NoUnits, usePosBusiness } from '../common';
import { ApproveDialog, ProposeDialog, RejectDialog } from './ProposalDialogs';

const TONE: Record<ProposalStatus, Status> = { PENDING: 'behind', APPROVED: 'ontrack', REJECTED: 'critical', WITHDRAWN: 'locked' };
const STATUSES = Object.keys(PROPOSAL_STATUS_LABEL) as ProposalStatus[];
const ALL = 'ALL';

export function ItemProposalsPage() {
  const [params, setParams] = useSearchParams();
  const { units, businessId } = usePosBusiness(params.get('isletme') ?? '');
  const menuQ = usePosMenu(businessId);
  const menu = menuQ.data as MenuWithProposals | undefined;
  const flags = menu?.itemProposals;

  // Süzgeç adreste durur: bildirim doğru şubeyi ve durumu açar, sayfa yenilenince kaybolmaz.
  const rawStatus = params.get('durum');
  const status = STATUSES.find((s) => s === rawStatus) ?? (rawStatus === ALL || !flags?.canDecide ? undefined : 'PENDING');
  const branches = units.branches.filter((b) => b.businessId === businessId);
  const branchId = branches.find((b) => b.id === params.get('sube'))?.id;
  const page = Math.max(1, Math.trunc(Number(params.get('sayfa'))) || 1);
  const q = useItemProposals({ businessId, branchId, status, page }, !!flags);

  const [proposing, setProposing] = useState(false);
  const [approving, setApproving] = useState<ItemProposal | null>(null);
  const [rejecting, setRejecting] = useState<ItemProposal | null>(null);
  const [withdrawing, setWithdrawing] = useState<ItemProposal | null>(null);
  const withdraw = useAccountMutation((api, id: string) => api.post(`/pos/item-proposals/${id}/withdraw`), ITEM_PROPOSALS_INVALIDATE);

  const patch = (next: Record<string, string>) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete('sayfa');
        for (const [k, v] of Object.entries(next)) if (v) p.set(k, v); else p.delete(k);
        return p;
      },
      { replace: true },
    );

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} onRetry={() => void units.query.refetch()} />;

  const label = t('Ürün önerileri');
  const data = q.data;
  const own = branches.filter((b) => data?.proposeBranchIds.includes(b.id));
  const canDecide = !!data?.canDecide;
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0;
  const filtered = !!branchId || !!status;
  const add = flags?.canPropose && (
    <Button variant="contained" startIcon={<AddIcon />} disabled={!own.length} onClick={() => setProposing(true)}>
      {t('Ürün öner')}
    </Button>
  );
  const category = (p: ItemProposal) => (menu?.categories.some((c) => c.id === p.menuCategoryId) ? categoryPath(menu.categories, p.menuCategoryId!) : null);
  const title = (p: ItemProposal) =>
    p.itemId ? (
      <MuiLink component={Link} to={itemPath(p.itemId, p.businessId)} sx={{ display: 'inline-flex', alignItems: 'center', minHeight: { xs: 44, sm: 0 } }}>
        {p.name}
      </MuiLink>
    ) : (
      p.name
    );
  const details = (p: ItemProposal) => [category(p), p.note && t('Not: {not}', { not: p.note })].filter(Boolean).join(' · ');
  const outcome = (p: ItemProposal) => [p.decidedByName, p.decidedAt && fmtDateTime(p.decidedAt)].filter(Boolean).join(' · ');
  const proposer = (p: ItemProposal) => [p.proposedByName, fmtDateTime(p.createdAt)].filter(Boolean).join(' · ');
  const badge = (p: ItemProposal) => <StatusBadge status={TONE[p.status]} label={t(PROPOSAL_STATUS_LABEL[p.status])} />;
  const actions = (p: ItemProposal) =>
    p.status !== 'PENDING' ? null : canDecide ? (
      <Stack direction="row" useFlexGap flexWrap="wrap">
        <Button size="small" sx={{ minHeight: 44 }} aria-label={t('{ad}: onayla', { ad: p.name })} onClick={() => setApproving(p)}>
          {t('Onayla')}
        </Button>
        <Button size="small" color="error" sx={{ minHeight: 44 }} aria-label={t('{ad}: reddet', { ad: p.name })} onClick={() => setRejecting(p)}>
          {t('Reddet')}
        </Button>
      </Stack>
    ) : (
      <Button size="small" sx={{ minHeight: 44 }} aria-label={t('{ad}: geri çek', { ad: p.name })} onClick={() => setWithdrawing(p)}>
        {t('Geri çek')}
      </Button>
    );

  return (
    <>
      <PageHeader title={label} subtitle={t('Şubeler merkeze ürün önerir; onaylanan ürün katalogda açılır.')} action={add} />
      {!businessId ? (
        <NoUnits />
      ) : (
        <>
          {units.businesses.length > 1 && (
            <Box sx={{ mb: 2 }}>
              <BusinessPicker businesses={units.businesses} value={businessId} onChange={(id) => patch({ isletme: id, sube: '' })} />
            </Box>
          )}
          {menuQ.isPending ? (
            <Loading />
          ) : menuQ.isError ? (
            <ErrorAlert error={menuQ.error} onRetry={() => void menuQ.refetch()} />
          ) : !flags ? (
            <Alert severity="info">{t('Ürün önerisi bu sunucu sürümünde yok.')}</Alert>
          ) : (
            <Box data-tour="g-urun-onerileri">
              <SectionCard title={label} subtitle={data && (data.pending ? t('{sayi} öneri karar bekliyor.', { sayi: data.pending }) : t('Karar bekleyen öneri yok.'))}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
                  <TextField select size="small" label={t('Durum')} value={status ?? ALL} onChange={(e) => patch({ durum: e.target.value })} sx={{ minWidth: { sm: 200 }, '& .MuiInputBase-root': { minHeight: 44 } }}>
                    <MenuItem value={ALL}>{t('Hepsi')}</MenuItem>
                    {STATUSES.map((s) => (
                      <MenuItem key={s} value={s}>
                        {t(PROPOSAL_STATUS_LABEL[s])}
                      </MenuItem>
                    ))}
                  </TextField>
                  {branches.length > 1 && (
                    <TextField select size="small" label={t('Şube')} value={branchId ?? ALL} onChange={(e) => patch({ sube: e.target.value === ALL ? '' : e.target.value })} sx={{ minWidth: { sm: 200 }, '& .MuiInputBase-root': { minHeight: 44 } }}>
                      <MenuItem value={ALL}>{t('Bütün şubeler')}</MenuItem>
                      {branches.map((b) => (
                        <MenuItem key={b.id} value={b.id}>
                          {b.name}
                        </MenuItem>
                      ))}
                    </TextField>
                  )}
                </Stack>
                {q.isPending ? (
                  <Loading />
                ) : q.isError ? (
                  <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
                ) : !data!.items.length ? (
                  <EmptyState
                    title={filtered ? t('Bu süzgece uyan öneri yok') : t('Ürün önerisi yok')}
                    text={canDecide ? t('Şubeler ürün önerdiğinde burada karar verirsiniz.') : t('Menüde görmek istediğiniz ürünü merkeze önerin.')}
                  />
                ) : (
                  <Box sx={{ opacity: q.isPlaceholderData ? 0.6 : 1 }}>
                    <ResponsiveTable
                      label={label}
                      rows={data!.items}
                      rowKey={(p) => p.id}
                      card={(p) => ({
                        label: p.name,
                        title: title(p),
                        subtitle: details(p) || undefined,
                        amount: fmtMoney(p.price),
                        badge: badge(p),
                        fields: [
                          { label: t('Şube'), value: p.branchName },
                          { label: t('Öneren'), value: proposer(p) },
                          !!outcome(p) && { label: t('Karar'), value: outcome(p) },
                          !!p.rejectReason && { label: t('Ret sebebi'), value: p.rejectReason },
                        ],
                        actions: actions(p),
                      })}
                    >
                      <TableContainer>
                        <Table size="small" aria-label={label}>
                          <TableHead>
                            <TableRow>
                              <TableCell>{t('Ürün')}</TableCell>
                              <TableCell align="right">{t('Önerilen fiyat')}</TableCell>
                              <TableCell>{t('Öneren')}</TableCell>
                              <TableCell>{t('Durum')}</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {data!.items.map((p) => (
                              <TableRow key={p.id}>
                                <TableCell sx={{ overflowWrap: 'anywhere', minWidth: 160 }}>
                                  <Box sx={{ fontWeight: 600 }}>{title(p)}</Box>
                                  {details(p) && (
                                    <Typography variant="body2" color="text.secondary">
                                      {details(p)}
                                    </Typography>
                                  )}
                                </TableCell>
                                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{fmtMoney(p.price)}</TableCell>
                                <TableCell sx={{ overflowWrap: 'anywhere', minWidth: 120 }}>
                                  {p.branchName}
                                  <Typography variant="body2" color="text.secondary">
                                    {proposer(p)}
                                  </Typography>
                                </TableCell>
                                <TableCell sx={{ overflowWrap: 'anywhere', minWidth: 140 }}>
                                  {badge(p)}
                                  {[outcome(p), p.rejectReason && t('Sebep: {sebep}', { sebep: p.rejectReason })].filter(Boolean).map((x) => (
                                    <Typography key={x as string} variant="body2" color="text.secondary">
                                      {x}
                                    </Typography>
                                  ))}
                                  {/* Düğmeler ayrı sütunda olsa tablette sağa taşıp görünmez kalırdı. */}
                                  <Box sx={{ ml: -1 }}>{actions(p)}</Box>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </TableContainer>
                    </ResponsiveTable>
                  </Box>
                )}
                {pages > 1 && <Pagination sx={{ mt: 2 }} count={pages} page={Math.min(page, pages)} onChange={(_, n) => patch({ sayfa: n > 1 ? String(n) : '' })} />}
              </SectionCard>
            </Box>
          )}
          {proposing && menu && <ProposeDialog menu={menu} branches={own} initialBranchId={branchId} onClose={() => setProposing(false)} />}
          {approving && menu && <ApproveDialog key={approving.id} proposal={approving} menu={menu} onClose={() => setApproving(null)} />}
          {rejecting && <RejectDialog key={rejecting.id} proposal={rejecting} onClose={() => setRejecting(null)} />}
          <ConfirmDialog
            open={!!withdrawing}
            title={t('{ad} önerisi geri çekilsin mi?', { ad: withdrawing?.name ?? '' })}
            text={t('Merkez bu öneriye karar veremez. İsterseniz sonra yeniden önerebilirsiniz.')}
            confirmLabel={t('Geri çek')}
            busy={withdraw.isPending}
            error={withdraw.error}
            onConfirm={() => withdrawing && withdraw.mutate(withdrawing.id, { onSuccess: () => setWithdrawing(null), onError: (e) => alreadyDecided(e) && void q.refetch() })}
            onClose={() => {
              withdraw.reset();
              setWithdrawing(null);
            }}
          />
        </>
      )}
    </>
  );
}
