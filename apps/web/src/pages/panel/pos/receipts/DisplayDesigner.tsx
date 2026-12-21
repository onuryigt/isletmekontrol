import { Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { DisplayStage, type DisplayDesign, type Slide } from '../../../pos/display/DisplayStage';
import { useLogoUrl } from '../../settings/BusinessLogo';
import { Check, Pick, Row, Section, useSave } from '../KitchenPanel';
import { t, tx } from '../../../../i18n';

const layouts = [
  ['SLIDES', tx('Tam ekran')],
  ['SPLIT', tx('Bölünmüş ekran')],
  ['LOGO', tx('Logo ve mesaj')],
] as const;

interface DesignerProps {
  businessId: string;
  name: string;
  hasLogo: boolean;
  saved: DisplayDesign;
  slides: Slide[];
  pending?: Slide;
  logoUpdatedAt?: string | null;
  onDirty(value: boolean): void;
}

export function DisplayDesigner({ businessId, name, hasLogo, logoUpdatedAt, saved, slides, pending, onDirty }: DesignerProps) {
  const [draft, setDraft] = useState<DisplayDesign>();
  const [index, setIndex] = useState(0);
  const [portrait, setPortrait] = useState(false);
  const [showFeedback, setFeedback] = useState(false);
  const active = Math.max(0, Math.min(index, slides.length - 1));
  const slide = pending ?? slides[active];
  const design = draft ?? saved;
  const save = useSave();
  const logo = useLogoUrl({ id: businessId, logoMime: hasLogo ? 'image' : null, logoUpdatedAt });
  const change = (patch?: Partial<DisplayDesign>) => {
    setFeedback(false);
    setDraft(patch ? { ...design, ...patch } : undefined);
    onDirty(!!patch);
  };
  return <Section title={t('Karşılama ekranı')}>
    <Typography variant="body2" color="text.secondary">
      {t('Tasarım işletmenin tüm şubelerinde geçerlidir. Slaytları şubeye özel yayımlayabilirsiniz.')}
    </Typography>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) minmax(0, 1.2fr)' }, gap: 2 }}>
      <Stack spacing={2} sx={{ minWidth: 0 }}>
        <Row>{layouts.map(([layout, label]) => <Button key={layout} aria-pressed={design.layout === layout}
          variant={design.layout === layout ? 'contained' : 'outlined'} disabled={save.busy} sx={{ minHeight: 44 }}
          onClick={() => change({ layout })}>{t(label)}</Button>)}</Row>
        <TextField label={t('Karşılama mesajı')} value={design.welcome} disabled={save.busy} placeholder={t('Hoş geldiniz')}
          slotProps={{ htmlInput: { maxLength: 100 } }} onChange={e => change({ welcome: e.target.value })} />
        <Row>
          <TextField label={t('Arka plan')} type="color" size="small" value={design.background} disabled={save.busy}
            sx={{ width: 120 }} slotProps={{ inputLabel: { shrink: true } }} onChange={e => change({ background: e.target.value })} />
          {design.layout !== 'LOGO' && <Box sx={{ pointerEvents: save.busy ? 'none' : 'auto' }}>
            <Pick label={t('Görsel ve video')} options={{ contain: t('Tamamını göster'), cover: t('Ekranı doldur') }}
              value={design.fit} onChange={fit => !save.busy && change({ fit: fit === 'cover' ? 'cover' : 'contain' })} />
          </Box>}
        </Row>
        <Row>
          <Check label={t('İşletme logosunu göster')} value={design.showLogo} onChange={showLogo => !save.busy && change({ showLogo })} />
          <Button href={'/panel/isletmeler?logo=' + businessId}>{hasLogo ? t('Logoyu değiştir') : t('Logo yükle')}</Button>
        </Row>
      </Stack>
      <Box sx={{ minWidth: 0 }}>
        <Box role="region" aria-label={t('Müşteri ekranı ön izlemesi')} sx={{ aspectRatio: portrait ? '9 / 16' : '16 / 9', width: portrait ? 'min(62%, 24vh)' : '100%', mx: 'auto', overflow: 'hidden', borderRadius: 2 }}>
          <DisplayStage design={design} name={name} logo={logo && <img alt={t('İşletme logosu')} src={logo} />} slide={slide} />
        </Box>
        <Row>
          <Button aria-pressed={portrait} sx={{ minHeight: 44 }} onClick={() => setPortrait(!portrait)}>
            {portrait ? t('Yatay ön izle') : t('Dikey ön izle')}
          </Button>
          {!pending && slides.length > 1 && design.layout !== 'LOGO' && <>
            <Button sx={{ minHeight: 44 }} onClick={() => setIndex((active + slides.length - 1) % slides.length)}>{t('Önceki')}</Button>
            <span>{active + 1} / {slides.length}</span>
            <Button sx={{ minHeight: 44 }} onClick={() => setIndex((active + 1) % slides.length)}>{t('Sonraki')}</Button>
          </>}
        </Row>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {design.layout === 'LOGO' ? t('Bu düzende slaytlar oynatılmaz.') : pending ? t('Yeni slaytın ön izlemesi. Yayına almak için slaytı ekleyin.') :
            slide ? t('Seçili şubeden bir slayt gösteriliyor.') : t('Bu şubede yayında slayt yok. İşletme adı ve mesaj gösterilir.')}
        </Typography>
      </Box>
    </Box>
    <Row>
      <Button variant="contained" disabled={!draft || save.busy} onClick={async () => {
        const ok = await save.run(async api => {
          await api.put('/pos/customer-displays/design', { businessId, design: { ...design, welcome: design.welcome.trim() } });
          return true;
        }, t('Karşılama ekranı kaydedildi.'));
        if (ok) change();
        setFeedback(true);
      }}>{t('Tasarımı kaydet')}</Button>
      {draft && <Button disabled={save.busy} onClick={() => change()}>{t('Değişiklikleri geri al')}</Button>}
    </Row>
    {showFeedback && save.feedback}
  </Section>;
}
