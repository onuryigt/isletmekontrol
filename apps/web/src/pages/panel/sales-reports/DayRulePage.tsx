/**
 * İş günü kuralı (38. aşama): gece yarısından sonra, şubenin kesim saatine
 * kadar yapılan satış önceki günün satışıdır. Kural değişince şubenin
 * fişleri yeniden günlenir; bu yüzden değişiklik onay ister.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { Box, Button, MenuItem, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { useDs } from '../../../design/ds';
import { useAccountMutation } from '../../../lib/queries';
import { type DayRule, dayRuleText, REPORTS_PATH, SALES_REPORT_INVALIDATE, useDayRules } from '../../../lib/salesReports';
import { t } from '../../../i18n';

const AUTO = 'auto';
const hourLabel = (h: number) => (h === 0 ? t('00:00 (takvim günü)') : `${String(h).padStart(2, '0')}:00`);

export function DayRulePage() {
  const ds = useDs();
  const rules = useDayRules();
  const [pending, setPending] = useState<{ rule: DayRule; cutoffHour: number | null } | null>(null);
  const save = useAccountMutation((api, v: { branchId: string; cutoffHour: number | null }) => api.put(`/sales-reports/day-rule/${v.branchId}`, { cutoffHour: v.cutoffHour }), [...SALES_REPORT_INVALIDATE, 'sales-summary', 'sales-list']);
  const many = new Set((rules.data ?? []).map((r) => r.businessName)).size > 1;

  return (
    <Box>
      <Button component={RouterLink} to={REPORTS_PATH} size="small" startIcon={<ArrowBackIcon />} sx={{ mb: 0.5, ml: -0.5 }}>
        {t('Satış raporları')}
      </Button>
      <PageHeader
        title={t('İş günü kuralı')}
        subtitle={t('Gece yarısından sonra kapanan şubelerde, sabaha karşı yapılan satışın önceki güne yazılması için kesim saati seçin. Bütün satış raporları iş gününe göre toplar.')}
      />
      {rules.isLoading && <Loading />}
      <ErrorAlert error={rules.error} onRetry={() => void rules.refetch()} />
      {rules.data?.length === 0 && <EmptyState title={t('Şube yok')} text={t('Kapsamınızda aktif şube bulunmuyor.')} />}
      {!!rules.data?.length && (
        <TableContainer sx={{ border: `1px solid ${ds.line}`, borderRadius: 2, bgcolor: 'background.paper' }}>
          <Table size="small" aria-label={t('Şubelerin iş günü kuralı')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Şube')}</TableCell>
                <TableCell>{t('Kesim saati')}</TableCell>
                <TableCell>{t('Geçerli kural')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rules.data.map((r) => (
                <TableRow key={r.branchId}>
                  <TableCell sx={{ fontWeight: 600 }}>{many ? `${r.businessName} · ${r.branchName}` : r.branchName}</TableCell>
                  <TableCell>
                    <TextField
                      select
                      size="small"
                      value={r.cutoffHour === null ? AUTO : String(r.cutoffHour)}
                      disabled={!r.canManage || save.isPending}
                      onChange={(e) => setPending({ rule: r, cutoffHour: e.target.value === AUTO ? null : Number(e.target.value) })}
                      sx={{ minWidth: 230 }}
                      slotProps={{ htmlInput: { 'aria-label': t('{branchName} kesim saati', { branchName: r.branchName }) } }}
                    >
                      <MenuItem value={AUTO}>{t('Çalışma saatlerinden belirle')}</MenuItem>
                      {Array.from({ length: 13 }, (_, h) => (
                        <MenuItem key={h} value={String(h)}>
                          {hourLabel(h)}
                        </MenuItem>
                      ))}
                    </TextField>
                  </TableCell>
                  <TableCell>
                    <Typography sx={{ fontSize: 13.5 }}>{dayRuleText(r)}</Typography>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Typography color="text.secondary" sx={{ mt: 2, fontSize: 13, maxWidth: 760 }}>
        {t('Kasa fişle birlikte iş gününü kendisi gönderiyorsa o gün esas alınır. "Çalışma saatlerinden belirle" seçiliyken, ciro hedefindeki çalışma saatleri gece yarısını geçiyorsa kapanış saati kesim sayılır.')}
      </Typography>
      <ConfirmDialog
        open={!!pending}
        title={t('İş günü kuralı değişsin mi?')}
        text={
          pending
            ? t('{branchName} şubesinin geçmiş fişleri yeni kurala göre yeniden günlenir ({kural}). Raporlardaki günlük toplamlar buna göre değişir. İstediğiniz zaman eski kurala dönebilirsiniz.', { branchName: pending.rule.branchName, kural: pending.cutoffHour === null ? t('çalışma saatlerinden belirlenir') : hourLabel(pending.cutoffHour) })
            : ''
        }
        confirmLabel={t('Değiştir')}
        busy={save.isPending}
        error={save.error}
        onConfirm={() => pending && save.mutate({ branchId: pending.rule.branchId, cutoffHour: pending.cutoffHour }, { onSuccess: () => setPending(null) })}
        onClose={() => setPending(null)}
      />
    </Box>
  );
}
