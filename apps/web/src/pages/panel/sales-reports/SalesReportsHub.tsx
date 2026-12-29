/**
 * Satış raporları (38. aşama): rapor listesi. Raporlar sunucudaki listeden
 * gelir; yeni rapor eklenince bu sayfa kendiliğinden güncellenir.
 */
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import SearchIcon from '@mui/icons-material/Search';
import { Box, Card, CardActionArea, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { useDs } from '../../../design/ds';
import { can } from '../../../lib/permissions';
import { localizeEntry } from '../../../lib/reportTexts';
import { type CatalogEntry, REPORTS_PATH, useSalesReportCatalog } from '../../../lib/salesReports';
import { useAccess } from '../../../lib/session';
import { t } from '../../../i18n';

const fold = (s: string) => s.toLocaleLowerCase('tr');

export function ReportCardLink({ to, title, description }: { to: string; title: string; description: string }) {
  const ds = useDs();
  return (
    <Card sx={{ height: '100%' }}>
      <CardActionArea component={RouterLink} to={to} sx={{ p: 2.25, height: '100%', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1.5 }}>
        <Box>
          <Typography component="h3" sx={{ fontWeight: 600, fontSize: 15 }}>
            {title}
          </Typography>
          <Typography sx={{ mt: 0.5, color: 'text.secondary', fontSize: 13.5 }}>{description}</Typography>
        </Box>
        <ArrowForwardIcon sx={{ color: ds.ink3, fontSize: 18, mt: 0.25 }} aria-hidden />
      </CardActionArea>
    </Card>
  );
}

export const reportGrid = { display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(3, 1fr)' } } as const;

export function SalesReportsHub() {
  const catalog = useSalesReportCatalog();
  const access = useAccess();
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const term = fold(q.trim());
    const visible = (catalog.data ?? []).map(localizeEntry).filter((r) => !r.hidden && (!term || fold(`${r.title} ${r.description} ${r.group}`).includes(term)));
    const out = new Map<string, CatalogEntry[]>();
    for (const r of visible) out.set(r.group, [...(out.get(r.group) ?? []), r]);
    return [...out.entries()];
  }, [catalog.data, q]);

  return (
    <Box>
      <PageHeader title={t('Satış raporları')} subtitle={t('Kasadan gelen ayrıntıyla: adisyon kalemleri, ödemeler, gün defteri, masa ve kişi sayısı, silinen ürünler, karşılaştırmalar.')} />
      <TextField
        data-tour="c-satis-rapor-ara"
        size="small"
        placeholder={t('Rapor ara')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        sx={{ mb: 3, width: { xs: '100%', sm: 320 } }}
        slotProps={{ htmlInput: { 'aria-label': t('Rapor ara') }, input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
      />
      {catalog.isLoading && <Loading />}
      <ErrorAlert error={catalog.error} onRetry={() => void catalog.refetch()} />
      {catalog.data && groups.length === 0 && <EmptyState title={t('Bu aramaya uyan rapor yok')} text={t('Başka bir sözcük deneyin ya da aramayı temizleyin.')} />}
      <Stack spacing={3.5} data-tour="c-satis-rapor-liste">
        {groups.map(([group, items]) => (
          <Box key={group} component="section" aria-label={group}>
            <Typography component="h2" sx={{ fontSize: 15, fontWeight: 600, color: 'text.secondary', mb: 1.25 }}>
              {group}
            </Typography>
            <Box sx={reportGrid}>
              {items.map((r) => (
                <ReportCardLink key={r.slug} to={`${REPORTS_PATH}/${r.slug}`} title={r.title} description={r.description} />
              ))}
            </Box>
          </Box>
        ))}
        {catalog.data && !q.trim() && (
          <Box component="section" aria-label={t('Ayarlar')} data-tour="c-satis-rapor-ayarlar">
            <Typography component="h2" sx={{ fontSize: 15, fontWeight: 600, color: 'text.secondary', mb: 1.25 }}>
              {t('Ayarlar')}
            </Typography>
            <Box sx={reportGrid}>
              <ReportCardLink to={`${REPORTS_PATH}/gruplar`} title={t('Ürün rapor grupları')} description={t('Kendi ürün kümelerinizi ve muhasebe grup kodlarını kurun; ürün raporlarında süzgeç ve gruplama olarak kullanın.')} />
              <ReportCardLink
                to={`${REPORTS_PATH}/is-gunu`}
                title={t('İş günü kuralı')}
                description={can(access.data, 'SALES_MANAGE') ? t('Gece yarısından sonra yapılan satışın hangi güne yazılacağını şube şube belirleyin.') : t('Gece yarısından sonra yapılan satışın hangi güne yazıldığını görün.')}
              />
            </Box>
          </Box>
        )}
      </Stack>
    </Box>
  );
}
