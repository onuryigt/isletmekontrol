import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ChecklistIcon from '@mui/icons-material/ChecklistOutlined';
import MailIcon from '@mui/icons-material/MarkEmailReadOutlined';
import { Alert, Box, Button, Stack, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';

import { t } from '../../i18n';
import { AI_PATH, filterPresets, type PresetCategory, type AiOverview, type AiPreset } from '../../lib/ai';
import { moduleOn } from '../../lib/modules';
import { can, isOwner } from '../../lib/permissions';
import { useAccess, useSession } from '../../lib/session';
import { ReportFinder } from './ReportFinder';

/** Kısayol bir işlem başlatmaz. Hedef ekran kendi izinlerini ayrıca denetler. */
export function AssistantActions({ compact, enabled }: { compact: boolean; enabled: boolean }) {
  const { data: access } = useAccess();
  const { view } = useSession();
  if (view || !can(access, 'AI_USE')) return null;
  const owner = isOwner(access);
  // Tam sayfada şube kurulumu zaten paket özetinde yer alıyor.
  const branch = compact && can(access, 'POS_MANAGE') && moduleOn(access, 'POS');
  const alerts = can(access, 'SALES_VIEW');
  if (!owner && !branch && !alerts) return null;
  return (
    <Stack component="nav" aria-label={t('Asistan')} direction="row" useFlexGap flexWrap="wrap" gap={0.5}>
      {(owner || branch) && (
        <Button component={Link} to={owner ? '/panel?kurulum=1' : '/panel/satis-ekrani/kurulum'} startIcon={<ChecklistIcon />} sx={{ minHeight: 44 }}>
          {owner ? t('Kurulum rehberi') : t('Şube kurulumu')}
        </Button>
      )}
      {alerts && enabled && <ReportFinder />}
      {alerts && (
        <Button component={Link} to={AI_PATH + '?sekme=bildirimler'} startIcon={<MailIcon />} sx={{ minHeight: 44 }}>
          {t('Bildirimler ve e-posta')}
        </Button>
      )}
    </Stack>
  );
}

const dailyTools = ['daily_priorities', 'setup_status', 'revenue_today', 'top_products_today'];

export function AssistantStart({ overview, name, disabled, onAsk }: {
  overview: AiOverview;
  name: string;
  disabled: boolean;
  onAsk(preset: AiPreset): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [term, setTerm] = useState('');
  const [category, setCategory] = useState<PresetCategory | 'ALL'>('ALL');
  const id = useId();
  const { data: access } = useAccess();
  const { presets, greeting } = overview;
  // Katalog sunucuda erişime göre süzülür. Pasif kategoride boş sekme gösterme.
  const categories = overview.categories.filter((c) => presets.some((p) => p.category === c.key));
  const active = categories.some((c) => c.key === category) ? category : 'ALL';
  const featured = presets.filter((p) => p.featured);
  const rank = (p: AiPreset) => dailyTools.includes(p.key) ? dailyTools.indexOf(p.key) : dailyTools.length;
  const suggestions = active === 'ALL'
    ? (featured.length ? featured : presets.slice(0, 4)).sort((a, b) => rank(a) - rank(b))
    : presets.filter((p) => p.category === active);
  const matches = filterPresets(presets, term, active);
  const askButton = (p: AiPreset) => (
    <Button key={p.key} variant="outlined" onClick={() => onAsk(p)} disabled={disabled}
      endIcon={<ArrowForwardIcon />}
      sx={{ minHeight: 46, px: 1.5, justifyContent: 'space-between', textAlign: 'start', borderColor: 'divider',
        color: 'text.primary', '& .MuiButton-endIcon': { color: 'text.secondary', flexShrink: 0 } }}>
      {p.question}
    </Button>
  );
  return (
    <Stack spacing={1.25}>
      <Typography variant="h5" component="p">{greeting}{name ? `, ${name}` : ''}</Typography>
      {overview.manyBranches && <Typography variant="subtitle2">{[t('Genel merkez'), access?.account.name].filter(Boolean).join(' · ')}</Typography>}
      <Typography variant="body2" color="text.secondary">
        {overview.manyBranches
          ? t('Şubelerinizi birlikte sorabilir ya da karşılaştırabilirsiniz. Hazır sorular kredi harcamaz.')
          : t('İşletmenizle ilgili soruları kendi yetkinizle yanıtlarım. Hazır sorular kredi harcamaz.')}
      </Typography>
      {!presets.length ? (
        <Alert severity="info">{t('Yetkinizde yanıtlayabileceğim hazır soru yok.')}</Alert>
      ) : (
        <>
          {!expanded && categories.length > 1 && (
            <Tabs variant="scrollable" scrollButtons="auto" value={active} aria-label={t('Soru kategorisi')}
              onChange={(_e, value: PresetCategory | 'ALL') => setCategory(value)}>
              <Tab id={id + 'ALL'} aria-controls={id} label={t('Öne çıkanlar')} value="ALL" />
              {categories.map((c) => <Tab key={c.key} id={id + c.key} aria-controls={id} label={c.label} value={c.key} />)}
            </Tabs>
          )}
          <Stack spacing={0.75} aria-label={t('Önerilen sorular')}>
            {!expanded && (
              <Box id={id} role={categories.length > 1 ? 'tabpanel' : undefined} aria-labelledby={categories.length > 1 ? id + active : undefined}
                sx={{ display: 'grid', gap: 0.75, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 310px), 1fr))' }}>
                {suggestions.map(askButton)}
              </Box>
            )}
            <Button sx={{ alignSelf: 'flex-start', minHeight: 44 }} onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
              {expanded ? t('Daha az soru') : t('Daha fazla soru')}
            </Button>
          </Stack>
          {expanded && (
            <Stack spacing={1}>
              <TextField size="small" label={t('Soru ara')} value={term} onChange={(e) => setTerm(e.target.value)} />
              <ToggleButtonGroup size="small" exclusive value={active} onChange={(_e, v) => v && setCategory(v)}
                aria-label={t('Soru kategorisi')} sx={{ flexWrap: 'wrap' }}>
                <ToggleButton value="ALL">{t('Hepsi')}</ToggleButton>
                {categories.map((c) => <ToggleButton key={c.key} value={c.key}>{c.label}</ToggleButton>)}
              </ToggleButtonGroup>
              {matches.length === 0 ? (
                <Typography variant="body2" color="text.secondary">{t('Bu kategoride yetkinize uyan soru yok.')}</Typography>
              ) : (
                <Stack spacing={0.75} aria-label={t('Bütün sorular')}>{matches.map(askButton)}</Stack>
              )}
            </Stack>
          )}
        </>
      )}
    </Stack>
  );
}
