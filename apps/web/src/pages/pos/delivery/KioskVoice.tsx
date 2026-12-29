import { guestWords, type KioskStep } from './guestWords';
import { useEffect, useState } from 'react';

// Ortak cihazda kullanıcı girdisi, hesap bilgisi ve sunucu mesajı okunmaz.
export type { KioskStep } from './guestWords';

export function KioskVoice({ step, lang = 'tr', direct }: { direct: boolean; step: KioskStep | undefined; lang?: string }) {
  const words = guestWords(lang);
  const prompt = step && words.prompts[step]
    .replace('{add}', words.add)
    .replace('{details}', words.details)
    .replace('{submit}', direct ? words.send : words.approve);
  const code = lang.toLowerCase().split(/[-_]/)[0];
  const [voice, select] = useState<SpeechSynthesisVoice>();
  const [on, toggle] = useState(false);
  const [failed, fail] = useState(false);
  useEffect(() => {
    fail(false);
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
    // Dil değiştiği ilk çizimde önceki ses hâlâ seçili olabilir.
    if (!on || !voice || !prompt || voice.lang.toLowerCase().split(/[-_]/)[0] !== code) return;
    const synth = window.speechSynthesis;
    let active = true;
    const stop = () => { if (active) { toggle(false); fail(true); } };
    try {
      const utterance = new SpeechSynthesisUtterance(prompt);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onerror = stop;
      synth.speak(utterance);
    } catch { stop(); }
    return () => {
      active = false;
      try { synth.cancel(); } catch { /* Ses sürücüsü kapanmış olabilir. */ }
    };
  }, [on, voice, code, prompt]);
  if (!voice) return null;
  return <>
    <button aria-pressed={on} onClick={() => { fail(false); toggle(!on); }}>{words.voice}</button>
    {failed && <small role="status">{words.failed}</small>}
  </>;
}
