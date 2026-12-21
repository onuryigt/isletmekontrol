/** İndirme merkezi: firma tarafı sorguları ve tipler. */
import { useMutation } from '@tanstack/react-query';

import { API_BASE } from '../config';
import { useAccountQuery } from './queries';
import { useSession } from './session';
import { currentLocale } from '../i18n';

export type DownloadPlatform = 'windows' | 'android' | 'ios' | 'linux' | 'macos';

export interface DownloadRelease {
  id: string;
  productKey: string;
  platform: DownloadPlatform;
  name: string;
  summary: string;
  version: string;
  notes: string;
  requiredSku: string | null;
  requiredLabel: string | null;
  fileName: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  publishedAt: string | null;
  isCurrent: boolean;
}

export interface DownloadProduct extends DownloadRelease {
  locked: boolean;
  older: DownloadRelease[];
}

export interface DownloadList {
  items: DownloadProduct[];
  linkTtlSec: number;
}

export const PLATFORM_LABEL: Record<DownloadPlatform, string> = {
  windows: 'Windows', android: 'Android', ios: 'iOS', linux: 'Linux', macos: 'macOS',
};

export const useDownloads = () => useAccountQuery<DownloadList>('downloads', '/downloads');

/** Bayt → okunur boyut (MB, KB). */
export function fmtSize(bytes: number | null): string {
  if (bytes === null) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toLocaleString(currentLocale(), { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString(currentLocale())} KB`;
}

/** Kurulum notu: satır başına bir adım ("- " ya da "1." öneki atılır). */
export function noteSteps(notes: string): string[] {
  return notes.split(/\r?\n/).map((l) => l.trim().replace(/^([-•*]|\d+[.)])\s+/, '')).filter(Boolean);
}

/**
 * Kısa ömürlü bağlantı alır ve tarayıcının kendi indiricisiyle açar (dosya
 * belleğe alınmaz). Oturum başlığı bağlantıya hiç girmez.
 */
export function useStartDownload() {
  const { api } = useSession();
  return useMutation({
    mutationFn: async (id: string) => {
      const link = await api.post<{ url: string; expiresAt: string; sha256: string; fileName: string }>(`/downloads/${id}/link`);
      const a = document.createElement('a');
      a.href = `${API_BASE}${link.url}`;
      a.rel = 'noopener';
      a.download = link.fileName ?? '';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return link;
    },
  });
}

export function useDownloadQr(id: string | null) {
  return useAccountQuery<{ url: string; svg: string }>('downloads', `/downloads/${id}/qr`, !!id, ['qr', id]);
}
