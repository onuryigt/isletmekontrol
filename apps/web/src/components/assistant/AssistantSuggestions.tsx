/** Ana sayfadaki hazır asistan önerileri: dokununca asistan soruyu kişinin yetkisiyle ve kredisiz yanıtlar. */
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { Box, Button } from '@mui/material';
import { Link } from 'react-router-dom';

import { t } from '../../i18n';
import { AI_PATH, useAiOverview } from '../../lib/ai';
import { can } from '../../lib/permissions';
import { useAccess, useSession } from '../../lib/session';
import { SectionCard } from '../ui';

/** Karar gerektirenler önce; listede olmayan soruyu sunucu bu kişiye vermemiştir. */
const ORDER = ['menu_suggestions', 'weekly_deviations', 'critical_stock', 'branch_change'];

export function AssistantSuggestions() {
  const { view } = useSession();
  const { data: access } = useAccess();
  const allowed = !view && can(access, 'AI_USE');
  const { data } = useAiOverview(allowed);
  const presets = allowed && data?.features?.assistant ? ORDER.flatMap((key) => data.presets.find((p) => p.key === key) ?? []).slice(0, 3) : [];
  if (!presets.length) return null;
  return (
    <Box sx={{ mb: 3 }}>
      <SectionCard title={t('Asistandan öneriler')} subtitle={t('Kendi satış ve stok sayılarınızdan hazırlanır, kredi harcamaz.')}>
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))' }}>
          {presets.map((p) => (
            <Button key={p.key} component={Link} to={`${AI_PATH}?soru=${p.key}`} variant="outlined" endIcon={<ArrowForwardIcon />}
              sx={{ minHeight: 46, justifyContent: 'space-between', textAlign: 'start', borderColor: 'divider', color: 'text.primary' }}>
              {p.question}
            </Button>
          ))}
        </Box>
      </SectionCard>
    </Box>
  );
}
