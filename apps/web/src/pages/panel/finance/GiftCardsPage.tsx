/**
 * Hediye ve ön ödemeli kartlar: kart grupları, kart üretme ve dosyadan ekleme,
 * bedelsiz bakiye, kayıp kart ve hareketler. Karta para yükleme ve harcama satış
 * ekranındadır. Sözleşme: docs/sozlesme/hediye-karti.md.
 */
import AddIcon from '@mui/icons-material/Add';
import { Box, Button, Card, CardActions, CardContent, FormControlLabel, Grid, MenuItem, Pagination, Stack, Switch, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { FilterRow, StatTile, StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtPct } from '../../../lib/format';
import { cardNo, GIFT_INVALIDATE, GIFT_KIND, GIFT_ROOT, GIFT_STATE, GIFT_WAITING, type GiftCard, type GiftCardFilter, type GiftGroup, type GiftKind, useGiftCards, useGiftGroups, useGiftMovements, useGiftResults } from '../../../lib/giftCards';
import { useAccountMutation, useOnce } from '../../../lib/queries';
import { useDebounced } from '../../../lib/useDebounced';
import { DayField, ExportButtons, useRange } from './common';
import { GenerateDialog, GrantDialog, GroupDialog } from './gift/GroupDialogs';
import { CardDialog } from './gift/CardDialog';
import { ImportDialog } from './gift/ImportDialog';
import { BusinessSelect, NUM, useLedgerBranches } from './ledgerCommon';

const TABS = ['gruplar', 'kartlar', 'hareketler'] as const;
type TabKey = (typeof TABS)[number];
const touch = { minHeight: 44 };
type GroupAction = { kind: 'edit' | 'generate' | 'import' | 'grant' | 'archive'; group: GiftGroup };

const daily = (g: { dailyAmount: number | null }) => (g.dailyAmount === null ? null : g.dailyAmount === 0 ? t('Her gün sıfırlanır') : t('Her gün {tutar}', { tutar: fmtMoney(g.dailyAmount) }));

function GroupCard({ group: g, branchNames, canManage, onAction, onCards }: { group: GiftGroup; branchNames: Map<string, string>; canManage: boolean; onAction(kind: GroupAction['kind']): void; onCards(): void }) {
  const rules = [
    g.branchIds.length ? g.branchIds.map((id) => branchNames.get(id) ?? t('Başka şube')).join(', ') : t('Bütün şubelerde geçer'),
    g.validDays ? t('{n} gün geçerli', { n: fmtNumber(g.validDays) }) : t('Süresiz'),
    daily(g), !!g.loadBonusBp && t('Yüklemeye {oran} bonus', { oran: fmtPct(g.loadBonusBp / 100, 2) }), g.smsRequired && t('SMS koduyla harcanır'),
  ].filter(Boolean).join(' · ');
  const stat = (label: string, value: string) => <Box key={label}><Typography variant="body2" color="text.secondary">{label}</Typography><Typography sx={NUM}>{value}</Typography></Box>;
  return (
    <Card variant="outlined" component="article" aria-label={g.name} sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <CardContent sx={{ flex: 1 }}>
        <Stack direction="row" justifyContent="space-between" spacing={1}>
          <Typography component="h2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{g.name}</Typography>
          {g.archived && <StatusBadge status="locked" label={t('Kaldırıldı')} />}
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{rules}</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 1 }}>
          {stat(t('Kart'), fmtNumber(g.cards))}
          {stat(t('Kartlarda duran para'), fmtMoney(g.balance))}
          {stat(t('Yüklenen para'), fmtMoney(g.loaded))}
          {stat(t('Bedelsiz verilen'), fmtMoney(g.granted))}
          {stat(t('Harcanan'), fmtMoney(g.spent))}
        </Box>
      </CardContent>
      <CardActions disableSpacing sx={{ flexWrap: 'wrap' }}>
        <Button sx={touch} onClick={onCards} aria-label={t('{ad} grubunun kartları', { ad: g.name })}>{t('Kartlar')}</Button>
        {canManage && !g.archived && (
          <>
            <Button sx={touch} onClick={() => onAction('generate')}>{t('Kart üret')}</Button>
            <Button sx={touch} onClick={() => onAction('import')}>{t('Dosyadan ekle')}</Button>
            {g.cards > 0 && <Button sx={touch} onClick={() => onAction('grant')}>{t('Bakiye ver')}</Button>}
            <Button sx={touch} onClick={() => onAction('edit')}>{t('Düzenle')}</Button>
          </>
        )}
        {canManage && <Button sx={touch} color={g.archived ? 'primary' : 'error'} onClick={() => onAction('archive')}>{g.archived ? t('Geri al') : t('Kaldır')}</Button>}
      </CardActions>
    </Card>
  );
}

