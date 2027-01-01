import type { KeyboardEvent } from 'react';

/**
 * Art arda sayı girilen listelerde Enter (telefonda "İleri") sıradaki kutuya geçer; son kutuda klavye kapanır.
 * Kutular `data-sirali` ile işaretlenir; kapalı kutu atlanır.
 */
export const SEQUENCE = { 'data-sirali': '', enterKeyHint: 'next' } as const;

export function enterNext(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
  e.preventDefault();
  const all = [...document.querySelectorAll<HTMLInputElement>('input[data-sirali]:not(:disabled)')];
  const next = all[all.indexOf(e.target) + 1];
  if (!next) return e.target.blur();
  next.focus();
  next.select();
  next.scrollIntoView?.({ block: 'center' });
}
