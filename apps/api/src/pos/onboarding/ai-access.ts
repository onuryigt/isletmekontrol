import type { Access, BranchRef } from '../../access/access';

export function aiAccessReason(access: Access, branch: BranchRef, writable: boolean) {
  if (!writable) return 'Yapay zekâ için etkin bir hesap gerekiyor.';
  if (!access.moduleEnabled('AI')) return 'Yapay zekâ asistanı modülü kapalı.';
  if (!access.coversBranch('AI_USE', branch) && !access.coversBranch('AI_MANAGE', branch)) {
    return 'Bu şubede yapay zekâ kullanma yetkiniz yok.';
  }
  return null;
}
