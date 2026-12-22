import { Alert, Box, Button, Dialog, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useLayoutEffect, useRef, useState } from 'react';
import LockOutlined from '@mui/icons-material/LockOutlined';

import { ApiError } from '../../api/client';
import type { LoginChallenge, LoginResponse } from '../../api/types';
import { useLanguage } from '../../i18n';

type Props = {
  email: string;
  authenticate(input: { password: string } | { challenge: string; code: string }): Promise<LoginResponse | LoginChallenge | null>;
  logout(): void;
};

/** BrowserRouter dinleyicisinden önce kurulmalı. Kilit açıldıktan sonra
 * normal gezinmeye karışmaz ve geçmişe fazladan kayıt eklemez. */
export function useLockHistory(locked: boolean) {
  const index = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    index.current = locked ? window.history.state?.idx : undefined;
  }, [locked]);
  useLayoutEffect(() => {
    const keepForm = (event: PopStateEvent) => {
      const from = index.current;
      const next = event.state?.idx;
      if (from === undefined || !Number.isSafeInteger(from) || !Number.isSafeInteger(next)) return;
      event.stopImmediatePropagation();
      if (next !== from) window.history.go(from - next);
    };
    window.addEventListener('popstate', keepForm, true);
    return () => window.removeEventListener('popstate', keepForm, true);
  }, []);
}

/** Alttaki form bellekte kalır. Kişi doğrulanmadan form görünmez ve kapanmaz. */
export function SessionLock({ authenticate, logout, email }: Props) {
  const { t } = useLanguage();
  const [challenge, setChallenge] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!busy && error) input.current?.focus();
  }, [busy, error]);
  useLayoutEffect(() => {
    const hidden = new Set<HTMLElement>();
    const shield = () => {
      for (const node of Array.from(document.body.children)) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.hasAttribute('data-session-lock')) {
          // Geç açılan bir diyalog, en üstteki parola alanını gizleyemez.
          if (node.getAttribute('aria-hidden') === 'true') node.removeAttribute('aria-hidden');
          continue;
        }
        if (node.hasAttribute('inert')) continue;
        node.setAttribute('inert', '');
        hidden.add(node);
      }
    };
    const observer = new MutationObserver(shield);
    observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['aria-hidden'] });
    document.documentElement.setAttribute('data-session-locked', '');
    shield();
    const guard = (event: KeyboardEvent) => {
      const inside = event.target instanceof Element && event.target.closest('[data-session-lock]');
      if (!inside || event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && ['k', 'p'].includes(event.key.toLowerCase()))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!inside) input.current?.focus();
      }
    };
    window.addEventListener('keydown', guard, true);
    return () => {
      window.removeEventListener('keydown', guard, true);
      observer.disconnect();
      document.documentElement.removeAttribute('data-session-locked');
      for (const node of hidden) node.removeAttribute('inert');
    };
  }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current) return;
    const field = event.currentTarget.elements.namedItem('answer') as HTMLInputElement;
    const answer = field.value;
    if (!answer) return;
    field.value = '';
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await authenticate(challenge ? { challenge, code: answer.trim() } : { password: answer });
      if (result && 'twoFactorRequired' in result) setChallenge(result.challenge);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Bir sorun oluştu. Lütfen tekrar deneyin.'));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog open fullScreen data-session-lock="" onKeyDown={event => event.stopPropagation()} disableEscapeKeyDown aria-labelledby="session-lock-title"
      sx={{ zIndex: theme => theme.zIndex.tooltip + 1, '& .MuiDialog-paper': { bgcolor: 'background.default' } }}>
      <style>{'@media print { html[data-session-locked] body { display: none !important; } }'}</style>
      <Box sx={{ m: 'auto', width: '100%', maxWidth: 420, p: 3, boxSizing: 'border-box' }}>
        <Stack component="form" onSubmit={submit} spacing={2.5}>
          <LockOutlined color="primary" sx={{ fontSize: 36 }} />
          <Typography id="session-lock-title" component="h1" variant="h5" fontWeight={700}>
            {t('Oturumunuz sona erdi. Lütfen yeniden giriş yapın.')}
          </Typography>
          <Typography sx={{ overflowWrap: 'anywhere' }}>{email}</Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField key={challenge ?? 'password'} name="answer" inputRef={input} autoFocus required disabled={busy}
            type={challenge ? 'text' : 'password'} autoComplete={challenge ? 'one-time-code' : 'current-password'}
            label={challenge ? t('Doğrulama kodu ya da yedek kod') : t('Parola')} />
          <Button type="submit" variant="contained" size="large" disabled={busy} sx={{ minHeight: 48 }}>{t('Giriş yap')}</Button>
          {challenge && <Button disabled={busy} onClick={() => { setError(''); setChallenge(null); }}>{t('Geri dön')}</Button>}
          <Button color="inherit" onClick={logout}>{t('Çıkış yap')}</Button>
        </Stack>
      </Box>
    </Dialog>
  );
}
