import { useEffect, useState } from 'react';

/** Tarayıcının "ana ekrana ekle" olayı (Chrome/Edge/Android). */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
}

export function isIos(userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  return /iphone|ipad|ipod/i.test(userAgent);
}

/**
 * Uygulamanın ana ekrana eklenip eklenemeyeceği:
 * - "prompt": tarayıcı kendi kurulum penceresini açabilir
 * - "ios": iPhone/iPad'de Paylaş > Ana Ekrana Ekle ile eklenir
 * - null: zaten kurulu ya da tarayıcı desteklemiyor
 */
export function useInstallPrompt() {
  const [event, setEvent] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvent(e as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setEvent(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const kind: 'prompt' | 'ios' | null = installed ? null : event ? 'prompt' : isIos() ? 'ios' : null;
  async function install() {
    if (!event) return;
    await event.prompt();
    const choice = await event.userChoice;
    if (choice.outcome === 'accepted') setInstalled(true);
    setEvent(null);
  }
  return { kind, install };
}
