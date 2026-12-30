/**
 * Dış asistan bağlama anlatımı: hazırlık durumu, asistana göre adımlar ve
 * bağlantı listeye düşünce kendiliğinden son adıma geçen pencere.
 *
 * Adımlar ve plan koşulları iki sağlayıcının yardım sayfalarından
 * (29 Aralık 2026): help.openai.com 12584461, support.claude.com 11175166.
 */
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Stack, Typography } from '@mui/material';
import { type ReactNode, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { SectionCard } from '../../../components/ui';
import { t, tx } from '../../../i18n';
import { type AiConnection, type AiConnectionList, mcpServerUrl, useConnections } from '../../../lib/ai';

type GuideKey = 'chatgpt' | 'claude';
interface Guide { key: GuideKey; name: string; plan: string; open: string; steps: string[] }

export const CONNECT_GUIDES: Guide[] = [
  {
    key: 'chatgpt',
    name: 'ChatGPT',
    plan: tx('ChatGPT Business, Enterprise ya da Edu planı gerekir; bağlantıyı çalışma alanının yöneticisi tarayıcıdan kurar.'),
    open: 'https://chatgpt.com/plugins',
    steps: [
      tx('ChatGPT’yi tarayıcıda açın, eklentiler (Plugins) sayfasında artı düğmesine basıp özel MCP sunucusu ekleyin.'),
      tx('Bir ad yazın, sunucu adresini yapıştırın ve kimlik doğrulamada OAuth seçin.'),
      tx('Uyarıyı onaylayıp eklentiyi oluşturun ve kurun. Bizim onay ekranımız açılınca veri gruplarını, yazma iznini ve süreyi seçin.'),
      tx('Yeni sohbette @ yazıp eklentiyi seçin ve "dünkü ciro ne kadardı?" gibi sorun.'),
    ],
  },
  {
    key: 'claude',
    name: 'Claude',
    plan: tx('Claude’un her planında çalışır; ücretsiz planda bir özel bağlayıcı eklenir. Team ve Enterprise’da önce kuruluş sahibi ekler.'),
    open: 'https://claude.ai/customize/connectors',
    steps: [
      tx('Claude’da bağlayıcılar (Connectors) sayfasını açıp özel bağlayıcı ekleyin.'),
      tx('Sunucu adresini yapıştırın, oturum açma yönteminde OAuth seçip ekleyin.'),
      tx('Bağlan’a basın. Bizim onay ekranımız açılınca veri gruplarını, yazma iznini ve süreyi seçin.'),
      tx('Sohbette artı düğmesinden bağlayıcıyı açın ve "dünkü ciro ne kadardı?" gibi sorun.'),
    ],
  },
];

/** Bağlanmayı engelleyen durumlar ve kişinin yapabileceği. */
export function Readiness({ list, canConnect, supportPath, settingsPath }: { list: AiConnectionList; canConnect: boolean; /** Destek yetkisi yoksa boş. */ supportPath?: string; /** Ayar yetkisi yoksa boş. */ settingsPath?: string }) {
  const full = list.totals.active >= list.maxActive;
  // İzin bilgisi ayar kapalıyken de "hayır" gelir: kapalıyken izin satırı yazılmaz.
  const rows = [
    { key: 'on', ok: list.connectionsEnabled, yes: t('Dış asistan bağlantısı açık.'), no: settingsPath ? t('Dış asistan bağlantısı kapalı. Yapay zekâ ayarlarından açın.') : t('Dış asistan bağlantısı kapalı. Yapay zekâ ayarlarını yöneten kişiden açmasını isteyin.') },
    ...(list.connectionsEnabled ? [{ key: 'perm', ok: canConnect, yes: t('Asistan bağlama izniniz var.'), no: t('Asistan bağlama izniniz yok. Yetkilerinizi yöneten kişiden isteyin.') }] : []),
    { key: 'room', ok: !full, yes: t('Yeni bağlantı için yer var ({n} / {enCok}).', { n: list.totals.active, enCok: list.maxActive }), no: t('Bağlantı sınırı doldu ({n} / {enCok}). Kullanmadığınız bir bağlantıyı iptal edin.', { n: list.totals.active, enCok: list.maxActive }) },
  ];
  const ready = rows.every((r) => r.ok);
  return (
    <SectionCard title={ready ? t('Bağlanmaya hazır') : t('Bağlanmak için eksik var')}>
      <Stack component="ul" spacing={1} sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {rows.map((r) => (
          <Stack key={r.key} component="li" direction="row" spacing={1} alignItems="flex-start">
            {r.ok ? <CheckCircleOutlinedIcon color="success" fontSize="small" aria-hidden /> : <ErrorOutlineIcon color="warning" fontSize="small" aria-hidden />}
            <Typography variant="body2">{r.ok ? r.yes : r.no}</Typography>
          </Stack>
        ))}
      </Stack>
      {!ready && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 2 }}>
          {!list.connectionsEnabled && settingsPath && <Button component={RouterLink} to={settingsPath} variant="contained" sx={{ minHeight: 44 }}>{t('Ayarı aç')}</Button>}
          {supportPath && <Button component={RouterLink} to={supportPath} variant="outlined" sx={{ minHeight: 44 }}>{t('Destek iste')}</Button>}
        </Stack>
      )}
    </SectionCard>
  );
}