function Pages({ page, total, pageSize, onChange }: { page: number; total: number; pageSize: number; onChange(p: number): void }) {
  const count = Math.ceil(total / pageSize);
  return count > 1 ? <Pagination sx={{ mt: 2 }} count={count} page={page} onChange={(_, p) => onChange(p)} /> : null;
}

const State = ({ c }: { c: GiftCard }) => <StatusBadge status={GIFT_STATE[c.state].status} label={t(GIFT_STATE[c.state].label)} />;

/** Son 90 günde kartla gelen hesaplar ve kartlarda duran para. */
function Results({ businessId, onCards }: { businessId: string; onCards(state: GiftCardFilter): void }) {
  const { data: r, error, refetch } = useGiftResults(businessId, true);
  if (error) return <ErrorAlert error={error} onRetry={() => void refetch()} />;
  if (!r || (!r.bills && !r.idle.cards && !r.expiring.cards)) return null;
  const waiting = (state: keyof typeof GIFT_WAITING, text: string, action: string) => (
    <Stack key={state} direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
      <Typography>{text}</Typography>
      <Button sx={touch} onClick={() => onCards(state)} aria-label={action}>{t('Kartları göster')}</Button>
    </Stack>
  );
  return (
    <Card variant="outlined" component="section" aria-labelledby="kart-sonucu" sx={{ mb: 2 }}>
      <CardContent>
        <Typography id="kart-sonucu" component="h2" fontWeight={600} gutterBottom>{t('Kartların sonucu')}</Typography>
        {r.bills > 0 && <Typography>
          {t('Son {gun} günde {n} hesap hediye kartıyla ödendi: karttan {kart}, kartın üstüne {ek}.', { gun: r.days, n: fmtNumber(r.bills), kart: fmtMoney(r.card), ek: fmtMoney(r.extra) })}
          {r.extraBills > 0 && ` ${t('{n} hesapta kartın üstüne ödeme yapıldı, ortalama {ort}.', { n: fmtNumber(r.extraBills), ort: fmtMoney(Math.round(r.extra / r.extraBills)) })}`}
        </Typography>}
        {r.expiring.cards > 0 && waiting('EXPIRING', t('{n} kartın süresi {gun} gün içinde doluyor, üstünde {tutar} var. Sahiplerine haber verin.', { n: fmtNumber(r.expiring.cards), gun: r.expiring.days, tutar: fmtMoney(r.expiring.balance) }), t('Süresi dolacak kartları göster'))}
        {r.idle.cards > 0 && waiting('IDLE', t('{n} kart {gun} gündür kullanılmadı, üstünde {tutar} duruyor.', { n: fmtNumber(r.idle.cards), gun: r.idle.days, tutar: fmtMoney(r.idle.balance) }), t('Uzun süredir duran kartları göster'))}
      </CardContent>
    </Card>
  );
}

