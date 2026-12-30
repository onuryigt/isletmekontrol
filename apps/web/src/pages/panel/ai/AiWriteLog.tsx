/**
 * Dış asistanın yazma işlemleri: taslak olarak yazılan fatura, tahsilat ve
 * vardiyalar ile onay bekleyen cari kart önerileri. Öneri burada onaylanınca
 * uygulanır; yazılan taslak (henüz kesinleşmediyse) geri alınabilir.
 */
import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Box,
  Button,
  FormControlLabel,
  MenuItem,
  Pagination,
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
import { useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { AI_INVALIDATE, type AiWriteAction, canUndo, partyDiff, useWriteActions, WRITE_STATUS_TONE, type WriteFilter, type WriteStatus, writeQuery } from '../../../lib/ai';
import { saveBlob } from '../../../lib/download';
import { fmtDateTime } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { t, tx } from '../../../i18n';

type Act = 'approve' | 'reject' | 'undo';

const STATUS_OPTIONS: { value: WriteStatus | ''; label: string }[] = [
  { value: '', label: tx('Hepsi') },
  { value: 'PENDING', label: tx('Onay bekliyor') },
  { value: 'APPLIED', label: tx('Yazıldı') },
  { value: 'REJECTED', label: tx('Reddedildi') },
  { value: 'UNDONE', label: tx('Geri alındı') },
  { value: 'FAILED', label: tx('Yazılamadı') },
];

function Details({ a }: { a: AiWriteAction }) {
  if (a.kind === 'PARTY_UPDATE') {
    const diff = partyDiff(a);
    return (
      <Box component="ul" sx={{ m: 0, pl: 2 }} aria-label={t('Önerilen değişiklikler')}>
        {diff.map((d) => (
          <Typography key={d.field} component="li" variant="caption">
            {d.label}: {d.before} → <b>{d.after}</b>
          </Typography>
        ))}
      </Box>
    );
  }
  if (a.details?.length) {
    // Tedarikçisi boş eşleme kuralı her tedarikçiye uygulanır.
    const wide = (field: string) => (a.kind === 'LINE_MATCH' && field === 'supplierPartyId' && !a.payload.supplierPartyId) || (field === 'supplierName' && !a.payload.supplierName);
    return (
      <Box component="dl" aria-label={t('Öneri ayrıntısı')} sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: 1.5 }}>
        {a.details.map((d) => (
          <Box key={d.field} sx={{ display: 'contents' }}>
            <Typography component="dt" variant="caption" color="text.secondary">{d.label}</Typography>
            <Typography component="dd" variant="caption" sx={{ m: 0, overflowWrap: 'anywhere', ...(wide(d.field) && { fontWeight: 700, color: 'warning.dark' }) }}>{d.value}</Typography>
          </Box>
        ))}
      </Box>
    );
  }
  return null;
}

/** Yer, okunur alanlar, hata ve karar verenler; tabloda ve telefondaki kartta aynı. */
function Notes({ a }: { a: AiWriteAction }) {
  return (
    <>
      {a.target && (
        <Typography variant="caption" color="text.secondary" display="block">
          {t('Yer: {yer}', { yer: a.target })}
        </Typography>
      )}
      <Details a={a} />
      {a.error && (
        <Typography variant="caption" color="error">
          {a.error}
        </Typography>
      )}
      {a.decidedBy && (
        <Typography variant="caption" color="text.secondary" display="block">
          {a.status === 'REJECTED' ? t('Reddeden: {kisi}', { kisi: a.decidedBy }) : t('Onaylayan: {kisi}', { kisi: a.decidedBy })}
        </Typography>
      )}
      {a.undoneBy && (
        <Typography variant="caption" color="text.secondary" display="block">
          {t('Geri alan: {kisi}', { kisi: a.undoneBy })}
        </Typography>
      )}
    </>
  );
}

