/** Yenilikler (51. aşama): hesap tarafı sorguları ve tipler. */
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { qs } from './pano';
import { useAccountQuery } from './queries';
import { useSession } from './session';
import { tx } from '../i18n';

export type ReleaseKind = 'NEW' | 'IMPROVEMENT' | 'FIX';
export type BannerTone = 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';
export type ReleaseScope = 'PANEL' | 'API';

export const KIND_LABEL: Record<ReleaseKind, string> = { NEW: tx('Yeni'), IMPROVEMENT: tx('İyileştirme'), FIX: tx('Düzeltme') };
export const SCOPE_LABEL: Record<ReleaseScope, string> = { PANEL: tx('Panel'), API: 'API' };

export interface ReleaseNoteItem {
  id: string;
  slug: string;
  title: string;
  summary: string;
  kind: ReleaseKind;
  kindLabel: string;
  scope: ReleaseScope;
  scopeLabel: string;
  moduleKey: string | null;
  moduleLabel: string | null;
  permission: string | null;
  breaking: boolean;
  effectiveAt: string | null;
  publishedAt: string;
  relevant: boolean;
  tryPath: string | null;
  /** Kapak görseli (eski sunucuda yok). */
  coverUrl?: string | null;
  read: boolean;
}

export interface ReleaseNoteList {
  items: ReleaseNoteItem[];
  totals: { all: number; unread: number; api: number };
  modules: { key: string; label: string; count?: number }[];
}

export interface ReleaseNoteDetail extends ReleaseNoteItem {
  body: string;
  newer: { slug: string; title: string } | null;
  older: { slug: string; title: string } | null;
}

export interface UnreadCount {
  unread: number;
  unreadRelevant: number;
  /** Kapatılmamış duyuru bantları; eski sunucu göndermez. */
  banners?: { id: string; slug: string; title: string; summary: string; tone: BannerTone }[];
}

export interface ReleaseFilter {
  q?: string;
  kind?: string;
  scope?: string;
  module?: string;
  unread?: boolean;
}

export const useReleaseNotes = (f: ReleaseFilter, enabled = true) =>
  useAccountQuery<ReleaseNoteList>('release-notes', `/release-notes${qs({ q: f.q, kind: f.kind, scope: f.scope, module: f.module, unread: f.unread ? 'true' : undefined })}`, enabled, [
    'list',
    f.q,
    f.kind,
    f.scope,
    f.module,
    f.unread,
  ]);
export const useReleaseNote = (slug: string | undefined, enabled = true) =>
  useAccountQuery<ReleaseNoteDetail>('release-notes', `/release-notes/${encodeURIComponent(slug ?? '')}`, !!slug && enabled, ['detail', slug]);
export const useReleaseUnread = (enabled = true) => useAccountQuery<UnreadCount>('release-notes', '/release-notes/unread-count', enabled, ['unread']);

export function useMarkRead() {
  const { api } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'all') => (id === 'all' ? api.post<UnreadCount>('/release-notes/read-all') : api.post<UnreadCount>(`/release-notes/${id}/read`)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['release-notes'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

/** Ana sayfadaki duyurular; bilmeyen eski sunucuda bölüm çizilmez. */
export const useHomeNotes = (enabled = true) =>
  useAccountQuery<{ items: Pick<ReleaseNoteDetail, 'id' | 'slug' | 'title' | 'summary' | 'body' | 'tryPath' | 'coverUrl'>[] }>('release-notes', '/release-notes/home', enabled, ['home']);

/**
 * Yenilik metni sade biçimde yazılır: boş satır paragrafı ayırır, "- "
 * ile başlayan satırlar madde olur. HTML yorumlanmaz.
 */
export function noteBlocks(body: string): ({ kind: 'p'; text: string } | { kind: 'ul'; items: string[] })[] {
  const out: ({ kind: 'p'; text: string } | { kind: 'ul'; items: string[] })[] = [];
  for (const chunk of body.replace(/\r\n/g, '\n').split(/\n\s*\n/)) {
    const lines = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    if (lines.every((l) => /^[-•*]\s+/.test(l))) out.push({ kind: 'ul', items: lines.map((l) => l.replace(/^[-•*]\s+/, '')) });
    else out.push({ kind: 'p', text: lines.join(' ') });
  }
  return out;
}
