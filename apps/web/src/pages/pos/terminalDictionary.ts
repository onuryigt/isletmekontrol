/**
 * Kasanın on iki dilli sözlüğüne giden kapı. Sözlük büyüktür; kasa ekranı onu sayfayla birlikte
 * alır (internet kesikken de çalışır), panel ve misafir sayfaları ise yalnız gerekince indirir.
 */
import type { PosLanguage } from '../../lib/posFloor';

type Lookup = (language: PosLanguage, tr: string, english: string) => string;

let lookup: Lookup | null = null;
let asked = 0;
const listeners = new Set<() => void>();
const RETRY_MS = 30_000;

export const fillWords = (text: string, vars: Record<string, string>) => text.replace(/\{(\w+)\}/g, (all, k: string) => vars[k] ?? all);

/** `terminalWords` yüklenince kendini bildirir. */
export function registerWords(fn: Lookup) {
  lookup = fn;
  listeners.forEach((tell) => tell());
}
export const wordsReady = () => lookup !== null;
export function onWords(tell: () => void) {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}

/** Türkçe ve İngilizce sözlük istemez. Öteki dil sözlük inene kadar İngilizce görünür. */
export function word(language: PosLanguage, tr: string, english: string): string {
  if (language === 'tr') return tr;
  if (language === 'en') return english;
  if (lookup) return lookup(language, tr, english);
  if (Date.now() - asked > RETRY_MS) {
    asked = Date.now();
    void import('./terminalWords').catch(() => undefined);   // inmezse bir süre sonra yeniden denenir
  }
  return english;
}
