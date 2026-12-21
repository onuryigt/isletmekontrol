import type { Access, BranchRef } from '../../access/access';
import { tmsg } from '../../i18n/msg';

export function aiAccessReason(access: Access, branch: BranchRef, writable: boolean) {
  if (!writable) return tmsg('Yapay zekâ için etkin bir hesap gerekiyor.');
  if (!access.moduleEnabled('AI')) return tmsg('Yapay zekâ asistanı modülü kapalı.');
  if (!access.coversBranch('AI_USE', branch) && !access.coversBranch('AI_MANAGE', branch)) {
    return tmsg('Bu şubede yapay zekâ kullanma yetkiniz yok.');
  }
  return null;
}
