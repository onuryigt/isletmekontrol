/**
 * Bir kişinin belge onay kaydı: yazdırılabilir döküm (45. aşama). Panel
 * kabuğunun dışında, açık zeminde açılır; tarayıcının yazdır penceresiyle
 * kâğıda ya da PDF'e alınır.
 */
import PrintIcon from '@mui/icons-material/PrintOutlined';
import { Box, Button, Divider, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';

import type { AckPersonRecord } from '../../api/types';
import { AckBody } from '../../components/AckBody';
import { ErrorAlert, Loading } from '../../components/common';
import { useDs } from '../../design/ds';
import { useAckPersonRecord } from '../../lib/queries';
import { currentLocale, t, t as translate } from '../../i18n';

/** Zaman, hesabın saat diliminde ve saniyesiyle yazılır. */
function instant(value: string | null | undefined, timeZone: string): string {
  if (!value) return t('Kayıt yok');
  return new Intl.DateTimeFormat(currentLocale(), { timeZone, day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value));
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '200px 1fr' }, gap: { xs: 0, sm: 2 }, py: 0.6 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
        {children}
      </Typography>
    </Box>
  );
}

export function AckRecordPrintPage() {
  const { id, membershipId } = useParams<{ id: string; membershipId: string }>();
  const q = useAckPersonRecord(id, membershipId);
  const ds = useDs();
  const r = q.data;

  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'background.default', py: { xs: 2, md: 4 }, px: 2, '@media print': { p: 0, bgcolor: 'transparent' } }}>
      <Box sx={{ maxWidth: 820, mx: 'auto' }}>
        <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mb: 2, displayPrint: 'none' }}>
          <Button variant="contained" startIcon={<PrintIcon />} onClick={() => window.print()} disabled={!r}>
            {t('Yazdır ya da PDF olarak kaydet')}
          </Button>
        </Stack>
        <ErrorAlert error={q.error} />
        {q.isPending ? (
          <Loading />
        ) : r ? (
          <Box
            component="article"
            sx={{ bgcolor: 'background.paper', border: `1px solid ${ds.line}`, borderRadius: 2, p: { xs: 2.5, md: 5 }, '@media print': { border: 'none', p: 0, borderRadius: 0 } }}
          >
            <Typography variant="body2" color="text.secondary">
              {r.account.name}
            </Typography>
            <Typography variant="h5" component="h1" sx={{ mt: 0.5 }}>
              {t('Belge okundu onayı kaydı')}
            </Typography>
            <Divider sx={{ my: 2 }} />
            <Row label={t('Belge')}>{r.document.title}</Row>
            <Row label={t('Belge türü')}>{r.document.type?.name ?? translate('Belirtilmedi')}</Row>
            <Row label={t('Ad soyad')}>{r.person.name}</Row>
            <Row label={t('Rol')}>{r.person.roleName}</Row>
            {r.person.branchNames.length > 0 && <Row label={t('Çalıştığı şube')}>{r.person.branchNames.join(', ')}</Row>}

            {r.confirmations.length === 0 ? (
              <Typography sx={{ mt: 3 }} fontWeight={600}>
                {t('Bu kişi belgeyi henüz onaylamadı.')}
              </Typography>
            ) : (
              [...r.confirmations].reverse().map((c, i) => <Confirmation key={c.id} c={c} timeZone={r.timeZone} latest={i === 0} />)
            )}

            {r.responses.length > 0 && (
              <Box component="section" sx={{ mt: 4, breakInside: 'avoid' }}>
                <Typography variant="h6" component="h2">
                  {t('Soru ve itirazlar')}
                </Typography>
                {r.responses.map((x) => (
                  <Box key={x.id} sx={{ mt: 1.5 }}>
                    <Typography variant="body2" color="text.secondary">
                      {x.kind === 'REJECTION' ? t('İtiraz') : t('Soru')} · {instant(x.createdAt, r.timeZone)} · {t('Sürüm {surum}', { surum: x.versionNumber })}
                    </Typography>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
                      {x.note}
                    </Typography>
                    {x.answeredAt && (
                      <Typography variant="body2" sx={{ mt: 0.5, pl: 1.5, borderLeft: `2px solid ${ds.line2}`, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
                        {t('Yanıt ({kisi}, {tarih}):', { kisi: x.answeredByName ?? '', tarih: instant(x.answeredAt, r.timeZone) })} {x.answer}
                      </Typography>
                    )}
                  </Box>
                ))}
              </Box>
            )}

            <Divider sx={{ my: 3 }} />
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
              {r.legalNote}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
              {t('Döküm zamanı: {tarih} ({saatDilimi}). Saatler işletmenin saat dilimindedir.', { tarih: instant(r.generatedAt, r.timeZone), saatDilimi: r.timeZone })}
            </Typography>
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}

function Confirmation({ c, timeZone, latest }: { c: AckPersonRecord['confirmations'][number]; timeZone: string; latest: boolean }) {
  const ds = useDs();
  return (
    <Box component="section" sx={{ mt: 4 }} aria-label={t('Sürüm {versionNumber} onayı', { versionNumber: c.versionNumber })}>
      <Typography variant="h6" component="h2">
        {latest ? t('Sürüm {surum} onayı', { surum: c.versionNumber }) : t('Sürüm {surum} onayı (önceki sürüm)', { surum: c.versionNumber })}
      </Typography>
      <Box sx={{ mt: 1 }}>
        <Row label={t('Kayıt no')}>{c.recordNo}</Row>
        <Row label={t('Onaylayan')}>{c.personName}</Row>
        <Row label={t('Onay zamanı')}>{instant(c.confirmedAt, timeZone)}</Row>
        <Row label={t('Belgenin ilk açılışı')}>{instant(c.openedAt, timeZone)}</Row>
        <Row label={t('Kimlik doğrulama')}>{c.method === 'PASSWORD' ? t('Oturum açık kişi hesap parolasını yeniden girdi') : c.method}</Row>
        <Row label={t('IP adresi')}>{c.ip ?? t('Kayıt yok')}</Row>
        <Row label={t('Tarayıcı ya da cihaz')}>{c.userAgent ?? t('Kayıt yok')}</Row>
        <Row label={t('Sürümün yayın zamanı')}>{instant(c.versionPublishedAt, timeZone)}</Row>
        <Row label={t('İçerik özeti (SHA-256)')}>
          <Box component="span" sx={{ fontFamily: 'monospace', fontSize: 12 }}>
            {c.contentHash}
          </Box>
        </Row>
        <Row label={t('Özet doğrulaması')}>
          {c.hashMatches ? t('Saklanan sürümün özeti onay anındaki özetle aynı: içerik değişmedi.') : t('UYARI: saklanan sürümün özeti onay anındaki özetle uyuşmuyor.')}
        </Row>
        {c.versionFile && (
          <Row label={t('Ek dosya')}>
            {c.versionFile.name}{' (SHA-256: '}<Box component="span" sx={{ fontFamily: 'monospace', fontSize: 12 }}>{c.versionFile.sha256}</Box>)
          </Row>
        )}
      </Box>
      <Box sx={{ mt: 1.5, p: 1.5, border: `1px solid ${ds.line}`, borderRadius: 1.5, bgcolor: ds.surface2, breakInside: 'avoid' }}>
        <Typography variant="body2" color="text.secondary">
          {t('Kişinin onayladığı beyan')}
        </Typography>
        <Typography sx={{ mt: 0.25 }}>{c.statement}</Typography>
      </Box>
      <Typography variant="subtitle2" sx={{ mt: 2 }}>
        {t('Onaylanan metin: {baslik}', { baslik: c.versionTitle })}
      </Typography>
      <Box sx={{ mt: 1, pl: 2, borderLeft: `2px solid ${ds.line2}` }}>
        {c.versionBody.trim() ? <AckBody text={c.versionBody} dense /> : <Typography variant="body2">{t('Bu sürümün metni yok; içerik ek dosyadadır.')}</Typography>}
      </Box>
    </Box>
  );
}