export function GuideCards({ onStart }: { /** Bağlanamayan kişide düğme çıkmaz. */ onStart?: (key: GuideKey) => void }) {
  return (
    <Grid container spacing={2}>
      {CONNECT_GUIDES.map((g) => (
        <Grid key={g.key} size={{ xs: 12, md: 6 }}>
          <SectionCard title={t('{asistan} ile bağlama', { asistan: g.name })} subtitle={t(g.plan)}>
            <Steps guide={g} />
            {onStart && <Button variant="outlined" sx={{ mt: 1, minHeight: 44 }} aria-label={t('{asistan} için adım adım bağla', { asistan: g.name })} onClick={() => onStart(g.key)}>{t('Adım adım bağla')}</Button>}
          </SectionCard>
        </Grid>
      ))}
    </Grid>
  );
}

function Steps({ guide, after }: { guide: Guide; /** Adımın altına eklenen içerik (sıra numarasına göre). */ after?: Record<number, ReactNode> }) {
  return (
    <Box component="ol" sx={{ paddingInlineStart: 2.5, m: 0 }}>
      {guide.steps.map((s, i) => (
        <Box key={s} component="li" sx={{ mb: 1 }}>
          <Typography variant="body2">{t(s)}</Typography>
          {after?.[i] && <Box sx={{ mt: 1 }}>{after[i]}</Box>}
        </Box>
      ))}
    </Box>
  );
}

const POLL_MS = 4000;
const live = (c: AiConnection) => c.mine && c.clientKind === 'OAUTH' && c.status === 'ACTIVE' && !c.oauthPending;

export function ConnectGuideDialog({ guideKey, question, copyField, onClose }: {
  guideKey: GuideKey;
  question: string;
  copyField: (label: string, value: string) => ReactNode;
  onClose(): void;
}) {
  const guide = CONNECT_GUIDES.find((g) => g.key === guideKey)!;
  // Pencere açılınca okunan etkin bağlantılar: yalnız sonradan geleni yenidir. Sayfadaki liste arşivi gösteriyor olabilir.
  const [before, setBefore] = useState<ReadonlySet<string> | null>(null);
  const list = useConnections({});
  const added = before && list.data?.items.find((c) => live(c) && !before.has(c.id));
  const { refetch } = list;
  const waiting = !added;
  useEffect(() => {
    if (!waiting) return undefined;
    // Kişi asistanın sekmesindeyken istek atılmaz; dönünce hemen bakılır.
    const read = () => refetch().then((r) => {
      if (r.isSuccess) setBefore((b) => b ?? new Set(r.data.items.filter(live).map((c) => c.id)));
    });
    const look = () => { if (document.visibilityState === 'visible') void read(); };
    void read();
    const timer = setInterval(look, POLL_MS);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, [waiting, refetch]);

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="ai-connect-guide">
      <DialogTitle id="ai-connect-guide">{added ? t('{asistan} bağlandı', { asistan: guide.name }) : t('{asistan} ile bağlama', { asistan: guide.name })}</DialogTitle>
      <DialogContent>
        {added ? (
          <Stack spacing={2} role="status">
            <Alert severity="success">{t('"{ad}" bağlantısı kuruldu. Ne okuyup yazabildiğini listeden değiştirebilirsiniz.', { ad: added.name })}</Alert>
            <Typography variant="body2">{t('Şimdi asistana bu soruyu sorarak deneyin:')}</Typography>
            {copyField(t('Örnek soru'), question)}
          </Stack>
        ) : (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">{t(guide.plan)}</Typography>
            <Steps guide={guide} after={{
              0: <Button href={guide.open} target="_blank" rel="noopener noreferrer" variant="outlined" sx={{ minHeight: 44 }}>{t('{asistan} sayfasını aç', { asistan: guide.name })}</Button>,
              1: copyField(t('Sunucu adresi'), mcpServerUrl()),
            }} />
            <Stack direction="row" spacing={1.5} alignItems="center" role="status">
              <CircularProgress size={18} aria-hidden />
              <Typography variant="body2">{t('Bağlantı bekleniyor. Onay verince bu pencere kendiliğinden ilerler.')}</Typography>
            </Stack>
            {list.error && <Alert severity="warning">{t('Bağlantı listesi yenilenemedi; yeniden deneniyor.')}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button variant={added ? 'contained' : 'text'} onClick={onClose}>{added ? t('Tamam') : t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
