import { guestWords } from './guestWords';
import { useEffect, useState } from 'react';

// Ortak cihazda kullanıcı girdisi, hesap bilgisi ve sunucu mesajı okunmaz.
export type KioskStep = 'welcome' | 'closed' | 'place' | 'member' | 'home' | 'menu' | 'option' | 'name' | 'number' | 'check' | 'points' | 'basket' | 'track';

export function KioskVoice({ step, lang = 'tr' }: { step: KioskStep | undefined; lang?: string }) {
  const words = guestWords(lang);
  const prompts = words.prompts;
  const code = lang.toLowerCase().split(/[-_]/)[0];
  const [voice, select] = useState<SpeechSynthesisVoice>();
  const [on, toggle] = useState(false);
  const [failed, fail] = useState(false);
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance !== 'function') return;
    function refresh() {
      try {
        const local = synth.getVoices().find(v => v.localService && v.lang.toLowerCase().split(/[-_]/)[0] === code && (code === 'tr' || words !== guestWords('tr')));
        select(local);
        if (!local) toggle(false);
      } catch { select(undefined); toggle(false); }
    }
    refresh();
    synth.addEventListener?.('voiceschanged', refresh);
    return () => synth.removeEventListener?.('voiceschanged', refresh);
  }, [code, words]);
  useEffect(() => {
    if (!on || !voice || !step) return;
    const synth = window.speechSynthesis;
    let active = true;
    const stop = () => { if (active) { toggle(false); fail(true); } };
    try {
      const utterance = new SpeechSynthesisUtterance(prompts[step]);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onerror = stop;
      synth.speak(utterance);
    } catch { stop(); }
    return () => {
      active = false;
      try { synth.cancel(); } catch { /* Ses sürücüsü kapanmış olabilir. */ }
    };
  }, [on, voice, step, prompts]);
  if (!voice) return null;
  return <>
    <button aria-pressed={on} onClick={() => { fail(false); toggle(!on); }}>{words.voice}</button>
    {failed && <small role="status">{words.failed}</small>}
  </>;
}
