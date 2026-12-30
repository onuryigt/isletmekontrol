/** Dış asistan bağlantısının yenilikleri: gelen araç, bağlantıda açık mı, açma düğmesi. */
import { Box, Button, Chip, Stack, Typography } from '@mui/material';

import { SectionCard } from '../../../components/ui';
import { t, tx } from '../../../i18n';
import type { AiConnection, AssistantChange } from '../../../lib/ai';
import { fmtDate } from '../../../lib/format';

const TEXT: Record<string, { title: string; text: string }> = {
  RECIPE_FIXES: { title: tx('Reçete düzeltme ve seçenek malzemesi önerisi'), text: tx('Eski ve yeni değeri yan yana görürsünüz. Öneri siz onaylamadan uygulanmaz ve geri alınabilir.') },
  FIX_WRITES: { title: tx('Fatura eşleşmesi düzeltme ve stok maliyeti önerisi'), text: tx('Eski ve yeni değeri yan yana görürsünüz. Öneri siz onaylamadan uygulanmaz ve geri alınabilir.') },
  STOCK_WRITES: { title: tx('Stok kategorisi ve reçete önerisi'), text: tx('Öneri panelde siz onaylamadan uygulanmaz ve geri alınabilir.') },
  REPORT_CHOICE: { title: tx('Raporlar tek tek seçilir'), text: tx('Asistanı bağlarken grubun hepsi yerine yalnız istediğiniz raporları verebilirsiniz. Eski bağlantılar değişmedi.') },
  MATCH_WRITES: { title: tx('Fatura satırı eşleme ve stok kartı önerisi'), text: tx('Öneri panelde siz onaylamadan uygulanmaz ve geri alınabilir.') },
  TOOL_PERMISSIONS: { title: tx('Yazma izni işlem işlem verilir'), text: tx('Hangi işlemi yazabileceğini bağlantı başına seçersiniz. Yeni gelen işlem kendiliğinden açılmaz.') },
  FIRST_WRITES: { title: tx('Taslak ve cari kart önerisi yazma'), text: tx('Fatura, tahsilat ve vardiya taslak olarak yazılır; cari kart önerisi onayınızı bekler.') },
};

/** Bağlantı bu günden önce mi açıldı? Gün, sunucuda İstanbul gününe göre yazılır. */
const older = (c: AiConnection, at: string) => new Date(c.createdAt).getTime() < new Date(`${at}T00:00:00+03:00`).getTime();

export function AssistantChanges({ changes, connections, onOpen }: { changes: AssistantChange[]; connections: AiConnection[]; /** Yoksa kişi yazma izni veremez. */ onOpen?(c: AiConnection, tools: string[]): void }) {
  const mine = connections.filter((c) => c.mine && c.status === 'ACTIVE' && !c.oauthPending);
  const rows = changes.filter((c) => TEXT[c.key]);
  if (!rows.length) return null;
  return (
    <SectionCard title={t('Bağlantıdaki yenilikler')} subtitle={t('İzni buradan açınca asistanı yeniden bağlamanız gerekmez. Yeni işlemi görmüyorsa asistanda yeni bir sohbet açın.')}>
      <Stack component="ul" aria-label={t('Bağlantıdaki yenilikler')} spacing={2} sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {rows.map((r) => {
          const names = r.tools.map((x) => x.name);
          const isOpen = (c: AiConnection, n: string) => !!c.writeEnabled && !!c.writeTools?.includes(n);
          const closed = names.length ? mine.filter((c) => names.some((n) => !isOpen(c, n))) : [];
          return (
            <Box component="li" key={r.key}>
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography variant="body2" fontWeight={600}>{t(TEXT[r.key].title)}</Typography>
                {mine.some((c) => older(c, r.at)) && <Chip size="small" color="primary" variant="outlined" label={t('Yeni')} />}
                <Typography variant="caption" color="text.secondary">{fmtDate(r.at)}</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary">{t(TEXT[r.key].text)}</Typography>
              {r.tools.length > 0 && <Typography variant="body2">{r.tools.map((x) => x.title).join(', ')}</Typography>}
              {onOpen && closed.length > 0 && (
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
                  {closed.map((c) => <Button key={c.id} size="small" variant="outlined" sx={{ minHeight: 44 }} onClick={() => onOpen(c, names)}>{t('{ad} bağlantısında aç', { ad: c.name })}</Button>)}
                </Stack>
              )}
            </Box>
          );
        })}
      </Stack>
    </SectionCard>
  );
}
