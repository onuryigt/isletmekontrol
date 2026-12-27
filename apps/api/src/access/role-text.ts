/**
 * Hazır rollerin açıklaması ve izin adları istek dilinde. Veritabanında ve
 * izin kaydında Türkçe metin durur; çeviri yalnız yanıtta yapılır.
 */
import { t, TRANSLATED_LANGUAGES, type Lang } from '../i18n/dictionary';
import { getPermission } from './permissions';
import { ROLE_TEMPLATES } from './role-templates';

interface DescribedRole {
  templateKey: string | null;
  description: string | null;
}

const presetText = (role: { templateKey: string | null }) => ROLE_TEMPLATES.find((r) => r.key === role.templateKey)?.description;

/** Hazır rolün değiştirilmemiş açıklaması çevrilir; işletmenin yazdığı metne dokunulmaz. */
export function roleDescription(role: DescribedRole, lang: Lang): string | null {
  return role.description !== null && role.description === presetText(role) ? t(lang, role.description) : role.description;
}

/**
 * Rol formu gördüğü açıklamayı geri gönderir. Hazır rolün çevrilmiş açıklaması
 * değiştirilmeden kaydedilirse Türkçe aslı saklanır; yoksa o dilde kalırdı.
 */
export function storedRoleDescription(role: { templateKey: string | null }, sent: string | undefined): string | undefined {
  const preset = presetText(role);
  return preset && sent !== undefined && TRANSLATED_LANGUAGES.some((lang) => t(lang, preset) === sent) ? preset : sent;
}

/** İzin kaydının istek dilindeki adı ve grubu; `groupKey` grubun değişmeyen (Türkçe) adıdır. */
export function permissionText(key: string, lang: Lang): { label: string; group: string; groupKey: string } {
  const groupKey = getPermission(key)?.group ?? '';
  return { label: permissionLabel(key, lang), group: groupKey && t(lang, groupKey), groupKey };
}

export const permissionLabel = (key: string, lang: Lang): string => {
  const label = getPermission(key)?.label;
  return label ? t(lang, label) : key;
};
