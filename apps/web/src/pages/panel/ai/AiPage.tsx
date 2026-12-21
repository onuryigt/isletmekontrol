/**
 * Yapay zekâ (56. aşama): asistan, ayarlar, kredi ve dış asistan bağlantıları
 * tek sayfada, sekmeler adreste (`?sekme=`).
 */
import { Alert, Box, Button, Tab, Tabs } from '@mui/material';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { AssistantPanel } from '../../../components/assistant/AssistantPanel';
import { PageHeader } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { can } from '../../../lib/permissions';
import { useAccess } from '../../../lib/session';
import { AiConnectionsTab } from './AiConnectionsTab';
import { AiCreditsTab } from './AiCreditsTab';
import { AiPackage } from './AiPackage';
import { AiSettingsTab } from './AiSettingsTab';
import { OAUTH_PENDING_KEY } from './OAuthConsentPage';

type TabKey = 'asistan' | 'ayarlar' | 'kredi' | 'baglantilar';

export function AiPage() {
  const { data: access } = useAccess();
  const manage = can(access, 'AI_MANAGE');
  const tabs: { key: TabKey; label: string }[] = [
    { key: 'asistan', label: 'Asistan' },
    ...(manage ? ([{ key: 'ayarlar', label: 'Ayarlar' }, { key: 'kredi', label: 'Kredi' }] as const) : []),
    { key: 'baglantilar', label: 'Dış asistan bağlantısı' },
  ];
  const [params, setParams] = useSearchParams();
  const pendingConsent = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(OAUTH_PENDING_KEY);
  const tab: TabKey = tabs.find((t) => t.key === params.get('sekme'))?.key ?? 'asistan';
  const go = (next: TabKey) => {
    const p = new URLSearchParams();
    if (next !== 'asistan') p.set('sekme', next);
    setParams(p, { replace: true });
  };

  return (
    <Box>
      {pendingConsent && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          action={
            <Button component={RouterLink} to={`/baglan/yapay-zeka${pendingConsent}`} size="small">
              Onaya dön
            </Button>
          }
        >
          Girişten önce başlattığınız bir asistan bağlantısı onayınızı bekliyor.
        </Alert>
      )}
      <PageHeader title="Yapay zekâ" subtitle="Satış, stok ve ekip raporlarınızı yetkiniz kapsamında sorgulayın. Hazır sorular kredi harcamaz." />
      <Tabs data-tour="c-yz-bolumler" value={tab} onChange={(_e, v: TabKey) => go(v)} sx={{ mb: 3 }} aria-label="Yapay zekâ bölümleri" variant="scrollable">
        {tabs.map((t) => (
          <Tab key={t.key} value={t.key} label={t.label} />
        ))}
      </Tabs>
      {tab === 'asistan' && <AiPackage />}
      {tab === 'asistan' && (
        <SectionCard>
          <Box data-tour="c-yz-asistan" sx={{ minHeight: 520, display: 'flex', flexDirection: 'column' }}>
            <AssistantPanel />
          </Box>
        </SectionCard>
      )}
      {tab === 'ayarlar' && <AiSettingsTab />}
      {tab === 'kredi' && <AiCreditsTab />}
      {tab === 'baglantilar' && <AiConnectionsTab />}
    </Box>
  );
}