function CardsTab({ businessId, groupId, groupSelect, first, waiting }: { businessId: string; groupId: string; groupSelect: React.ReactNode; /** Açılıştaki süzgeç. */ first: GiftCardFilter | ''; /** Sunucu duran ve süresi dolacak kartları süzebiliyor. */ waiting: boolean }) {
  const [state, setState] = useState<GiftCardFilter | ''>(first);
  const [search, setSearch] = useState('');
  const [paging, setPaging] = useState({ key: '', page: 1 });
  const [open, setOpen] = useState<GiftCard | null>(null);
  const filter = { businessId, groupId, state, q: useDebounced(search.trim(), 300) };
  // Süzgeç değişince ilk sayfaya dönülür.
  const key = JSON.stringify(filter);
  const page = paging.key === key ? paging.page : 1;
  const q = useGiftCards({ ...filter, page });
  const filtered = !!(groupId || state || search.trim());
  return (
    <>
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={t('Süzgeçler')} data-tour="h-hediye-suzgec">
        {groupSelect}
        <TextField select size="small" label={t('Durum')} value={state} onChange={(e) => setState(e.target.value as typeof state)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          {(['ACTIVE', 'BLOCKED', 'EXPIRED'] as const).map((s) => <MenuItem key={s} value={s}>{t(GIFT_STATE[s].label)}</MenuItem>)}
          {waiting && (['EXPIRING', 'IDLE'] as const).map((s) => <MenuItem key={s} value={s}>{t(GIFT_WAITING[s])}</MenuItem>)}
        </TextField>
        <TextField size="small" label={t('Kart ara')} placeholder={t('Numara, ad ya da telefon')} value={search} onChange={(e) => setSearch(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <ExportButtons pdf name="hediye-kartlari" path={`${GIFT_ROOT}/cards/export${financeQs(filter)}`} disabled={!q.data?.total} />
      </FilterRow>
      <ResponsiveTable
        label={t('Hediye kartları')} rows={q.data?.items ?? []} rowKey={(c) => c.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()}
        empty={<EmptyState title={filtered ? t('Süzgece uyan kart yok') : t('Henüz kart yok')} text={filtered ? undefined : t('Gruplar sekmesinden kart üretin ya da elinizdeki kartları dosyadan ekleyin.')} />}
        card={(c) => ({ label: c.number, title: cardNo(c.number), subtitle: [c.groupName, c.holderName].filter(Boolean).join(' · '), amount: fmtMoney(c.balance), badge: <State c={c} />, fields: [{ label: t('Son gün'), value: c.expiresOn ? fmtDate(c.expiresOn) : t('Süresiz') }], onOpen: () => setOpen(c) })}
      >
        <TableContainer>
          <Table size="small" aria-label={t('Hediye kartları')}>
            <TableHead><TableRow><TableCell>{t('Kart numarası')}</TableCell><TableCell>{t('Grup')}</TableCell><TableCell>{t('Kart sahibi')}</TableCell><TableCell align="right">{t('Bakiye')}</TableCell><TableCell>{t('Son gün')}</TableCell><TableCell>{t('Durum')}</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {q.data?.items.map((c) => (
                <TableRow key={c.id} hover>
                  <TableCell sx={NUM}>{cardNo(c.number)}</TableCell>
                  <TableCell>{c.groupName}</TableCell>
                  <TableCell>{c.holderName ?? '–'}</TableCell>
                  <TableCell align="right" sx={NUM}>{fmtMoney(c.balance)}</TableCell>
                  <TableCell>{c.expiresOn ? fmtDate(c.expiresOn) : t('Süresiz')}</TableCell>
                  <TableCell><State c={c} /></TableCell>
                  <TableCell align="right"><Button size="small" onClick={() => setOpen(c)} aria-label={t('{no} numaralı kartı aç', { no: c.number })}>{t('Aç|eylem')}</Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
      {q.data && <Pages {...q.data} onChange={(p) => setPaging({ key, page: p })} />}
      {open && <CardDialog card={open} businessId={businessId} canManage={!!q.data?.canManage} onChanged={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}

function MovementsTab({ businessId, groupId, groupSelect, branches }: { businessId: string; groupId: string; groupSelect: React.ReactNode; branches: { id: string; name: string }[] }) {
  const { range, setRange, error } = useRange(30);
  const [branchId, setBranchId] = useState('');
  const [kind, setKind] = useState<GiftKind | ''>('');
  const [paging, setPaging] = useState({ key: '', page: 1 });
  const filter = { businessId, groupId, branchId, kind, ...range };
  const key = JSON.stringify(filter);
  const q = useGiftMovements({ ...filter, page: paging.key === key ? paging.page : 1 }, !error);
  const all = { select: { displayEmpty: true }, inputLabel: { shrink: true } };
  return (
    <>
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={t('Süzgeçler')}>
        {groupSelect}
        {branches.length > 1 && (
          <TextField select size="small" label={t('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} slotProps={all}>
            <MenuItem value="">{t('Bütün şubeler')}</MenuItem>
            {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
          </TextField>
        )}
        <TextField select size="small" label={t('İşlem')} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} slotProps={all}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          {(Object.keys(GIFT_KIND) as GiftKind[]).map((k) => <MenuItem key={k} value={k}>{t(GIFT_KIND[k])}</MenuItem>)}
        </TextField>
        <DayField label={t('Başlangıç')} value={range.from} onChange={(from) => setRange({ ...range, from })} />
        <DayField label={t('Bitiş')} value={range.to} onChange={(to) => setRange({ ...range, to })} />
        <ExportButtons pdf name="hediye-karti-hareketleri" path={`${GIFT_ROOT}/movements/export${financeQs(filter)}`} disabled={!!error || !q.data?.total} />
      </FilterRow>
      {error ? <ErrorAlert error={new Error(error)} /> : (
        <>
          {!!q.data?.totals.length && (
            <Grid container spacing={1.5} sx={{ mb: 2 }}>
              {q.data.totals.map((x) => <Grid key={x.kind} size={{ xs: 6, md: 2 }}><StatTile label={t(GIFT_KIND[x.kind])} value={fmtMoney(x.amount)} note={t('{n} işlem', { n: fmtNumber(x.count) })} /></Grid>)}
            </Grid>
          )}
          <ResponsiveTable
            label={t('Kart hareketleri')} rows={q.data?.items ?? []} rowKey={(m) => m.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} empty={t('Bu aralıkta hareket yok.')}
            card={(m) => ({ title: t(GIFT_KIND[m.kind]), subtitle: [cardNo(m.cardNumber ?? ''), m.holderName].filter(Boolean).join(' · '), amount: fmtMoney(m.amount), fields: [{ label: t('Tarih'), value: fmtDateTime(m.createdAt) }, { label: t('Bakiye'), value: fmtMoney(m.balanceAfter) }, { label: t('Kişi'), value: m.byName }, m.ticketNumber ? { label: t('Adisyon'), value: `#${m.ticketNumber}` } : null, m.note ? { label: t('Not'), value: m.note } : null] })}
          >
            <TableContainer>
              <Table size="small" aria-label={t('Kart hareketleri')}>
                <TableHead><TableRow>{[t('Tarih'), t('Kart numarası'), t('İşlem'), t('Adisyon'), t('Kişi'), t('Not')].map((h) => <TableCell key={h}>{h}</TableCell>)}<TableCell align="right">{t('Tutar')}</TableCell><TableCell align="right">{t('Bakiye')}</TableCell></TableRow></TableHead>
                <TableBody>
                  {q.data?.items.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell>{fmtDateTime(m.createdAt)}</TableCell>
                      <TableCell sx={NUM}>{cardNo(m.cardNumber ?? '')}</TableCell>
                      <TableCell>{t(GIFT_KIND[m.kind])}{m.methodLabel ? ` · ${t(m.methodLabel)}` : ''}{m.reversed ? ` · ${t('geri alındı')}` : ''}</TableCell>
                      <TableCell>{m.ticketNumber ? `#${m.ticketNumber}` : '–'}</TableCell>
                      <TableCell>{m.byName}</TableCell>
                      <TableCell sx={{ overflowWrap: 'anywhere' }}>{m.note ?? ''}</TableCell>
                      <TableCell align="right" sx={NUM}>{fmtMoney(m.amount)}</TableCell>
                      <TableCell align="right" sx={NUM}>{fmtMoney(m.balanceAfter)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </ResponsiveTable>
          {q.data && <Pages {...q.data} onChange={(p) => setPaging({ key, page: p })} />}
        </>
      )}
    </>
  );
}

export function GiftCardsPage() {
  const scope = useLedgerBranches();
  // İşletme değişince seçili grup, açık pencere ve sayfa sıfırlanır.
  return <Content key={scope.businessId ?? ''} scope={scope} />;
}

function Content({ scope }: { scope: ReturnType<typeof useLedgerBranches> }) {
  const { businessId } = scope;
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((k) => k === params.get('sekme')) ?? 'gruplar';
  const [groupId, setGroupId] = useState('');
  const [first, setFirst] = useState<GiftCardFilter | ''>('');
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [action, setAction] = useState<GroupAction | null>(null);
  const q = useGiftGroups(businessId, archived);
  const archive = useAccountMutation((api, g: GiftGroup) => api.patch(`${GIFT_ROOT}/groups/${g.id}`, { archived: !g.archived }), GIFT_INVALIDATE);
  const archiveOnce = useOnce(archive);
  const branches = scope.branches.filter((b) => b.businessId === businessId);
  const names = new Map(branches.map((b) => [b.id, b.name]));
  const go = (v: TabKey) => setParams((p) => { p.set('sekme', v); return p; }, { replace: true });
  const close = () => setAction(null);
  const canManage = !!q.data?.canManage;
  const groupSelect = (
    <TextField select size="small" label={t('Grup')} value={groupId} onChange={(e) => setGroupId(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
      <MenuItem value="">{t('Bütün gruplar')}</MenuItem>
      {q.data?.items.map((g) => <MenuItem key={g.id} value={g.id}>{g.name}</MenuItem>)}
    </TextField>
  );
  return (
    <>
      <PageHeader
        title={t('Hediye kartları')}
        subtitle={t('Hediye ve ön ödemeli kartları hazırlayın, bakiyelerini izleyin. Karta para yükleme ve kartla ödeme satış ekranında yapılır.')}
        action={canManage && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>{t('Kart grubu ekle')}</Button>}
      />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}><BusinessSelect businesses={scope.businesses} value={businessId} onChange={scope.setBusinessId} /></Stack>
      <ErrorAlert error={scope.scope.error ?? q.error} onRetry={() => void q.refetch()} />
      {(scope.scope.isPending || (q.isPending && !!businessId)) && <Loading />}
      {businessId && q.data && (
        <>
          <Tabs value={tab} onChange={(_, v: TabKey) => { setFirst(''); go(v); }} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }} data-tour="h-hediye-sekmeler">
            <Tab value="gruplar" label={t('Gruplar')} />
            <Tab value="kartlar" label={t('Kartlar')} />
            <Tab value="hareketler" label={t('Hareketler')} />
          </Tabs>
          {tab === 'gruplar' && (
            <>
              {q.data.results && <Results businessId={businessId} onCards={(state) => { setGroupId(''); setFirst(state); go('kartlar'); }} />}
              <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2 }}>
                {q.data.items.length > 0 && <Typography>{t('Kartlarda duran toplam para: {tutar}', { tutar: fmtMoney(q.data.balance) })}</Typography>}
                <FormControlLabel control={<Switch checked={archived} onChange={(e) => setArchived(e.target.checked)} />} label={t('Kaldırılanları göster')} />
              </Stack>
              {q.data.items.length === 0 ? (
                <EmptyState
                  title={t('Henüz kart grubu yok')}
                  text={t('Grup, kartların kuralını belirler: hangi şubelerde geçer, kaç gün geçerlidir. Önce grubu ekleyin, sonra kartları üretin.')}
                  action={canManage && <Button variant="contained" onClick={() => setCreating(true)}>{t('Kart grubu ekle')}</Button>}
                />
              ) : (
                <Grid container spacing={2} data-tour="h-hediye-gruplar">
                  {q.data.items.map((g) => (
                    <Grid key={g.id} size={{ xs: 12, md: 6, lg: 4 }}>
                      <GroupCard group={g} branchNames={names} canManage={canManage} onCards={() => { setGroupId(g.id); setFirst(''); go('kartlar'); }} onAction={(kind) => { archive.reset(); setAction({ kind, group: g }); }} />
                    </Grid>
                  ))}
                </Grid>
              )}
            </>
          )}
          {tab === 'kartlar' && <CardsTab businessId={businessId} groupId={groupId} groupSelect={groupSelect} first={first} waiting={!!q.data.results} />}
          {tab === 'hareketler' && <MovementsTab businessId={businessId} groupId={groupId} groupSelect={groupSelect} branches={branches} />}
          {(creating || action?.kind === 'edit') && <GroupDialog group={action?.group ?? null} businessId={businessId} branches={branches} smsEnabled={q.data.smsEnabled} loadBonus={!!q.data.acceptsLoadBonus} onClose={() => { setCreating(false); close(); }} />}
          {action?.kind === 'generate' && <GenerateDialog group={action.group} businessId={businessId} onClose={close} />}
          {action?.kind === 'import' && <ImportDialog group={action.group} onClose={close} />}
          {action?.kind === 'grant' && <GrantDialog group={action.group} onClose={close} />}
          <ConfirmDialog
            open={action?.kind === 'archive'}
            title={action?.group.archived ? t('Grup geri alınsın mı?') : t('Grup kaldırılsın mı?')}
            text={action?.group.archived ? t('“{ad}” grubunun kartları yeniden kullanılabilir.', { ad: action.group.name }) : t('“{ad}” grubunun kartları kasada geçmez olur. Kartlarında müşteri parası duran grup kaldırılamaz.', { ad: action?.group.name ?? '' })}
            confirmLabel={action?.group.archived ? t('Geri al') : t('Kaldır')}
            danger={!action?.group.archived}
            busy={archive.isPending} error={archive.error}
            onConfirm={() => action && archiveOnce(action.group, close)}
            onClose={close}
          />
        </>
      )}
    </>
  );
}
