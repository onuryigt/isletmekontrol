import { useEffect, useState } from 'react';

// Ortak cihazda kullanıcı girdisi, hesap bilgisi ve sunucu mesajı okunmaz.
const prompts = {
  welcome: 'Siparişe başla düğmesine dokunun.',
  closed: 'Şu anda sipariş alınamıyor.',
  place: 'Burada yemek veya paket için seçim yapın.',
  member: 'Üye girişini tamamlayın veya menüye geri dönün.',
  home: 'Bir kategori ya da ürün seçin veya tüm menüyü açın.',
  menu: 'Ürünü bulun. Sepete ekle veya ayrıntılar düğmesine dokunun.',
  option: 'Ürün seçeneklerini kontrol edin.',
  name: 'Sipariş için adınızı girin.',
  number: 'İstenen masa veya işaretçi numarasını girin.',
  check: 'Devam etmek için ekrandaki uyarıyı kontrol edin.',
  wait: 'Sepet hesaplanıyor.',
  points: 'Devam etmek için puan seçimini tamamlayın.',
  basket: 'Sepeti kontrol edin. Siparişi tamamlamak için gönder düğmesine dokunun.',
  track: 'Sipariş durumunu ekrandan takip edin. Bitirdiğinizde yeni sipariş düğmesine dokunun.',
};
export type KioskStep = keyof typeof prompts;

export function KioskVoice({ step }: { step: KioskStep | undefined }) {
  const [voice, select] = useState<SpeechSynthesisVoice>();
  const [on, toggle] = useState(false);
  const [failed, fail] = useState(false);
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance !== 'function') return;
    function refresh() {
      try {
        const local = synth.getVoices().find(v => v.localService && /^tr([-_]|$)/i.test(v.lang));
        select(local);
        if (!local) toggle(false);
      } catch { select(undefined); toggle(false); }
    }
    refresh();
    synth.addEventListener?.('voiceschanged', refresh);
    return () => synth.removeEventListener?.('voiceschanged', refresh);
  }, []);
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
  }, [on, voice, step]);
  if (!voice) return null;
  return <>
    <button aria-pressed={on} onClick={() => { fail(false); toggle(!on); }}>Sesli yönlendirme</button>
    {failed && <small role="status">Ses açılamadı.</small>}
  </>;
}