export function AiWriteLog() {
  const { api, view } = useSession();
  const locked = !!view;
  const [all, setAll] = useState(false);
  const [status, setStatus] = useState<WriteStatus | ''>('');
  const [page, setPage] = useState(1);
  const [f, setF] = useState<Pick<WriteFilter, 'from' | 'to' | 'kind' | 'decidedById'>>({});
  const narrow = (patch: typeof f) => { setF({ ...f, ...patch }); setPage(1); };
  const list = useWriteActions({ all, status, page, ...f });
  const kept = useRef(list.data);
  if (list.data) kept.current = list.data;
  const [confirm, setConfirm] = useState<{ act: Act; a: AiWriteAction } | null>(null);
  // Pencere kapanırken içerik boşalıp başka işlemin metnine dönmesin: son onay kapanana dek gösterilir.
  const lastConfirm = useRef(confirm);
  if (confirm) lastConfirm.current = confirm;
  const shown = confirm ?? lastConfirm.current;
  const [exportError, setExportError] = useState<unknown>(null);
  const act = useAccountMutation((a, v: { act: Act; id: string }) => a.post<{ ok: boolean; path?: string | null }>(`/ai/write-actions/${v.id}/${v.act}`, {}), AI_INVALIDATE);

  const exportFile = async (format: 'csv' | 'xlsx') => {
    setExportError(null);
    try {
      const q = writeQuery({ all, status, ...f });
      const out = await api.download(`/ai/write-actions/export${q ? `${q}&` : '?'}format=${format}`, `yapay-zeka-yazma-islemleri.${format}`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setExportError(e);
    }
  };

  if (list.isPending && !kept.current) return <Loading rows={3} />;
  // Geçersiz tarih aralığında süzgeçler yerinde kalsın; kişi düzeltebilsin.
  const d = list.data ?? kept.current;
  if (!d) return <ErrorAlert error={list.error} onRetry={() => list.refetch()} />;
  const pages = Math.max(1, Math.ceil(d.total / d.pageSize));

  const actions = (a: AiWriteAction) => (
    <>
      {a.status === 'PENDING' && (
        <>
          <Button size="small" variant="contained" disabled={locked} onClick={() => setConfirm({ act: 'approve', a })}>
            {t('Onayla')}
          </Button>
          <Button size="small" disabled={locked} onClick={() => setConfirm({ act: 'reject', a })}>
            {t('Reddet')}
          </Button>
        </>
      )}
      {a.path && (
        <Button size="small" component={RouterLink} to={a.path}>
          {t('Aç')}
        </Button>
      )}
      {canUndo(a) && (
        <Button size="small" color="error" disabled={locked} onClick={() => setConfirm({ act: 'undo', a })}>
          {t('Geri al')}
        </Button>
      )}
    </>
  );

  return (
    <SectionCard
      title={t('Son yazma işlemleri')}
      subtitle={t('Bağlı asistanların yazdığı taslaklar ve onayınızı bekleyen öneriler. Taslaklar kesinleşmez; ilgili ekrandan kontrol edip onaya gönderirsiniz.')}
      action={
        <Stack direction="row" spacing={1}>
          <Button size="small" startIcon={<DownloadIcon />} onClick={() => exportFile('csv')}>
            {t('CSV')}
          </Button>
          <Button size="small" startIcon={<DownloadIcon />} onClick={() => exportFile('xlsx')}>
            {t('Excel')}
          </Button>
        </Stack>
      }
    >
      {d.pending > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('{n} öneri onayınızı bekliyor.', { n: d.pending })}
        </Alert>
      )}
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
        <TextField
          select
          size="small"
          label={t('Durum')}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as WriteStatus | '');
            setPage(1);
          }}
          sx={{ minWidth: 180 }}
        >
          {STATUS_OPTIONS.map((o) => (
            <MenuItem key={o.value || 'all'} value={o.value}>
              {t(o.label)}
            </MenuItem>
          ))}
        </TextField>
        {d.kinds && (
          <>
            <TextField select size="small" label={t('İşlem türü')} value={f.kind ?? ''} onChange={(e) => narrow({ kind: e.target.value as WriteFilter['kind'] })} sx={{ minWidth: 180 }}>
              <MenuItem value="">{t('Hepsi')}</MenuItem>
              {d.kinds.map((k) => <MenuItem key={k.key} value={k.key}>{k.label}</MenuItem>)}
            </TextField>
            {!!d.deciders?.length && (
              <TextField select size="small" label={t('Karar veren')} value={f.decidedById ?? ''} onChange={(e) => narrow({ decidedById: e.target.value })} sx={{ minWidth: 160 }}>
                <MenuItem value="">{t('Hepsi')}</MenuItem>
                {d.deciders.map((x) => <MenuItem key={x.id} value={x.id}>{x.name}</MenuItem>)}
              </TextField>
            )}
            <TextField type="date" size="small" label={t('Başlangıç')} value={f.from ?? ''} onChange={(e) => narrow({ from: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
            <TextField type="date" size="small" label={t('Bitiş')} value={f.to ?? ''} onChange={(e) => narrow({ to: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          </>
        )}
        {d.canManage && (
          <FormControlLabel
            control={
              <Switch
                checked={all}
                onChange={(e) => {
                  setAll(e.target.checked);
                  setPage(1);
                }}
              />
            }
            label={t('Hesaptaki herkesin işlemleri')}
          />
        )}
      </Stack>
      <ErrorAlert error={act.error ?? exportError ?? list.error} />
      {d.items.length === 0 ? (
        <EmptyState title={t('Yazma işlemi yok')} text={t('Bir bağlantıda yazmayı açtığınızda asistanın yazdığı taslaklar burada görünür.')} />
      ) : (
        <ResponsiveTable
          label={t('Son yazma işlemleri')}
          rows={d.items}
          rowKey={(a) => a.id}
          card={(a) => ({
            title: a.summary,
            subtitle: [fmtDateTime(a.createdAt), a.kindLabel, a.connectionName, all && a.personName].filter(Boolean).join(' · '),
            badge: (
              <>
                <StatusBadge status={WRITE_STATUS_TONE[a.status]} label={a.statusLabel} />
                <Notes a={a} />
              </>
            ),
            actions: a.status === 'PENDING' || a.path || canUndo(a) ? actions(a) : undefined,
          })}
        >
          <TableContainer>
            <Table size="small" aria-label={t('Son yazma işlemleri')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Zaman')}</TableCell>
                  <TableCell>{t('Kaynak')}</TableCell>
                  <TableCell>{t('İşlem|olay')}</TableCell>
                  <TableCell>{t('Özet')}</TableCell>
                  <TableCell>{t('Durum')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {d.items.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(a.createdAt)}</TableCell>
                    <TableCell>
                      {a.connectionName}
                      {all ? ` · ${a.personName}` : ''}
                    </TableCell>
                    <TableCell>{a.kindLabel}</TableCell>
                    <TableCell sx={{ minWidth: 260 }}>
                      <Typography variant="body2">{a.summary}</Typography>
                      <Notes a={a} />
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={WRITE_STATUS_TONE[a.status]} label={a.statusLabel} />
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {actions(a)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </ResponsiveTable>
      )}
      {pages > 1 && <Pagination sx={{ mt: 2 }} count={pages} page={page} onChange={(_e, p) => setPage(p)} />}
      <ConfirmDialog
        open={!!confirm}
        title={shown?.act === 'approve' ? t('Öneri onaylansın mı?') : shown?.act === 'reject' ? t('Öneri reddedilsin mi?') : t('İşlem geri alınsın mı?')}
        text={
          shown?.act === 'approve'
            ? t('"{ozet}" uygulanır. Onay sizin adınıza denetim kaydına yazılır.', { ozet: shown.a.summary })
            : shown?.act === 'reject'
              ? t('"{ozet}" uygulanmaz.', { ozet: shown?.a.summary })
              : shown?.a.kind === 'LINE_MATCH'
                ? t('Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.')
              : shown?.a.kind === 'LINE_MATCH_UPDATE'
                ? t('Eşleşme önceki stok kartına, birimine ve çarpanına döner. Önceden kesilmiş faturalar değişmez.')
              : shown?.a.kind === 'LINE_MATCH_REMOVE'
                ? t('Kaldırılan eşleşme yeniden kullanılır.')
              : shown?.a.kind === 'STOCK_COST'
                ? t('Girilen maliyet iptal edilir. Daha yeni maliyet yoksa kart önceki maliyetine döner.')
              : shown?.a.kind === 'RECIPE_UPDATE'
                ? t('Reçetenin malzemeleri önceki hâline döner. Önceki satışların stok düşümü değişmez.')
              : shown?.a.kind === 'OPTION_RECIPE'
                ? t('Seçeneğin malzemeleri her üründe önceki hâline döner. Önceki satışların stok düşümü değişmez.')
              : shown?.a.kind === 'STOCK_ITEM'
                ? t('Açılan stok kartı arşive taşınır.')
              : shown?.a.kind === 'STOCK_CATEGORY'
                ? t('Açılan stok kategorisi arşive taşınır.')
              : shown?.a.kind === 'RECIPE'
                ? t('Kurulan reçete arşive taşınır. Önceki satışların stok düşümü değişmez.')
              : shown?.a.kind === 'PARTY_CREATE'
                ? t('Açılan cari kart arşive taşınır.')
                : shown?.a.kind === 'PARTY_UPDATE'
                  ? t('Cari karttaki değişen alanlar önceki değerlerine döner.')
                  : t('Taslak silinir. Onaya gönderilmiş ya da onaylanmış belge geri alınamaz.')
        }
        confirmLabel={shown?.act === 'approve' ? t('Onayla') : shown?.act === 'reject' ? t('Reddet') : t('Geri al')}
        danger={shown?.act !== 'approve'}
        busy={act.isPending}
        onConfirm={() => confirm && act.mutate({ act: confirm.act, id: confirm.a.id }, { onSuccess: () => setConfirm(null) })}
        onClose={() => setConfirm(null)}
      />
    </SectionCard>
  );
}
