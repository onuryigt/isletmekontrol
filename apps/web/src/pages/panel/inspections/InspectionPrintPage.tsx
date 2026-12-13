/**
 * Denetim raporu çıktısı: tek denetimin yazdırılabilir dökümü. Panel
 * kabuğunun dışında, açık zeminde açılır; tarayıcının yazdır penceresiyle
 * kâğıda ya da PDF'e alınır. Puan, bölümler, soru soru yanıtlar, notlar,
 * fotoğraflar ve düzeltici görevler yer alır.
 */
import PrintIcon from '@mui/icons-material/PrintOutlined';
import { Box, Button, Divider, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { PhotoThumb } from '../../../components/inspections/InspectionFill';
import { useDs } from '../../../design/ds';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { answerText, groupBySection, pctText, resultStatus, useInspection } from '../../../lib/inspections';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '180px 1fr' }, gap: { xs: 0, sm: 2 }, py: 0.4 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
        {children}
      </Typography>
    </Box>
  );
}

export function InspectionPrintPage() {
  const { id } = useParams<{ id: string }>();
  const q = useInspection(id);
  const ds = useDs();
  const d = q.data;
  const done = d?.status === 'COMPLETED';
  const score = d ? (done ? d.scorePct : d.live.pct) : null;

  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'background.default', py: { xs: 2, md: 4 }, px: 2, '@media print': { p: 0, bgcolor: 'transparent' } }}>
      <Box sx={{ maxWidth: 900, mx: 'auto' }}>
        <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mb: 2, displayPrint: 'none' }}>
          <Button variant="contained" startIcon={<PrintIcon />} onClick={() => window.print()} disabled={!d}>
            Yazdır ya da PDF olarak kaydet
          </Button>
        </Stack>
        <ErrorAlert error={q.error} />
        {q.isPending ? (
          <Loading />
        ) : d ? (
          <Box
            component="article"
            aria-label="Denetim raporu"
            sx={{ bgcolor: 'background.paper', border: `1px solid ${ds.line}`, borderRadius: 2, p: { xs: 2.5, md: 5 }, '@media print': { border: 'none', p: 0, borderRadius: 0 } }}
          >
            <Typography variant="body2" color="text.secondary">
              {d.businessName} › {d.branchName}
            </Typography>
            <Typography variant="h5" component="h1" sx={{ mt: 0.5 }}>
              {d.formName}
            </Typography>
            <Divider sx={{ my: 2 }} />
            <Row label="Denetim günü">{fmtDate(d.plannedDay)}</Row>
            <Row label="Durum">{resultStatus(d).label}{!done && d.status !== 'CANCELLED' ? ' (tamamlanmadı, anlık puan)' : ''}</Row>
            <Row label="Puan">
              {pctText(score)} · {d.earned.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} / {d.possible.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} puan · geçme eşiği %{d.passPct}
            </Row>
            <Row label="Uygunsuz madde">
              {d.failedCount}
              {d.criticalFailed ? ` (${d.criticalFailed} kritik)` : ''}
            </Row>
            <Row label="Denetçi">{d.completedByName ?? d.auditorName ?? 'Atanmadı'}</Row>
            {d.startedAt && <Row label="Başladı">{fmtDateTime(d.startedAt)}</Row>}
            {d.completedAt && <Row label="Tamamlandı">{fmtDateTime(d.completedAt)}</Row>}
            {d.previous && (
              <Row label="Önceki denetim">
                {fmtDate(d.previous.plannedDay)} · {pctText(d.previous.scorePct)}
              </Row>
            )}
            {d.summary && <Row label="Denetçinin notu">{d.summary}</Row>}
            {d.cancelReason && d.status === 'CANCELLED' && <Row label="İptal gerekçesi">{d.cancelReason}</Row>}

            {d.sections.length > 1 && (
              <Box component="section" sx={{ mt: 3, breakInside: 'avoid' }}>
                <Typography variant="subtitle1" component="h2" sx={{ mb: 1 }}>
                  Bölümler
                </Typography>
                <Table size="small">
                  <TableBody>
                    {d.sections.map((s) => (
                      <TableRow key={s.name}>
                        <TableCell>{s.name}</TableCell>
                        <TableCell align="right">{pctText(s.pct)}</TableCell>
                        <TableCell align="right">{s.failed} uygunsuz</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}

            {groupBySection(d.answers).map((g) => (
              <Box component="section" key={g.name} sx={{ mt: 3 }}>
                <Typography variant="subtitle1" component="h2" sx={{ mb: 1 }}>
                  {g.name}
                </Typography>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ width: 32 }}>No</TableCell>
                      <TableCell>Soru</TableCell>
                      <TableCell>Yanıt</TableCell>
                      <TableCell align="right">Puan</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {g.rows.map((a) => (
                      <TableRow key={a.id} sx={{ breakInside: 'avoid' }}>
                        <TableCell sx={{ verticalAlign: 'top' }}>{a.sortOrder}</TableCell>
                        <TableCell sx={{ verticalAlign: 'top' }}>
                          {a.text}
                          {a.critical ? ' (kritik)' : ''}
                          {a.note && (
                            <Typography variant="caption" display="block" color="text.secondary">
                              Not: {a.note}
                            </Typography>
                          )}
                          {a.task && (
                            <Typography variant="caption" display="block" color="text.secondary">
                              Düzeltici görev: {a.task.status === 'DONE' ? 'tamamlandı' : 'açık'}
                              {a.task.assigneeName ? `, ${a.task.assigneeName}` : ', şube ekibi'}
                              {a.task.dueAt ? `, son ${fmtDateTime(a.task.dueAt)}` : ''}
                            </Typography>
                          )}
                          {a.photos.length > 0 && (
                            <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                              {a.photos.map((p, i) => (
                                <PhotoThumb key={p.id} inspectionId={d.id} photoId={p.id} label={`${a.sortOrder}. soru fotoğraf ${i + 1}`} />
                              ))}
                            </Stack>
                          )}
                        </TableCell>
                        <TableCell sx={{ verticalAlign: 'top', fontWeight: a.passed === false ? 600 : undefined }}>
                          {answerText(a)}
                          {a.passed === false ? ' · uygunsuz' : ''}
                        </TableCell>
                        <TableCell align="right" sx={{ verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                          {a.earned === null ? '–' : `${a.earned.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} / ${a.possible}`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            ))}
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 4 }}>
              Çıktı tarihi: {fmtDateTime(new Date().toISOString())}
            </Typography>
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}
