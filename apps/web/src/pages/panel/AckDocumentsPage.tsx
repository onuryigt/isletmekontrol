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
        title="Belge onayları"
        subtitle="Sözleşme, yönetmelik ve talimatları personele okutun; kimin, hangi sürümü, ne zaman onayladığını kayıt altında tutun."
        action={
          data?.canCreate && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
              Yeni belge
            </Button>
          )
        }
      />
      <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
      {data && (
        <Grid container spacing={2} sx={{ mb: 2 }} data-tour="h-belge-onay-ozet">
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Yayındaki belge" value={String(data.totals.published)} note={data.totals.draft ? `${data.totals.draft} taslak` : undefined} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Bekleyen onay" value={String(data.totals.pending)} note="kişi ve belge bazında" />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label="Süresi geçen"
              value={String(data.totals.overdue)}
              note={data.totals.overdue ? <StatusBadge status="critical" label="Hatırlatma gerekli" /> : 'geciken yok'}
            />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label="Yanıt bekleyen soru"
              value={String(data.totals.openResponses)}
              note={data.totals.openResponses ? <StatusBadge status="behind" label="Yanıtlanmalı" /> : 'açık soru yok'}
            />
          </Grid>
        </Grid>
      )}

      <Card sx={{ p: 2, mb: 2 }} data-tour="h-belge-onay-suzgec">
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <ToggleButtonGroup size="small" exclusive value={status} onChange={(_, v: StatusFilter | null) => v && setStatus(v)} aria-label="Belge durumu">
            <ToggleButton value="ALL">Tümü</ToggleButton>
            <ToggleButton value="PUBLISHED">Yayında</ToggleButton>
            <ToggleButton value="DRAFT">Taslak</ToggleButton>
            <ToggleButton value="ARCHIVED">Arşiv</ToggleButton>
          </ToggleButtonGroup>
          <TextField select size="small" label="Tür" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">Bütün türler</MenuItem>
            {(options.data?.types ?? []).map((t) => (
              <MenuItem key={t.id} value={t.id}>
                {t.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label="Başlıkta ara" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 220 }} />
        </Stack>
      </Card>

      {list.isPending ? (
        <Loading />
      ) : !data || data.documents.length === 0 ? (
        !list.error && (
          <EmptyState
            icon={<DescriptionIcon />}
            title={filtered ? 'Bu süzgece uyan belge yok' : 'Henüz belge hazırlanmadı'}
            text={
              filtered
                ? 'Durum, tür ya da arama seçimini değiştirin.'
                : 'İş sözleşmesi eki, personel yönetmeliği ya da hijyen talimatı gibi bir belge hazırlayın; personel telefonundan okuyup onaylasın.'
            }
            action={
              !filtered &&
              data?.canCreate && (
                <Button variant="outlined" onClick={() => setCreating(true)}>
                  İlk belgeyi hazırla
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
                  <TableCell>Belge</TableCell>
                  <TableCell>Durum</TableCell>
                  <TableCell>Hedef kitle</TableCell>
                  <TableCell sx={{ minWidth: 190 }}>Onay ilerlemesi</TableCell>
                  <TableCell align="right">Bekleyen</TableCell>
                  <TableCell align="right">Süresi geçen</TableCell>
                  <TableCell>Son onay günü</TableCell>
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
                        {[d.type?.name, d.currentVersion ? `Sürüm ${d.currentVersion.number}` : null, d.openResponses ? `${d.openResponses} yanıt bekleyen soru` : null]
                          .filter(Boolean)
                          .join(' · ') || 'Tür seçilmedi'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <DocStatus doc={d} />
                    </TableCell>
                    <TableCell>
                      {d.audienceSummary}
                      {d.status !== 'DRAFT' && (
                        <Typography variant="body2" color="text.secondary">
                          {d.audienceCount} kişi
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
                    <TableCell>{d.dueDate ? fmtDate(d.dueDate) : d.requiresConfirmation ? 'Süre yok' : ''}</TableCell>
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
      <StatusBadge status={s.status} label={s.label} />
      {doc.hasDraft && <StatusBadge status="info" label="Yayınlanmamış değişiklik" />}
    </Stack>
  );
}

export function ProgressCell({ doc }: { doc: Pick<AckDocumentSummary, 'progress' | 'status' | 'requiresConfirmation' | 'title'> }) {
  if (doc.status === 'DRAFT') return <Typography color="text.secondary">Yayınlanmadı</Typography>;
  if (!doc.requiresConfirmation || !doc.progress) return <Typography color="text.secondary">Bilgilendirme, onay istenmiyor</Typography>;
  const p = doc.progress;
  return (
    <Box>
      <Meter value={p.confirmed} max={Math.max(p.total, 1)} label={`${doc.title}: onaylayanların oranı`} />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        {p.confirmed} / {p.total} kişi · %{p.percent}
      </Typography>
    </Box>
  );
}
