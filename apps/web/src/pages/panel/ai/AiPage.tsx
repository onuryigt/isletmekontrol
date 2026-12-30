/**
 * Asistan, bildirimler, ayarlar, kredi ve dış bağlantılar
 * tek sayfada, sekmeler adreste (`?sekme=`).
 */
import { Alert, Box, Button, Tab, Tabs } from '@mui/material';
import { lazy, Suspense, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { AssistantPanel } from '../../../components/assistant/AssistantPanel';
import { Loading, PageHeader } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { useAiOverview } from '../../../lib/ai';
import { can } from '../../../lib/permissions';
import { useAccess, useSession } from '../../../lib/session';
import { OpeningReturn, useOpeningOrigin } from '../OpeningReturn';
import { AiConnectionsTab } from './AiConnectionsTab';
import { AiCreditsTab } from './AiCreditsTab';
import { AiPackage } from './AiPackage';
import { AiSettingsTab } from './AiSettingsTab';
import { OAUTH_PENDING_KEY } from './OAuthConsentPage';
import { t as translate } from '../../../i18n';

const AiNotificationsTab = lazy(() => import('./AiNotificationsTab').then((m) => ({ default: m.AiNotificationsTab })));

type TabKey = 'asistan' | 'bildirimler' | 'ayarlar' | 'kredi' | 'baglantilar';

export function AiPage() {
  const { data: access } = useAccess();
  const { view, accountId } = useSession();
  const origin = useOpeningOrigin();
  const manage = can(access, 'AI_MANAGE');
  const briefs = !view && can(access, 'AI_USE') && can(access, 'SALES_VIEW');
  const tabs: { key: TabKey; label: string }[] = [
    { key: 'asistan', label: translate('Asistan') },
    ...(briefs ? ([{ key: 'bildirimler', label: translate('Özetler ve bildirimler') }] as const) : []),
    ...(manage ? ([{ key: 'ayarlar', label: translate('Ayarlar') }, { key: 'kredi', label: translate('Kredi') }] as const) : []),
    { key: 'baglantilar', label: translate('Dış asistan bağlantısı') },
  ];
  const [params, setParams] = useSearchParams();
  // Kendi anahtarı duran yönetici önce onu düzeltir: sayfa ayarlarla açılır. Sohbet bağlantısıyla gelen yine sohbeti görür.
  // Açılış bir kez belirlenir: anahtar sayfa açıkken bozulur ya da düzelirse kişi bulunduğu sekmede kalır, yazdıkları gitmez.
  const overview = useAiOverview(manage).data;
  const [opening, setOpening] = useState<{ account: string | null; tab: TabKey } | null>(null);
  const toChat = !!(params.get('sohbet') || params.get('soru'));
  if (overview && opening?.account !== accountId) {
    const status = overview.ownKey?.status;
    const keyDown = manage && !!status && status !== 'OK' && status !== 'UNTESTED';
    setOpening({ account: accountId, tab: keyDown && !toChat ? 'ayarlar' : 'asistan' });
  } else if (toChat && opening?.tab === 'ayarlar') setOpening({ ...opening, tab: 'asistan' });
  const pendingConsent = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(OAUTH_PENDING_KEY);
  const tab: TabKey = tabs.find((t) => t.key === params.get('sekme'))?.key ?? (opening?.account === accountId ? opening.tab : 'asistan');
  // Bildirimdeki bağlantı sohbeti açar; başka hesabın bağlantısı bu hesapta aranmaz.
  const chat = params.get('sohbet');
  const start = chat && /^[0-9a-f-]{36}$/i.test(chat) && [null, accountId].includes(params.get('hesap')) ? chat : null;
  const question = params.get('soru');
  const asked = () => {
    // Sayfa yenilenince soru ikinci kez sorulmaz.
    const p = new URLSearchParams(params);
    p.delete('soru');
    setParams(p, { replace: true });
  };
  const go = (next: TabKey) => {
    const p = new URLSearchParams();
    if (next !== 'asistan' || opening?.tab === 'ayarlar') p.set('sekme', next);
    setParams(p, { replace: true, state: origin });
  };

  return (
    <Box>
      <OpeningReturn origin={origin} />
      {pendingConsent && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          action={
            <Button component={RouterLink} to={`/baglan/yapay-zeka${pendingConsent}`} size="small">
              {translate('Onaya dön')}
            </Button>
          }
        >
          {translate('Girişten önce başlattığınız bir asistan bağlantısı onayınızı bekliyor.')}
        </Alert>
      )}
      <PageHeader title={translate('Yapay zekâ')} subtitle={translate('Satış, stok ve ekip raporlarınızı yetkiniz kapsamında sorgulayın. Hazır sorular kredi harcamaz.')} />
      <Tabs data-tour="c-yz-bolumler" value={tab} onChange={(_e, v: TabKey) => go(v)} sx={{ mb: 3 }} aria-label={translate('Yapay zekâ bölümleri')} variant="scrollable">
        {tabs.map((t) => (
          <Tab key={t.key} value={t.key} label={t.label} />
        ))}
      </Tabs>
      {tab === 'asistan' && <AiPackage />}
      {tab === 'asistan' && (
        <SectionCard>
          <Box data-tour="c-yz-asistan" sx={{ minHeight: 520, display: 'flex', flexDirection: 'column' }}>
            <AssistantPanel key={start} start={start} ask={question} onAsked={asked} />
          </Box>
        </SectionCard>
      )}
      {tab === 'bildirimler' && (
        <Suspense fallback={<Loading />}>
          <AiNotificationsTab key={origin?.opening.branchId} openingBranchId={origin?.opening.branchId} />
        </Suspense>
      )}
      {tab === 'ayarlar' && <AiSettingsTab />}
      {tab === 'kredi' && <AiCreditsTab />}
      {tab === 'baglantilar' && <AiConnectionsTab />}
    </Box>
  );
}
