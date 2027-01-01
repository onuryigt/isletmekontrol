/**
 * Dış asistan bağlama anlatımı: hazırlık durumu, asistana göre adımlar ve
 * bağlantı listeye düşünce kendiliğinden son adıma geçen pencere.
 *
 * Adımlar ve plan koşulları iki sağlayıcının yardım sayfalarından
 * (1 Ocak 2027): help.openai.com 12584461, support.claude.com 11175166.
 */
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Stack, Typography } from '@mui/material';
import { type ReactNode, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { SectionCard } from '../../../components/ui';
import { t, tx } from '../../../i18n';
import { type AiConnection, type AiConnectionList, mcpServerUrl, useConnections } from '../../../lib/ai';
import { GuideSketch, type Sketch } from './GuideSketch';

type GuideKey = 'chatgpt' | 'claude';
interface GuideStep { text: string; sketch: Sketch; /** Adımın altına gelen düğme ya da adres kutusu. */ extra?: 'open' | 'address' }
interface GuidePlan { name: string; note: string; tone: 'success' | 'warning' | 'default' }
interface Guide { key: GuideKey; name: string; note: string; open: string; plans: GuidePlan[]; steps: GuideStep[] }

const CONSENT: Sketch = { kind: 'consent' };

export const CONNECT_GUIDES: Guide[] = [
  {
    key: 'chatgpt',
    name: 'ChatGPT',
    note: tx('Bağlantı yalnız tarayıcıdaki ChatGPT’de kurulur; telefon uygulamasında kurulamaz.'),
    open: 'https://chatgpt.com/plugins',
    plans: [
      { name: 'Business', note: tx('Okur ve yazar. Çalışma alanının yöneticisi ya da sahibi kurar.'), tone: 'success' },
      { name: 'Enterprise, Edu', note: tx('Okur ve yazar. Yönetici kurar ya da seçtiği kişilere izin verir.'), tone: 'success' },
      { name: 'Pro', note: tx('Yalnız okur; yazma çalışmaz.'), tone: 'warning' },
      { name: 'Free, Go, Plus', note: tx('ChatGPT’nin yardım sayfasında bu paketler geçmiyor; bağlantı açılmayabilir.'), tone: 'default' },
    ],
    steps: [
      { text: tx('ChatGPT’yi tarayıcıda açın ve soldaki "Plugins" sayfasına girin.'), sketch: { kind: 'menu', items: ['Chats', 'Plugins'], pick: 1 }, extra: 'open' },
      { text: tx('Artı düğmesine basın ve "Add custom MCP server" seçin.'), sketch: { kind: 'add', button: '+', option: 'Add custom MCP server' } },
      { text: tx('Bir ad yazın, "Connection" altına sunucu adresini yapıştırın, "Authentication" için OAuth seçin.'), sketch: { kind: 'form', fields: [['Name', 'Roof POS'], ['Server URL', 'https://…/mcp'], ['Authentication', 'OAuth']] }, extra: 'address' },
      { text: tx('"I understand and want to continue" kutusunu işaretleyin, "Create as a plugin" düğmesine basın ve eklentiyi kurun.'), sketch: { kind: 'form', check: 'I understand and want to continue', button: 'Create as a plugin' } },
      { text: tx('Bizim onay ekranımız açılınca veri gruplarını, yazma iznini ve süreyi seçip onaylayın.'), sketch: CONSENT },
      { text: tx('Yeni sohbette @ yazıp eklentiyi seçin ve "dünkü ciro ne kadardı?" gibi sorun.'), sketch: { kind: 'chat', mark: '@Roof POS' } },
    ],
  },
  {
    key: 'claude',
    name: 'Claude',
    note: tx('Tarayıcıdaki Claude’da ve masaüstü uygulamasında çalışır.'),
    open: 'https://claude.ai/customize/connectors',
    plans: [
      { name: 'Free', note: tx('Çalışır; yalnız bir özel bağlayıcı eklenir.'), tone: 'success' },
      { name: 'Pro, Max, Ultra', note: tx('Çalışır; bağlantıyı kendiniz eklersiniz.'), tone: 'success' },
      { name: 'Team, Enterprise', note: tx('Çalışır; önce kuruluş sahibi ekler, sonra herkes kendi hesabıyla "Connect" düğmesine basar.'), tone: 'success' },
    ],
    steps: [
      { text: tx('Claude’da bağlayıcılar (Connectors) sayfasını açın.'), sketch: { kind: 'menu', items: ['Chats', 'Connectors'], pick: 1 }, extra: 'open' },
      { text: tx('"Add" düğmesine basın ve "Add custom connector" seçin.'), sketch: { kind: 'add', button: '+ Add', option: 'Add custom connector' } },
      { text: tx('Sunucu adresini yapıştırıp "Continue" düğmesine basın.'), sketch: { kind: 'form', fields: [['Server URL', 'https://…/mcp']], button: 'Continue' }, extra: 'address' },
      { text: tx('Adı kontrol edin, "Sign-in method" için OAuth seçin ve "Add" düğmesine basın.'), sketch: { kind: 'form', fields: [['Name', 'Roof POS'], ['Sign-in method', 'OAuth']], button: 'Add' } },
      { text: tx('"Connect" düğmesine basın. Bizim onay ekranımız açılınca veri gruplarını, yazma iznini ve süreyi seçip onaylayın.'), sketch: CONSENT },
      { text: tx('Sohbette artı düğmesinden "Connectors" altında bağlayıcıyı açın ve "dünkü ciro ne kadardı?" gibi sorun.'), sketch: { kind: 'chat', mark: '+ Roof POS' } },
    ],
  },
];

/** Hangi pakette çalıştığı; renk tek başına anlatmaz, yanında yazısı durur. */
function Plans({ guide }: { guide: Guide }) {
  return (
    <Box>
      <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>{t('Hangi pakette çalışır?')}</Typography>
      <Stack component="ul" spacing={1} aria-label={t('{asistan} paketleri', { asistan: guide.name })} sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {guide.plans.map((p) => (
          <Stack key={p.name} component="li" direction="row" spacing={1} alignItems="flex-start">
            <Chip size="small" variant="outlined" color={p.tone} label={<bdi>{p.name}</bdi>} sx={{ flexShrink: 0 }} />
            <Typography variant="body2" color="text.secondary" sx={{ pt: 0.25, minWidth: 0 }}>{t(p.note)}</Typography>
          </Stack>
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>{t(guide.note)} {t('Paket koşulları sağlayıcının yardım sayfasından alındı (1 Ocak 2027); değişmiş olabilir.')}</Typography>
    </Box>
  );
}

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
          <SectionCard title={t('{asistan} ile bağlama', { asistan: g.name })}>
            <Plans guide={g} />
            <Typography variant="body2" fontWeight={600} sx={{ mt: 2, mb: 1 }}>{t('Adımlar')}</Typography>
            <Steps guide={g} />
            {onStart && <Button variant="outlined" sx={{ mt: 1, minHeight: 44 }} aria-label={t('{asistan} için adım adım bağla', { asistan: g.name })} onClick={() => onStart(g.key)}>{t('Adım adım bağla')}</Button>}
          </SectionCard>
        </Grid>
      ))}
    </Grid>
  );
}

function Steps({ guide, extra }: { guide: Guide; /** Yalnız pencerede: adımın altına gelen düğme ve adres kutusu. */ extra?: Record<'open' | 'address', ReactNode> }) {
  return (
    <Box component="ol" sx={{ paddingInlineStart: 2.5, m: 0 }}>
      {guide.steps.map((s) => (
        <Box key={s.text} component="li" sx={{ mb: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'flex-start' }}>
            <GuideSketch sketch={s.sketch} />
            <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>{t(s.text)}</Typography>
          </Stack>
          {extra && s.extra && <Box sx={{ mt: 1 }}>{extra[s.extra]}</Box>}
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
            <Plans guide={guide} />
            <Steps guide={guide} extra={{
              open: <Button href={guide.open} target="_blank" rel="noopener noreferrer" variant="outlined" sx={{ minHeight: 44 }}>{t('{asistan} sayfasını aç', { asistan: guide.name })}</Button>,
              address: copyField(t('Sunucu adresi'), mcpServerUrl()),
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
