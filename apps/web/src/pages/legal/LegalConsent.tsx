import { Checkbox, FormControlLabel, FormHelperText, Link, Stack } from '@mui/material';

export type Consent = { terms: boolean; privacy: boolean };

/** Kayıtta ve davetle katılımda iki zorunlu onay kutusu. Metinler yeni sekmede açılır. */
export function LegalConsent({ value, onChange, showError }: { value: Consent; onChange(v: Consent): void; showError?: boolean }) {
  const missing = showError && (!value.terms || !value.privacy);
  return (
    <Stack spacing={0}>
      <FormControlLabel
        control={<Checkbox checked={value.terms} onChange={(e) => onChange({ ...value, terms: e.target.checked })} />}
        label={
          <>
            <Link href="/kullanim-kosullari" target="_blank" rel="noopener">
              Kullanım koşullarını
            </Link>{' '}
            okudum ve kabul ediyorum.
          </>
        }
      />
      <FormControlLabel
        control={<Checkbox checked={value.privacy} onChange={(e) => onChange({ ...value, privacy: e.target.checked })} />}
        label={
          <>
            <Link href="/kvkk" target="_blank" rel="noopener">
              KVKK aydınlatma metnini
            </Link>{' '}
            okudum.
          </>
        }
      />
      {missing && <FormHelperText error>Devam etmek için iki kutuyu da işaretleyin.</FormHelperText>}
    </Stack>
  );
}

export const consentBody = (c: Consent) => ({ acceptTerms: c.terms, acceptPrivacyNotice: c.privacy });
export const consentGiven = (c: Consent) => c.terms && c.privacy;
