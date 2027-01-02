/**
 * Ürün rapor grupları (38. aşama): kendi ürün kümeleriniz ve muhasebe grup
 * kodu. Ürün raporlarında süzgeç ve gruplama olarak kullanılır. Gruplar
 * silinmez; arşivlenir ve geri alınır.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import {
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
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
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { useDs } from '../../../design/ds';
import { useAccountMutation } from '../../../lib/queries';
import { type ReportGroup, REPORTS_PATH, SALES_REPORT_INVALIDATE, useGroupProducts, useReportGroups } from '../../../lib/salesReports';
import { useDebounced } from '../../../lib/useDebounced';
import { t, tx } from '../../../i18n';

const types = { PRODUCT: tx('Ürün sayısı'), OPTION: tx('Opsiyon sayısı'), BOTH: tx('Her ikisi') } as const;
interface Draft {
  reportType: keyof typeof types;
  id: string | null;
  name: string;
  accountingCode: string;
  description: string;
  items: { key: string; name: string }[];
}

const emptyDraft = (): Draft => ({ id: null, reportType: 'PRODUCT', name: '', accountingCode: '', description: '', items: [] });
const draftOf = (g: ReportGroup): Draft => ({ id: g.id, reportType: g.reportType ?? 'PRODUCT', name: g.name, accountingCode: g.accountingCode ?? '', description: g.description ?? '', items: g.items });

function GroupDialog({ initial, onClose }: { initial: Draft; onClose(): void }) {
  const ds = useDs();
  const [draft, setDraft] = useState(initial);
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim(), 300);
  const products = useGroupProducts(term);
  const save = useAccountMutation((api, d: Draft) => {
    const body = { reportType: d.reportType, name: d.name.trim(), accountingCode: d.accountingCode.trim() || undefined, description: d.description.trim() || undefined, items: d.items.map(i => ({ name: i.name, ...(i.key.startsWith('c:') && { code: i.key.slice(2) }) })) };
    return d.id ? api.patch(`/sales-report-groups/${d.id}`, body) : api.post('/sales-report-groups', body);
  }, SALES_REPORT_INVALIDATE);
  const picked = new Set(draft.items.map((i) => i.key));
  const toggle = (p: { key: string; name: string }) => setDraft((d) => ({ ...d, items: picked.has(p.key) ? d.items.filter((i) => i.key !== p.key) : [...d.items, { key: p.key, name: p.name }] }));
  const nameError = draft.name.trim() ? null : t('Grup adı yazın.');
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{draft.id ? t('Rapor grubunu düzenle') : t('Yeni rapor grubu')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField label={t('Grup adı')} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required autoFocus slotProps={{ htmlInput: { maxLength: 80 } }} />
          <TextField select label={t('Rapor türü')} value={draft.reportType} onChange={e => setDraft({ ...draft, reportType: e.target.value as Draft['reportType'] })}>
            {Object.entries(types).map(([key, label]) => <MenuItem key={key} value={key}>{t(label)}</MenuItem>)}
          </TextField>
          <TextField label={t('Muhasebe grup kodu')} value={draft.accountingCode} onChange={(e) => setDraft({ ...draft, accountingCode: e.target.value })} helperText={t('İsteğe bağlı. Ör. 600.01')} slotProps={{ htmlInput: { maxLength: 40 } }} />
          <TextField label={t('Açıklama')} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Box>
            <Typography sx={{ fontWeight: 600, fontSize: 14, mb: 1 }}>{t('Gruptaki ürünler ({n})', { n: draft.items.length })}</Typography>
            {draft.items.length > 0 && (
              <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mb: 1.5 }}>
                {draft.items.map((i) => (
                  <Chip key={i.key} size="small" label={i.name} onDelete={() => toggle(i)} />
                ))}
              </Stack>
            )}
            <TextField size="small" fullWidth label={t('Ürün ara')} value={q} onChange={(e) => setQ(e.target.value)} helperText={t('Son 180 günde satışı olan ürünler listelenir.')} />
            <Box sx={{ mt: 1, maxHeight: 220, overflowY: 'auto', border: `1px solid ${ds.line}`, borderRadius: 2, px: 1.5 }} role="group" aria-label={t('Ürünler')}>
              {products.isLoading && <Typography sx={{ py: 1.5, color: 'text.secondary' }}>{t('Yükleniyor')}</Typography>}
              {products.data?.length === 0 && <Typography sx={{ py: 1.5, color: 'text.secondary' }}>{t('Bu aramaya uyan ürün yok.')}</Typography>}
              {(products.data ?? []).map((p) => (
                <FormControlLabel
                  key={p.key}
                  sx={{ display: 'flex', mr: 0 }}
                  control={<Checkbox size="small" checked={picked.has(p.key)} onChange={() => toggle(p)} />}
                  label={
                    <span>
                      {p.name}
                      {p.category && (
                        <Box component="span" sx={{ color: 'text.secondary', ml: 1, fontSize: 12.5 }}>
                          {p.category}
                        </Box>
                      )}
                    </span>
                  }
                />
              ))}
            </Box>
            <ErrorAlert error={products.error} />
          </Box>
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!!nameError || save.isPending} onClick={() => save.mutate(draft, { onSuccess: onClose })}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function ReportGroupsPage() {
  const ds = useDs();
  const [archived, setArchived] = useState(false);
  const list = useReportGroups(archived);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [toArchive, setToArchive] = useState<ReportGroup | null>(null);
  const archive = useAccountMutation((api, id: string) => api.delete(`/sales-report-groups/${id}`), SALES_REPORT_INVALIDATE);
  const restore = useAccountMutation((api, id: string) => api.post(`/sales-report-groups/${id}/restore`), SALES_REPORT_INVALIDATE);
  const canManage = !!list.data?.canManage;
  const [desc, setDesc] = useState(false);
  const groups = [...(list.data?.groups ?? [])].sort((a, b) => (desc ? -1 : 1) * a.name.localeCompare(b.name, 'tr'));

  return (
    <Box>
      <Button component={RouterLink} to={REPORTS_PATH} size="small" startIcon={<ArrowBackIcon />} sx={{ mb: 0.5, ml: -0.5 }}>
        {t('Satış raporları')}
      </Button>
      <PageHeader
        title={t('Ürün rapor grupları')}
        subtitle={t('Ürünleri kendi başlıklarınız altında toplayın (ör. sıcak içecekler, kampanya ürünleri) ve muhasebe grup kodu verin. Satış sayıları, zaman kırılımı ve personel satış tablosunda süzgeç ve gruplama olarak kullanılır.')}
        action={
          canManage ? (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDraft(emptyDraft())}>
              {t('Yeni grup')}
            </Button>
          ) : undefined
        }
      />
      <details>
        <summary>{t('Rapor grubu rehberi')}</summary>
        <Typography variant="body2">{t('Satış kategorisi kasadaki yerleşimi belirler. Bir rapor grubuna farklı kategorilerden ürünler ekleyebilirsiniz. Rapor türünde ürünleri, opsiyonları veya ikisini birlikte izleme tercihinizi belirtin.')}</Typography>
      </details>
      <Tabs value={archived ? 1 : 0} onChange={(_, value) => setArchived(value === 1)} sx={{ mb: 2 }}>
        <Tab label={t('Aktif')} />
        <Tab label={t('Arşiv')} />
      </Tabs>
      {list.isLoading && <Loading />}
      <ErrorAlert error={list.error ?? restore.error} onRetry={list.error ? () => void list.refetch() : undefined} />
      {list.data && !canManage && (
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          {t('Rapor grupları hesap genelindedir; düzenlemek için satış yönetimi yetkisinin hesap kapsamında olması gerekir.')}
        </Typography>
      )}
      {list.data && groups.length === 0 && (
        <EmptyState
          title={archived ? t('Arşivde grup yok') : t('Henüz rapor grubu yok')}
          text={archived ? t('Arşivlediğiniz gruplar burada durur ve geri alınabilir.') : t('İlk grubunuzu kurun; ürün raporlarını o gruba göre süzebilir ve toplayabilirsiniz.')}
          action={!archived && canManage ? <Button variant="contained" onClick={() => setDraft(emptyDraft())}>{t('Yeni grup')}</Button> : undefined}
        />
      )}
      {groups.length > 0 && (
        <TableContainer sx={{ border: `1px solid ${ds.line}`, borderRadius: 2, bgcolor: 'background.paper' }}>
          <Table size="small" aria-label={t('Rapor grupları')}>
            <TableHead>
              <TableRow>
                <TableCell sortDirection={desc ? 'desc' : 'asc'}><Button onClick={() => setDesc(!desc)}>{t('Ada göre')}{' '}{desc ? '↓' : '↑'}</Button></TableCell>
                <TableCell>{t('Muhasebe kodu')}</TableCell>
                <TableCell>{t('Ürünler')}</TableCell>
                <TableCell align="right">{t('İşlem|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {groups.map((g) => (
                <TableRow key={g.id}>
                  <TableCell>
                    <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{g.name}</Typography>
                    <Chip size="small" label={t(types[g.reportType ?? 'PRODUCT'])} />
                    {g.description && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{g.description}</Typography>}
                  </TableCell>
                  <TableCell>{g.accountingCode ?? '–'}</TableCell>
                  <TableCell sx={{ maxWidth: 420 }}>
                    {g.items.length === 0 ? (
                      <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{t('Ürün eklenmemiş')}</Typography>
                    ) : (
                      <Typography sx={{ fontSize: 13 }}>
                        {g.items.slice(0, 6).map((i) => i.name).join(', ')}
                        {g.items.length > 6 ? ' ' + t('ve {n} ürün daha', { n: g.items.length - 6 }) : ''}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {!archived && g.reportType !== 'OPTION' && (
                      <Button size="small" component={RouterLink} to={`${REPORTS_PATH}/sell-counts?groupId=${g.id}`}>
                        {t('Raporu aç')}
                      </Button>
                    )}
                    {!archived && (g.reportType === 'OPTION' || g.reportType === 'BOTH') && (
                      <Button size="small" component={RouterLink} to={`${REPORTS_PATH}/product-options?groupId=${g.id}`}>{t('Opsiyonları aç')}</Button>
                    )}
                    {canManage && !archived && (
                      <>
                        <Button size="small" onClick={() => setDraft(draftOf(g))}>
                          {t('Düzenle')}
                        </Button>
                        <Button size="small" color="inherit" onClick={() => setToArchive(g)}>
                          {t('Arşivle')}
                        </Button>
                      </>
                    )}
                    {canManage && archived && (
                      <Button size="small" disabled={restore.isPending} onClick={() => restore.mutate(g.id)}>
                        {t('Geri al|arşiv')}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {draft && <GroupDialog initial={draft} onClose={() => setDraft(null)} />}
      <ConfirmDialog
        open={!!toArchive}
        title={t('Grup arşivlensin mi?')}
        text={toArchive ? t('"{name}" raporlarda süzgeç ve gruplama olarak görünmez. Arşiv sekmesinden geri alabilirsiniz.', { name: toArchive.name }) : ''}
        confirmLabel={t('Arşivle')}
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => toArchive && archive.mutate(toArchive.id, { onSuccess: () => setToArchive(null) })}
        onClose={() => setToArchive(null)}
      />
    </Box>
  );
}
