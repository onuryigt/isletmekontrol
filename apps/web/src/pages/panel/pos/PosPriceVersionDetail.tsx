/**
 * Fiyat versiyonu detayı: kalemler (arama, kapsam sekmeleri), taslağa kalem
 * ekleme/düzenleme/silme (ürün, şube ya da şubenin kanal fiyatı), yayın penceresi (hemen ya da ileri tarih, etki
 * analizi ve uyarılar), zamanlamayı kaldırma, taslağı atma.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import PlaylistAddOutlinedIcon from '@mui/icons-material/PlaylistAddOutlined';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { type FormEvent, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { localToIso, nextHourLocal } from '../../../lib/posCatalog';
import { usePosMenu } from '../../../lib/posPanel';
import {
  changePct,
  channelLabel,
  filterLines,
  lineInputProblem,
  lineScopeText,
  type LineScope,
  pctText,
  PRICE_CHANNELS,
  PRICE_VERSIONS_INVALIDATE,
  PRICE_VERSIONS_PATH,
  type PriceVersionDetail,
  type PriceVersionLine,
  scheduleProblem,
  usePriceVersion,
  usePriceVersionImpact,
  VERSION_STATUS_BADGE,
  VERSION_STATUS_LABEL,
  versionTitle,
  warningText,
} from '../../../lib/posPriceVersions';
import { useAccountMutation } from '../../../lib/queries';
import { useNarrow } from './common';
import { VersionReachCard } from './VersionReachCard';
import { t, currentLocale, withSign } from '../../../i18n';
import { mark, richText } from './richText';

export function PosPriceVersionDetail() {
  const { id } = useParams<{ id: string }>();
  const q = usePriceVersion(id);
  if (q.isError) return <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Loading label={t('Versiyon yükleniyor')} />;
  return <Detail data={q.data} />;
}

function Detail({ data }: { data: PriceVersionDetail }) {
  const ds = useDs();
  const narrow = useNarrow();
  const navigate = useNavigate();
  const v = data.version;
  const draft = v.status === 'DRAFT';
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<LineScope>('all');
  const [editing, setEditing] = useState<LineDraft | null>(null);
  const [publish, setPublish] = useState(false);
  const [confirm, setConfirm] = useState<'discard' | 'unschedule' | null>(null);
  const [removing, setRemoving] = useState<PriceVersionLine | null>(null);
  const remove = useAccountMutation((api, lineId: string) => api.delete(`/pos/price-versions/${v.id}/items/${lineId}`), PRICE_VERSIONS_INVALIDATE);
  const discard = useAccountMutation((api) => api.delete(`/pos/price-versions/${v.id}`), PRICE_VERSIONS_INVALIDATE);
  const unschedule = useAccountMutation((api) => api.post(`/pos/price-versions/${v.id}/unschedule`, {}), PRICE_VERSIONS_INVALIDATE);

  const scopes = useMemo(() => {
    const ids = new Set(data.items.map((l) => l.branchId).filter((b): b is string => !!b));
    return data.branches.filter((b) => ids.has(b.id));
  }, [data]);
  const lines = filterLines(data.items, query, scope);
  const busy = discard.isPending || unschedule.isPending;

  return (
    <>
      <Button component={RouterLink} to={PRICE_VERSIONS_PATH} startIcon={<ArrowBackIcon />} size="small" sx={{ mb: 1 }}>
        {t('Fiyat versiyonları')}
      </Button>
      <PageHeader
        title={versionTitle(v)}
        subtitle={subtitle(data)}
        action={
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {draft && (
              <>
                <Button variant="contained" onClick={() => setPublish(true)} disabled={!data.items.length || busy}>
                  {t('Yayınla')}
                </Button>
                <Button color="error" onClick={() => setConfirm('discard')} disabled={busy}>
                  {t('Taslağı at')}
                </Button>
              </>
            )}
            {v.status === 'SCHEDULED' && (
              <Button variant="outlined" onClick={() => setConfirm('unschedule')} disabled={busy}>
                {t('Zamanlamayı kaldır')}
              </Button>
            )}
          </Stack>
        }
      />
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
        <StatusBadge status={VERSION_STATUS_BADGE[v.status]} label={t(VERSION_STATUS_LABEL[v.status])} />
        <Typography sx={{ fontSize: 13, color: ds.ink3 }}>{t('{n} kalem', { n: data.items.length })}</Typography>
      </Stack>
      {v.failure && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {v.failure}
        </Alert>
      )}
      {v.status === 'PUBLISHED' && <VersionReachCard versionId={v.id} />}
      {draft && !data.enabled && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Fiyat versiyonu ayarı kapalı: yeni fiyatlar bu taslağa kendiliğinden düşmez. Buradan kalem ekleyip yayınlayabilirsiniz.')}
        </Alert>
      )}
      {draft && <LineForm key={editing ? `${editing.itemId}:${editing.branchId}:${editing.channel ?? ''}` : 'new'} detail={data} initial={editing} onDone={() => setEditing(null)} />}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1 }} alignItems={{ sm: 'center' }}>
        <TextField size="small" label={t('Kalem ara')} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Ürün, kod, kategori, şube')} sx={{ minWidth: { sm: 260 } }} />
      </Stack>
      {(scopes.length > 0 || data.items.some((l) => !l.branchId)) && (
        <Tabs value={scope} onChange={(_, s: LineScope) => setScope(s)} variant="scrollable" allowScrollButtonsMobile aria-label={t('Kapsam')} sx={{ mb: 1 }}>
          <Tab value="all" label={t('Tümü ({n})', { n: data.items.length })} />
          <Tab value="base" label={t('Merkez fiyatı ({n})', { n: data.items.filter((l) => !l.branchId).length })} />
          {data.items.some((l) => l.channel) && <Tab value="channel" label={t('Kanal fiyatları ({n})', { n: data.items.filter((l) => l.channel).length })} />}
          {scopes.map((b) => (
            <Tab key={b.id} value={b.id} label={`${b.name} (${data.items.filter((l) => l.branchId === b.id).length})`} />
          ))}
        </Tabs>
      )}
      <ErrorAlert error={remove.error} />
      {data.items.length === 0 ? (
        <EmptyState icon={<PlaylistAddOutlinedIcon />} title={t('Bu versiyonda kalem yok')} text={draft ? t('Yukarıdan ürün seçip yeni fiyatını girin. Ayar açıksa panelde girilen fiyatlar da buraya eklenir.') : undefined} />
      ) : lines.length === 0 ? (
        <EmptyState title={t('Aramaya uyan kalem yok')} text={t('Aramayı ya da kapsam sekmesini değiştirin.')} />
      ) : (
        <Card variant="outlined">
          {narrow ? (
            <Stack component="ul" aria-label={t('Kalemler|belge')} sx={{ listStyle: 'none', m: 0, p: 0 }} divider={<Box sx={{ borderTop: `1px solid ${ds.line}` }} />}>
              {lines.map((l) => (
                <Stack key={l.id} component="li" direction="row" spacing={1} alignItems="center" sx={{ p: 1.5 }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }} noWrap>
                      {l.name}
                    </Typography>
                    <Typography sx={{ fontSize: 12, color: ds.ink3 }}>{scopeText(l)}</Typography>
                    <Typography sx={{ fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>
                      {fmtMoney(shownOld(l, v.status))} → <b>{fmtMoney(l.newPrice)}</b> <Pct l={l} status={v.status} />
                    </Typography>
                  </Box>
                  {draft && <LineActions l={l} onEdit={() => setEditing({ itemId: l.itemId, branchId: l.branchId, channel: l.channel ?? null, price: l.newPrice })} onRemove={() => setRemoving(l)} />}
                </Stack>
              ))}
            </Stack>
          ) : (
            <TableContainer>
              <Table aria-label={t('Kalemler|belge')} size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Ürün')}</TableCell>
                    <TableCell>{t('Kapsam')}</TableCell>
                    <TableCell align="right">{draft ? t('Şu an') : t('Önceki|değer')}</TableCell>
                    <TableCell align="right">{t('Yeni')}</TableCell>
                    <TableCell align="right">{t('Değişim')}</TableCell>
                    {draft && (
                      <TableCell align="right">
                        <Box component="span" sx={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
                          {t('İşlem|eylem')}
                        </Box>
                      </TableCell>
                    )}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {lines.map((l) => (
                    <TableRow key={l.id} hover>
                      <TableCell>
                        <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{l.name}</Typography>
                        {(l.category || l.archived) && (
                          <Typography sx={{ fontSize: 12, color: l.archived ? 'error.main' : ds.ink3 }}>{l.archived ? t('Arşivde: yayından önce silin') : l.category}</Typography>
                        )}
                      </TableCell>
                      <TableCell>{scopeText(l)}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {fmtMoney(shownOld(l, v.status))}
                      </TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                        {fmtMoney(l.newPrice)}
                      </TableCell>
                      <TableCell align="right">
                        <Pct l={l} status={v.status} />
                      </TableCell>
                      {draft && (
                        <TableCell align="right">
                          <LineActions l={l} onEdit={() => setEditing({ itemId: l.itemId, branchId: l.branchId, channel: l.channel ?? null, price: l.newPrice })} onRemove={() => setRemoving(l)} />
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Card>
      )}

      {publish && <PublishDialog detail={data} onClose={() => setPublish(false)} />}
      <ConfirmDialog
        open={!!removing}
        title={t('Kalemi sil')}
        text={removing ? t('{name} ({scopeText}) bu taslaktan çıkarılsın mı? Fiyatı değişmez.', { name: removing.name, scopeText: scopeText(removing) }) : ''}
        confirmLabel={t('Sil')}
        busy={remove.isPending}
        error={remove.error}
        onClose={() => {
          setRemoving(null);
          remove.reset();
        }}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
      <ConfirmDialog
        open={confirm === 'discard'}
        title={t('Taslağı at')}
        text={t('{versionTitle} atılsın mı? Kalemler uygulanmaz; versiyon "Atıldı" olarak listede kalır.', { versionTitle: versionTitle(v) })}
        confirmLabel={t('Taslağı at')}
        busy={discard.isPending}
        error={discard.error}
        onClose={() => {
          setConfirm(null);
          discard.reset();
        }}
        onConfirm={() => discard.mutate(undefined, { onSuccess: () => navigate(PRICE_VERSIONS_PATH) })}
      />
      <ConfirmDialog
        open={confirm === 'unschedule'}
        title={t('Zamanlamayı kaldır')}
        text={t('{surum} {tarih} için bekleyen fiyatlar iptal edilsin mi? Versiyon taslağa döner, düzenleyip yeniden yayınlayabilirsiniz.', { surum: versionTitle(v), tarih: v.effectiveAt ? fmtDateTime(v.effectiveAt) : '' })}
        confirmLabel={t('Zamanlamayı kaldır')}
        busy={unschedule.isPending}
        error={unschedule.error}
        onClose={() => {
          setConfirm(null);
          unschedule.reset();
        }}
        onConfirm={() => unschedule.mutate(undefined, { onSuccess: () => setConfirm(null) })}
      />
    </>
  );
}

function subtitle(d: PriceVersionDetail): string {
  const v = d.version;
  if (v.status === 'SCHEDULED' && v.effectiveAt) return t('{tarih} anında bütün şubelerde birlikte uygulanacak.', { tarih: fmtDateTime(v.effectiveAt) });
  if ((v.status === 'PUBLISHED' || v.status === 'FAILED') && v.publishedAt) return (v.publishedByName ? t('{tarih} yayınlandı · {kisi}.', { tarih: fmtDateTime(v.publishedAt), kisi: v.publishedByName }) : t('{tarih} yayınlandı.', { tarih: fmtDateTime(v.publishedAt) }));
  if (v.status === 'DISCARDED') return t('Bu taslak atıldı; kalemleri uygulanmadı.');
  return t('Taslak: kalemler yayınlanana kadar fiyatları değiştirmez.');
}

const scopeText = (l: PriceVersionLine) => `${lineScopeText(l)}${l.inherited ? (l.channel ? t(' (şu an şube fiyatı)') : t(' (şu an merkez fiyatı)')) : ''}`;

type LineDraft = { itemId: string; branchId: string | null; channel: string | null; price: number };
/** Taslakta şu anki fiyat; yayınlanmış/zamanlanmışta yayın anındaki fiyat. */
const shownOld = (l: PriceVersionLine, status: string) => (status === 'DRAFT' ? l.currentPrice : l.oldPrice);

