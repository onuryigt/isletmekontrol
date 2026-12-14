import { useEffect, useState, type ReactNode } from 'react';
import { createApi } from '../../api/client';
import { readTerminalToken, writeTerminalToken } from '../../lib/posTerminal';
import { PairScreen } from './PairScreen';

export const device = createApi({ getToken: readTerminalToken, getAccountId: () => null });
export function deviceHeaders(): Record<string, string> {
  const token = readTerminalToken();
  return token ? { Authorization: 'Bearer ' + token } : {};
}

export function DeviceScreen({ children }: { children: ReactNode }) {
  const [paired, setPaired] = useState(!!readTerminalToken());
  if (paired) return children;
  return <PairScreen onPair={async code => {
    const result = await device.post<{ deviceToken: string }>('/pos/terminal/pair', { code });
    writeTerminalToken(result.deviceToken);
    setPaired(true);
  }} />;
}

export function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

let audio: AudioContext | undefined;
export function ring() {
  if (!window.AudioContext) return;
  audio ??= new AudioContext();
  void audio.resume().catch(() => { });
  const tone = audio.createOscillator();
  const gain = audio.createGain();
  tone.frequency.value = 880;
  gain.gain.setValueAtTime(0.18, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.5);
  tone.connect(gain).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + 0.5);
}
