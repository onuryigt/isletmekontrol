import { Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { DisplayStage, type DisplayDesign, type Slide } from '../../../pos/display/DisplayStage';
import { useLogoUrl } from '../../settings/BusinessLogo';
import { Check, Pick, Row, Section, useSave } from '../KitchenPanel';

const layouts = [
  ['SLIDES', 'Tam ekran'],
  ['SPLIT', 'Bölünmüş ekran'],
  ['LOGO', 'Logo ve mesaj'],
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
  return <Section title="Karşılama ekranı">
    <Typography variant="body2" color="text.secondary">
      Tasarım işletmenin tüm şubelerinde geçerlidir. Slaytları şubeye özel yayımlayabilirsiniz.
    </Typography>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) minmax(0, 1.2fr)' }, gap: 2 }}>
      <Stack spacing={2} sx={{ minWidth: 0 }}>
        <Row>{layouts.map(([layout, label]) => <Button key={layout} aria-pressed={design.layout === layout}
          variant={design.layout === layout ? 'contained' : 'outlined'} disabled={save.busy} sx={{ minHeight: 44 }}
          onClick={() => change({ layout })}>{label}</Button>)}</Row>
        <TextField label="Karşılama mesajı" value={design.welcome} disabled={save.busy} placeholder="Hoş geldiniz"
          slotProps={{ htmlInput: { maxLength: 100 } }} onChange={e => change({ welcome: e.target.value })} />
        <Row>
          <TextField label="Arka plan" type="color" size="small" value={design.background} disabled={save.busy}
            sx={{ width: 120 }} slotProps={{ inputLabel: { shrink: true } }} onChange={e => change({ background: e.target.value })} />
          {design.layout !== 'LOGO' && <Box sx={{ pointerEvents: save.busy ? 'none' : 'auto' }}>
            <Pick label="Görsel ve video" options={{ contain: 'Tamamını göster', cover: 'Ekranı doldur' }}
              value={design.fit} onChange={fit => !save.busy && change({ fit: fit === 'cover' ? 'cover' : 'contain' })} />
          </Box>}
        </Row>
        <Row>
          <Check label="İşletme logosunu göster" value={design.showLogo} onChange={showLogo => !save.busy && change({ showLogo })} />
          <Button href={'/panel/isletmeler?logo=' + businessId}>{hasLogo ? 'Logoyu değiştir' : 'Logo yükle'}</Button>
        </Row>
      </Stack>
      <Box sx={{ minWidth: 0 }}>
        <Box role="region" aria-label="Müşteri ekranı ön izlemesi" sx={{ aspectRatio: portrait ? '9 / 16' : '16 / 9', width: portrait ? 'min(62%, 24vh)' : '100%', mx: 'auto', overflow: 'hidden', borderRadius: 2 }}>
          <DisplayStage design={design} name={name} logo={logo && <img alt="İşletme logosu" src={logo} />} slide={slide} />
        </Box>
        <Row>
          <Button aria-pressed={portrait} sx={{ minHeight: 44 }} onClick={() => setPortrait(!portrait)}>
            {portrait ? 'Yatay ön izle' : 'Dikey ön izle'}
          </Button>
          {!pending && slides.length > 1 && design.layout !== 'LOGO' && <>
            <Button sx={{ minHeight: 44 }} onClick={() => setIndex((active + slides.length - 1) % slides.length)}>Önceki</Button>
            <span>{active + 1} / {slides.length}</span>
            <Button sx={{ minHeight: 44 }} onClick={() => setIndex((active + 1) % slides.length)}>Sonraki</Button>
          </>}
        </Row>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {design.layout === 'LOGO' ? 'Bu düzende slaytlar oynatılmaz.' : pending ? 'Yeni slaytın ön izlemesi. Yayına almak için slaytı ekleyin.' :
            slide ? 'Seçili şubeden bir slayt gösteriliyor.' : 'Bu şubede yayında slayt yok. İşletme adı ve mesaj gösterilir.'}
        </Typography>
      </Box>
    </Box>
    <Row>
      <Button variant="contained" disabled={!draft || save.busy} onClick={async () => {
        const ok = await save.run(async api => {
          await api.put('/pos/customer-displays/design', { businessId, design: { ...design, welcome: design.welcome.trim() } });
          return true;
        }, 'Karşılama ekranı kaydedildi.');
        if (ok) change();
        setFeedback(true);
      }}>Tasarımı kaydet</Button>
      {draft && <Button disabled={save.busy} onClick={() => change()}>Değişiklikleri geri al</Button>}
    </Row>
    {showFeedback && save.feedback}
  </Section>;
}