function Pct({ l, status }: { l: PriceVersionLine; status: string }) {
  const before = shownOld(l, status);
  const pct = changePct(before, l.newPrice);
  const big = pct === null ? l.newPrice > 0 : Math.abs(pct) >= 20;
  return (
    <Box component="span" sx={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', color: big ? 'warning.dark' : 'text.secondary', fontWeight: big ? 600 : 400 }}>
      {before === l.newPrice ? t('aynı') : pctText(pct)}
    </Box>
  );
}

function LineActions({ l, onEdit, onRemove }: { l: PriceVersionLine; onEdit(): void; onRemove(): void }) {
  return (
    <Stack direction="row" spacing={0.5} justifyContent="flex-end">
      <IconButton aria-label={t('{name} ({scopeText}): fiyatı düzenle', { name: l.name, scopeText: scopeText(l) })} onClick={onEdit} disabled={l.archived}>
        <EditOutlinedIcon />
      </IconButton>
      <IconButton aria-label={t('{name} ({scopeText}): kalemi sil', { name: l.name, scopeText: scopeText(l) })} onClick={onRemove}>
        <DeleteOutlineIcon />
      </IconButton>
    </Stack>
  );
}

/** Taslağa kalem ekleme ya da kalemin yeni fiyatını değiştirme. */
function LineForm({ detail, initial, onDone }: { detail: PriceVersionDetail; initial: LineDraft | null; onDone(): void }) {
  const menu = usePosMenu(detail.version.businessId);
  const items = useMemo(() => (menu.data?.items ?? []).filter((i) => !i.archived).sort((a, b) => a.name.localeCompare(b.name, 'tr')), [menu.data]);
  const [itemId, setItemId] = useState<string | null>(initial?.itemId ?? null);
  const [branchId, setBranchId] = useState<string>(initial?.branchId ?? '');
  // menu2: boş = ürün/şube fiyatı; dolu = şubenin o satış kanalındaki fiyatı (ör. paket servis).
  const [channel, setChannel] = useState<string>(initial?.channel ?? '');
  const [price, setPrice] = useState(initial ? tlInput(initial.price) : '');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: { itemId: string; branchId: string | null; channel: string | null; price: number }) => api.put<{ removed: boolean }>(`/pos/price-versions/${detail.version.id}/items`, body),
    PRICE_VERSIONS_INVALIDATE,
  );
  const item = items.find((i) => i.id === itemId);
  const branchPrice = item ? (branchId ? (item.branchPrices.find((p) => p.branchId === branchId)?.price ?? item.price) : item.price) : null;
  const deliveryPrice = item && branchId && channel === 'DELIVERY' ? (item.deliveryPrices?.find((p) => p.branchId === branchId)?.price ?? null) : null;
  const current = deliveryPrice ?? branchPrice;
  const hint =
    current === null ? ' ' : channel && branchId ? (deliveryPrice !== null ? t('Şu an {tutar} (kanal fiyatı)', { tutar: fmtMoney(current) }) : t('Kanal fiyatı yok; şu an şube fiyatı {tutar}', { tutar: fmtMoney(current) })) : t('Şu an {tutar}', { tutar: fmtMoney(current) });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const k = kurusOf(price);
    if (!itemId) return setProblem(t('Ürün seçin.'));
    if (k === null) return setProblem(t('Geçerli bir fiyat girin. Örnek: 45,50'));
    const p = lineInputProblem({ branchId: branchId || null, channel: channel || null, price: k });
    if (p) return setProblem(p);
    setProblem(null);
    save.mutate(
      { itemId, branchId: branchId || null, channel: channel || null, price: k },
      {
        onSuccess: (r) => {
          setProblem(r.removed ? t('Yeni fiyat şu anki fiyatla aynı olduğu için kalem kaldırıldı.') : null);
          setPrice('');
          if (initial) onDone();
          else setItemId(null);
        },
      },
    );
  };

  return (
    <Card variant="outlined" component="form" onSubmit={submit} aria-label={initial ? t('Kalemi düzenle') : t('Kalem ekle')} sx={{ p: 2, mb: 2 }}>
      <Typography component="h2" sx={{ fontWeight: 600, mb: 1.5 }}>
        {initial ? t('Kalemi düzenle') : t('Kalem ekle')}
      </Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'flex-start' }}>
        <Autocomplete
          options={items}
          loading={menu.isPending}
          disabled={!!initial}
          value={item ?? null}
          onChange={(_, it) => setItemId(it?.id ?? null)}
          getOptionLabel={(o) => (o.code ? `${o.name} (${o.code})` : o.name)}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          noOptionsText={t('Ürün bulunamadı')}
          loadingText={t('Ürünler yükleniyor')}
          sx={{ flex: 2, minWidth: 0 }}
          renderInput={(p) => <TextField {...p} size="small" label={t('Ürün')} />}
        />
        <TextField
          select
          size="small"
          label={t('Kapsam')}
          value={branchId}
          disabled={!!initial}
          onChange={(e) => {
            setBranchId(e.target.value);
            if (!e.target.value) setChannel('');
          }}
          sx={{ flex: 1, minWidth: 0 }}
        >
          <MenuItem value="">{t('Merkez fiyatı (bütün şubeler)')}</MenuItem>
          {detail.branches.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label={t('Fiyat türü')}
          value={channel}
          disabled={!!initial || !branchId}
          onChange={(e) => setChannel(e.target.value)}
          helperText={!branchId ? t('Kanal fiyatı için şube seçin') : ' '}
          sx={{ flex: 1, minWidth: 0 }}
        >
          <MenuItem value="">{t('Ürün fiyatı')}</MenuItem>
          {PRICE_CHANNELS.map((c) => (
            <MenuItem key={c} value={c}>
              {t('Kanal: {kanal}', { kanal: channelLabel(c) })}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          label={t('Yeni fiyat (₺)')}
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          helperText={hint}
          slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          sx={{ flex: 1, minWidth: 0 }}
        />
        <Stack direction="row" spacing={1}>
          <Button type="submit" variant="contained" disabled={save.isPending} sx={{ minHeight: 40 }}>
            {initial ? t('Kaydet') : t('Ekle')}
          </Button>
          {initial && (
            <Button onClick={onDone} sx={{ minHeight: 40 }}>
              {t('Vazgeç')}
            </Button>
          )}
        </Stack>
      </Stack>
      {menu.isError && <ErrorAlert error={menu.error} />}
      {problem && (
        <Alert severity="info" sx={{ mt: 1.5 }} role="status">
          {problem}
        </Alert>
      )}
      <ErrorAlert error={save.error} />
    </Card>
  );
}

const DAY_CHOICES = [7, 30, 90];

function PublishDialog({ detail, onClose }: { detail: PriceVersionDetail; onClose(): void }) {
  const v = detail.version;
  const [mode, setMode] = useState<'now' | 'later'>('now');
  const [when, setWhen] = useState(nextHourLocal());
  const [days, setDays] = useState(30);
  const [problem, setProblem] = useState<string | null>(null);
  const impact = usePriceVersionImpact(v.id, days);
  const publish = useAccountMutation((api, at: string | null) => api.post(`/pos/price-versions/${v.id}/publish`, { at }), PRICE_VERSIONS_INVALIDATE);
  const submit = () => {
    let at: string | null = null;
    if (mode === 'later') {
      at = localToIso(when);
      const p = scheduleProblem(at, detail.maxScheduleDays);
      if (p) return setProblem(p);
    }
    setProblem(null);
    publish.mutate(at, { onSuccess: onClose });
  };
  const total = impact.data?.total;
  return (
    <Dialog open onClose={publish.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="pv-publish-title">
      <DialogTitle id="pv-publish-title">{t('{surum} yayınla', { surum: versionTitle(v) })}</DialogTitle>
      <DialogContent>
        <RadioGroup value={mode} onChange={(e) => setMode(e.target.value as 'now' | 'later')} aria-label={t('Yayın zamanı')}>
          <FormControlLabel value="now" control={<Radio />} label={t('Hemen yayınla')} />
          <FormControlLabel value="later" control={<Radio />} label={t('Zamanla')} />
        </RadioGroup>
        {mode === 'later' && (
          <TextField
            type="datetime-local"
            size="small"
            label={t('Yayın zamanı')}
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            slotProps={{ inputLabel: { shrink: true } }}
            helperText={t('En çok {maxScheduleDays} gün sonrası. Zamanı gelince bütün kalemler birlikte uygulanır.', { maxScheduleDays: detail.maxScheduleDays })}
            sx={{ mt: 1, mb: 1 }}
          />
        )}
        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mt: 2, mb: 1 }}>
          <Typography component="h3" sx={{ fontWeight: 600 }}>
            {t('Etki analizi')}
          </Typography>
          <TextField select size="small" label={t('Satış dönemi')} value={days} onChange={(e) => setDays(Number(e.target.value))} sx={{ minWidth: 130 }}>
            {DAY_CHOICES.map((d) => (
              <MenuItem key={d} value={d}>
                {t('Son {n} gün', { n: d })}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
        {impact.isError ? (
          <ErrorAlert error={impact.error} onRetry={() => impact.refetch()} />
        ) : !impact.data || !total ? (
          <Loading label={t('Etki hesaplanıyor')} rows={2} />
        ) : (
          <Box aria-live="polite">
            <Typography sx={{ fontSize: 14 }}>
              {richText(t('Son {gun} günün satışı ({adet} adet) yeni fiyatlarla satılsaydı ciro {once} yerine {sonra} olurdu: {etki} ({oran}).', { gun: impact.data.days, adet: total.quantity.toLocaleString(currentLocale()), once: mark('once'), sonra: mark('sonra'), etki: mark('etki'), oran: pctText(total.changePct) }), {
                once: <b>{fmtMoney(total.before)}</b>,
                sonra: <b>{fmtMoney(total.after)}</b>,
                etki: (
                  <Box component="b" sx={{ color: total.impact < 0 ? 'error.main' : total.impact > 0 ? 'success.dark' : 'inherit' }}>
                    {withSign(total.impact > 0 ? '+' : '', fmtMoney(total.impact))}
                  </Box>
                ),
              })}
            </Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>{t('Tahmindir; satış adedinin fiyatla değişmediği varsayılır.')}</Typography>
            {impact.data.warnings.length > 0 && (
              <Stack spacing={1} sx={{ mt: 1.5 }}>
                {impact.data.warnings.map((w) => (
                  <Alert key={w.code} severity={w.code === 'BIG_CHANGE' ? 'warning' : 'info'}>
                    {warningText(w)}
                  </Alert>
                ))}
              </Stack>
            )}
          </Box>
        )}
        {problem && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {problem}
          </Alert>
        )}
        <ErrorAlert error={publish.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={publish.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={publish.isPending}>
          {mode === 'now' ? t('Şimdi yayınla') : t('Zamanla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
