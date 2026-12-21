import { Checkbox, FormControlLabel, FormHelperText, Link, Stack } from '@mui/material';
import type { ReactNode } from 'react';

import { t } from '../../i18n';

const MARK = '\u0000';

/** Cümleyi bağlantı yerinden böler; dil söz dizimini değiştirse de bağlantı doğru yerde kalır. */
function withLink(sentence: string, link: ReactNode) {
  const [before, after = ''] = sentence.split(MARK);
  return <>{before}{link}{after}</>;
}

export type Consent = { terms: boolean; privacy: boolean };

/** Kayıtta ve davetle katılımda iki zorunlu onay kutusu. Metinler yeni sekmede açılır. */
export function LegalConsent({ value, onChange, showError }: { value: Consent; onChange(v: Consent): void; showError?: boolean }) {
  const missing = showError && (!value.terms || !value.privacy);
  return (
    <Stack spacing={0}>
      <FormControlLabel
        control={<Checkbox checked={value.terms} onChange={(e) => onChange({ ...value, terms: e.target.checked })} />}
        label={
          withLink(
            t('{kosullar} okudum ve kabul ediyorum.', { kosullar: MARK }),
            <Link href="/kullanim-kosullari" target="_blank" rel="noopener">
              {t('Kullanım koşullarını')}
            </Link>,
          )
        }
      />
      <FormControlLabel
        control={<Checkbox checked={value.privacy} onChange={(e) => onChange({ ...value, privacy: e.target.checked })} />}
        label={
          withLink(
            t('{kvkk} okudum.', { kvkk: MARK }),
            <Link href="/kvkk" target="_blank" rel="noopener">
              {t('KVKK aydınlatma metnini')}
            </Link>,
          )
        }
      />
      {missing && <FormHelperText error>{t('Devam etmek için iki kutuyu da işaretleyin.')}</FormHelperText>}
    </Stack>
  );
}

export const consentBody = (c: Consent) => ({ acceptTerms: c.terms, acceptPrivacyNotice: c.privacy });
export const consentGiven = (c: Consent) => c.terms && c.privacy;
