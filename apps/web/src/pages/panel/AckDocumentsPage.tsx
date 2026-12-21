/**
 * Belge onayları, yönetici sayfası (45. aşama): onaya sunulan sözleşme,
 * yönetmelik ve talimatlar; her belgede kimin onayladığı, kimin beklediği.
 */
import AddIcon from '@mui/icons-material/Add';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import {
  Box,
  Button,
  Card,
  Grid,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { AckDocumentStatus, AckDocumentSummary } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { Meter, StatTile, StatusBadge } from '../../components/ui';
import { dsOf } from '../../design/ds';
import { ACK_DOC_STATUS, ACK_PANEL_PATH } from '../../lib/ackDocuments';
import { fmtDate } from '../../lib/format';
import { useAckDocuments, useAckOptions } from '../../lib/queries';
import { useDebounced } from '../../lib/useDebounced';
import { AckDocumentEditor } from './AckDocumentEditor';
import { t as translate } from '../../i18n';

type StatusFilter = AckDocumentStatus | 'ALL';

export function AckDocumentsPage() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [creating, setCreating] = useState(false);
  const list = useAckDocuments({ status: status === 'ALL' ? undefined : status, type: type || undefined, q: q || undefined });
  const options = useAckOptions();
  const data = list.data;
  const filtered = status !== 'ALL' || !!type || !!q;

  return (
    <>
      <PageHeader
        title={translate('Belge onayları')}
        subtitle={translate('Sözleşme, yönetmelik ve talimatları personele okutun; kimin, hangi sürümü, ne zaman onayladığını kayıt altında tutun.')}
        action={
          data?.canCreate && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
              {translate('Yeni belge')}
            </Button>
          )
        }
      />
      <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
      {data && (
        <Grid container spacing={2} sx={{ mb: 2 }} data-tour="h-belge-onay-ozet">
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Yayındaki belge')} value={String(data.totals.published)} note={data.totals.draft ? translate('{n} taslak', { n: data.totals.draft }) : undefined} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Bekleyen onay')} value={String(data.totals.pending)} note={translate('kişi ve belge bazında')} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label={translate('Süresi geçen|gecikme')}
              value={String(data.totals.overdue)}
              note={data.totals.overdue ? <StatusBadge status="critical" label={translate('Hatırlatma gerekli')} /> : translate('geciken yok')}
            />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label={translate('Yanıt bekleyen soru')}
              value={String(data.totals.openResponses)}
              note={data.totals.openResponses ? <StatusBadge status="behind" label={translate('Yanıtlanmalı')} /> : translate('açık soru yok')}
            />
          </Grid>
        </Grid>
      )}

      <Card sx={{ p: 2, mb: 2 }} data-tour="h-belge-onay-suzgec">
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <ToggleButtonGroup size="small" exclusive value={status} onChange={(_, v: StatusFilter | null) => v && setStatus(v)} aria-label={translate('Belge durumu')}>
            <ToggleButton value="ALL">{translate('Tümü')}</ToggleButton>
            <ToggleButton value="PUBLISHED">{translate('Yayında|durum')}</ToggleButton>
            <ToggleButton value="DRAFT">{translate('Taslak')}</ToggleButton>
            <ToggleButton value="ARCHIVED">{translate('Arşiv')}</ToggleButton>
          </ToggleButtonGroup>
          <TextField select size="small" label={translate('Tür')} value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">{translate('Bütün türler')}</MenuItem>
            {(options.data?.types ?? []).map((t) => (
              <MenuItem key={t.id} value={t.id}>
                {t.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label={translate('Başlıkta ara')} value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 220 }} />
        </Stack>
      </Card>

      {list.isPending ? (
        <Loading />
      ) : !data || data.documents.length === 0 ? (
        !list.error && (
          <EmptyState
            icon={<DescriptionIcon />}
            title={filtered ? translate('Bu süzgece uyan belge yok') : translate('Henüz belge hazırlanmadı')}
            text={
              filtered
                ? translate('Durum, tür ya da arama seçimini değiştirin.')
                : translate('İş sözleşmesi eki, personel yönetmeliği ya da hijyen talimatı gibi bir belge hazırlayın; personel telefonundan okuyup onaylasın.')
            }
            action={
              !filtered &&
              data?.canCreate && (
                <Button variant="outlined" onClick={() => setCreating(true)}>
                  {translate('İlk belgeyi hazırla')}
                </Button>
              )
            }
          />
        )
      ) : (
        <Card>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Belge')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  <TableCell>{translate('Hedef kitle')}</TableCell>
                  <TableCell sx={{ minWidth: 190 }}>{translate('Onay ilerlemesi')}</TableCell>
                  <TableCell align="right">{translate('Bekleyen')}</TableCell>
                  <TableCell align="right">{translate('Süresi geçen|gecikme')}</TableCell>
                  <TableCell>{translate('Son onay günü')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.documents.map((d) => (
                  <TableRow key={d.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`${ACK_PANEL_PATH}/${d.id}`)}>
                    <TableCell>
                      <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>
                        {d.title}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {[d.type?.name, d.currentVersion ? translate('Sürüm {number}', { number: d.currentVersion.number }) : null, d.openResponses ? translate('{openResponses} yanıt bekleyen soru', { openResponses: d.openResponses }) : null]
                          .filter(Boolean)
                          .join(' · ') || translate('Tür seçilmedi')}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <DocStatus doc={d} />
                    </TableCell>
                    <TableCell>
                      {d.audienceSummary}
                      {d.status !== 'DRAFT' && (
                        <Typography variant="body2" color="text.secondary">
                          {translate('{n} kişi', { n: d.audienceCount })}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <ProgressCell doc={d} />
                    </TableCell>
                    <TableCell align="right">{d.progress ? d.progress.pending + d.progress.rejected : ''}</TableCell>
                    <TableCell align="right" sx={(t) => (d.progress?.overdue ? { color: dsOf(t).crit, fontWeight: 600 } : {})}>
                      {d.progress ? d.progress.overdue : ''}
                    </TableCell>
                    <TableCell>{d.dueDate ? fmtDate(d.dueDate) : d.requiresConfirmation ? translate('Süre yok') : ''}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2, maxWidth: 760 }}>
        {options.data?.legalNote}
      </Typography>
      {creating && (
        <AckDocumentEditor
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            navigate(`${ACK_PANEL_PATH}/${id}`);
          }}
        />
      )}
    </>
  );
}

export function DocStatus({ doc }: { doc: Pick<AckDocumentSummary, 'status' | 'hasDraft'> }) {
  const s = ACK_DOC_STATUS[doc.status];
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
      <StatusBadge status={s.status} label={translate(s.label)} />
      {doc.hasDraft && <StatusBadge status="info" label={translate('Yayınlanmamış değişiklik')} />}
    </Stack>
  );
}

export function ProgressCell({ doc }: { doc: Pick<AckDocumentSummary, 'progress' | 'status' | 'requiresConfirmation' | 'title'> }) {
  if (doc.status === 'DRAFT') return <Typography color="text.secondary">{translate('Yayınlanmadı')}</Typography>;
  if (!doc.requiresConfirmation || !doc.progress) return <Typography color="text.secondary">{translate('Bilgilendirme, onay istenmiyor')}</Typography>;
  const p = doc.progress;
  return (
    <Box>
      <Meter value={p.confirmed} max={Math.max(p.total, 1)} label={translate('{title}: onaylayanların oranı', { title: doc.title })} />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        {translate('{onaylayan} / {toplam} kişi · %{oran}', { onaylayan: p.confirmed, toplam: p.total, oran: p.percent })}
      </Typography>
    </Box>
  );
}
