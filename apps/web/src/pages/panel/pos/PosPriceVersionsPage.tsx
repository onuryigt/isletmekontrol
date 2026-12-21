/**
 * Fiyat versiyonları listesi: durum süzgeci, açık taslağa geçiş, ayar
 * çekmecesi ("fiyatları versiyonla yayınla"). Ayar açıkken panelden girilen
 * fiyatlar açık taslakta toplanır; taslak birlikte hemen ya da ileri tarihte
 * yayınlanır.
 */
import HistoryEduOutlinedIcon from '@mui/icons-material/HistoryEduOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import { Alert, Box, Button, Card, Chip, Drawer, FormControlLabel, IconButton, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDateTime } from '../../../lib/format';
import {
  priceVersionPath,
  PRICE_VERSIONS_INVALIDATE,
  type PriceVersion,
  usePriceVersions,
  VERSION_STATUS_BADGE,
  VERSION_STATUS_LABEL,
  VERSION_STATUSES,
  versionTitle,
  type VersionStatus,
} from '../../../lib/posPriceVersions';
import { useAccountMutation } from '../../../lib/queries';
import { BusinessPicker, NoUnits, useNarrow, usePosBusiness } from './common';

export function PosPriceVersionsPage() {
  const ds = useDs();
  const narrow = useNarrow();
  const navigate = useNavigate();
  const { units, businessId, setBusinessId } = usePosBusiness();
  const [status, setStatus] = useState<VersionStatus | ''>('');
  const [drawer, setDrawer] = useState(false);
  const list = usePriceVersions(businessId, status);
  const open = useAccountMutation((api, id: string) => api.post<PriceVersion & { created: boolean }>('/pos/price-versions', { businessId: id }), PRICE_VERSIONS_INVALIDATE);

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const data = list.data;

  const openDraft = () => {
    if (data?.draftId) return navigate(priceVersionPath(data.draftId));
    if (businessId) open.mutate(businessId, { onSuccess: (v) => navigate(priceVersionPath(v.id)) });
  };

  return (
    <>
      <PageHeader
        title="Fiyat versiyonları"
        subtitle="Fiyat değişikliklerini bir taslakta toplayıp bütün şubelere birlikte, hemen ya da seçtiğiniz anda yayınlayın."
        action={
          businessId && (
            <Stack direction="row" spacing={1}>
              <IconButton data-tour="menu-fiyat-ayar" aria-label="Fiyat versiyonu ayarları" onClick={() => setDrawer(true)} sx={{ border: `1px solid ${ds.line}` }}>
                <SettingsOutlinedIcon />
              </IconButton>
              <Button variant="contained" onClick={openDraft} disabled={open.isPending || !data}>
                {data?.draftId ? 'Açık taslağa git' : 'Yeni taslak'}
              </Button>
            </Stack>
          )
        }
      />
      {!businessId ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} alignItems="center" flexWrap="wrap" useFlexGap>
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={setBusinessId} />
          </Stack>
          {data && !data.enabled && (
            <Alert severity="info" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={() => setDrawer(true)}>Ayarı aç</Button>}>
              Fiyat versiyonu kapalı: panelde girilen fiyatlar kaydedildiği anda geçer. Açarsanız fiyatlar önce taslakta toplanır.
            </Alert>
          )}
          <Stack direction="row" spacing={1} sx={{ mb: 2, overflowX: 'auto', pb: 0.5 }} role="group" aria-label="Durum süzgeci" data-tour="menu-fiyat-durum">
            <Chip label="Tümü" color={status === '' ? 'primary' : 'default'} variant={status === '' ? 'filled' : 'outlined'} onClick={() => setStatus('')} aria-pressed={status === ''} />
            {VERSION_STATUSES.map((s) => (
              <Chip key={s} label={VERSION_STATUS_LABEL[s]} color={status === s ? 'primary' : 'default'} variant={status === s ? 'filled' : 'outlined'} onClick={() => setStatus(s)} aria-pressed={status === s} />
            ))}
          </Stack>
          <ErrorAlert error={open.error} />
          {list.isError ? (
            <ErrorAlert error={list.error} onRetry={() => list.refetch()} />
          ) : !data ? (
            <Loading label="Versiyonlar yükleniyor" />
          ) : data.versions.length === 0 ? (
            <EmptyState
              icon={<HistoryEduOutlinedIcon />}
              title={status ? `${VERSION_STATUS_LABEL[status]} durumunda versiyon yok` : 'Henüz fiyat versiyonu yok'}
              text={status ? 'Başka bir durum seçin.' : 'Yeni bir taslak açıp ürün fiyatlarını ekleyin; hazır olduğunda birlikte yayınlayın.'}
              action={!status && <Button variant="outlined" onClick={openDraft} disabled={open.isPending}>Yeni taslak</Button>}
            />
          ) : (
            <Card variant="outlined">
              {narrow ? (
                <Stack component="ul" aria-label="Fiyat versiyonları" sx={{ listStyle: 'none', m: 0, p: 0 }} divider={<Box sx={{ borderTop: `1px solid ${ds.line}` }} />}>
                  {data.versions.map((v) => (
                    <Box key={v.id} component="li">
                      <Box component={RouterLink} to={priceVersionPath(v.id)} sx={{ display: 'block', p: 1.5, color: 'inherit', textDecoration: 'none', minHeight: 44 }}>
                        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                          <Typography sx={{ fontWeight: 600 }} noWrap>
                            {versionTitle(v)}
                          </Typography>
                          <StatusBadge status={VERSION_STATUS_BADGE[v.status]} label={VERSION_STATUS_LABEL[v.status]} />
                        </Stack>
                        <Typography sx={{ fontSize: 12, color: ds.ink3, mt: 0.5 }}>
                          {v.itemCount} kalem · {whenText(v)}
                        </Typography>
                      </Box>
                    </Box>
                  ))}
                </Stack>
              ) : (
                <Table aria-label="Fiyat versiyonları">
                  <TableHead>
                    <TableRow>
                      <TableCell>Versiyon</TableCell>
                      <TableCell>Durum</TableCell>
                      <TableCell align="right">Kalem</TableCell>
                      <TableCell>Zaman</TableCell>
                      <TableCell>Hazırlayan</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.versions.map((v) => (
                      <TableRow key={v.id} hover>
                        <TableCell sx={{ fontWeight: 600 }}>
                          <Box component={RouterLink} to={priceVersionPath(v.id)} sx={{ color: 'inherit' }}>
                            {versionTitle(v)}
                          </Box>
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={VERSION_STATUS_BADGE[v.status]} label={VERSION_STATUS_LABEL[v.status]} />
                        </TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {v.itemCount}
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{whenText(v)}</TableCell>
                        <TableCell>{v.publishedByName || v.createdByName || '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Card>
          )}
          <SettingsDrawer open={drawer} businessId={businessId} enabled={!!data?.enabled} onClose={() => setDrawer(false)} />
        </>
      )}
    </>
  );
}

function whenText(v: PriceVersion): string {
  if (v.status === 'SCHEDULED' && v.effectiveAt) return `${fmtDateTime(v.effectiveAt)} için zamanlandı`;
  if ((v.status === 'PUBLISHED' || v.status === 'FAILED') && v.publishedAt) return `${fmtDateTime(v.publishedAt)} yayınlandı`;
  return `Son değişiklik ${fmtDateTime(v.updatedAt)}`;
}

function SettingsDrawer({ open, businessId, enabled, onClose }: { open: boolean; businessId: string; enabled: boolean; onClose(): void }) {
  const save = useAccountMutation((api, on: boolean) => api.put('/pos/price-versions/setting', { businessId, enabled: on }), PRICE_VERSIONS_INVALIDATE);
  return (
    <Drawer anchor="right" open={open} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 420 }, p: 2.5 }, role: 'dialog', 'aria-labelledby': 'pv-settings-title' } as object }}>
      <Typography id="pv-settings-title" variant="h6" component="h2" sx={{ mb: 2 }}>
        Fiyat versiyonu ayarları
      </Typography>
      <FormControlLabel
        control={<Switch checked={enabled} disabled={save.isPending} onChange={(e) => save.mutate(e.target.checked)} />}
        label="Fiyatları versiyonla yayınla"
      />
      <Typography sx={{ fontSize: 14, mt: 1.5 }} component="div">
        <Box component="p" sx={{ mt: 0 }}>
          Açıkken ürün formunda, şube fiyatında, toplu fiyatta ve Excel ile fiyatta girilen fiyat hemen geçmez; tek açık taslağa eklenir. Taslağı gözden geçirip etki analiziyle birlikte hemen ya da ileri bir tarihte yayınlarsınız; bütün kasalar yeni fiyatı kendiliğinden alır.
        </Box>
        <Box component="p">Hemen geçenler: yeni ürünün ilk fiyatı (Excel ile ürün içe aktarma dahil), KDV oranı, şube fiyatının kaldırılması (merkez fiyatına dönüş) ve satış durumu.</Box>
        <Box component="p" sx={{ mb: 0 }}>Kapatırsanız açık taslak silinmez; buradan yayınlayabilir ya da atabilirsiniz.</Box>
      </Typography>
      <ErrorAlert error={save.error} />
      <Button onClick={onClose} sx={{ mt: 2, alignSelf: 'flex-start' }}>
        Kapat
      </Button>
    </Drawer>
  );
}
