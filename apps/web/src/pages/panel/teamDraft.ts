import type { Role } from '../../api/types';

export interface TeamDraft {
  id: number;
  label: string;
  email: string;
  roleId: string;
}

export const TEAM_LIMIT = 25;

// İsim veya templateKey tek başına yetkiyi göstermez. Personel şablonu da
// düzenlenebildiği için toplu davette yalnız bu temel izinlerin alt kümeleri var.
const staffScopes: Record<string, string> = {
  BUSINESS_VIEW: 'BRANCH', BRANCH_VIEW: 'BRANCH', SHIFT_VIEW: 'OWN',
  ATTENDANCE_SELF: 'OWN', ATTENDANCE_VIEW: 'OWN', LEAVE_REQUEST: 'OWN',
  TASK_VIEW: 'OWN', COUNT_SUBMIT: 'OWN', BONUS_SELF: 'OWN',
  LOYALTY_OPERATE: 'BRANCH', POS_SELL: 'BRANCH', POS_VIEW_ALL_TICKETS: 'BRANCH', POS_VIEW_CLOSED_TICKETS: 'BRANCH', POS_VIEW_PAST_TICKETS: 'BRANCH', POS_TAKE_PAYMENT: 'BRANCH', POS_REPRINT: 'BRANCH',
};

export function isTeamRole(role: Role) {
  return !role.isOwner && (role.templateKey === null || role.templateKey === 'STAFF') &&
    role.permissions.every(({ permission, scope }) => staffScopes[permission] === scope);
}

export function address(text: string) {
  return text.trim().toLowerCase();
}

function words(text: string) {
  return text.toLocaleLowerCase('tr-TR').split(/[^\p{L}]+/u).filter(Boolean);
}

const manager = /^(?:müdür|mudur|yönetici|yonetici|sahip|patron|admin|owner|manager|sorumlu|direktör|şef)/;
const job = /^(?:garson|kasiyer|barista|kurye|aşçı|asci|komi|personel|bulaşıkçı|tezgahtar|pizzacı|usta|kasa|servis|mutfak)/;
const mailbox = /[^\s,;:<>()"@]*@[^\s,;:<>()"]*/g;

function suggest(label: string, choices: Role[]): string {
  const terms = words(label);
  if (terms.some((s) => manager.test(s))) return '';
  const stem = (word: string) => word.match(job)?.[0] ?? word;
  const matches = choices.filter((r) => {
    const title = words(r.name);
    if (title.length === 1 && job.test(title[0]) && terms.some((term) => stem(term) === title[0])) return true;
    return title.length > 0 && (' ' + terms.join(' ') + ' ').includes(' ' + title.join(' ') + ' ');
  });
  if (matches.length === 1) return matches[0].id;
  if (matches.length > 1) return '';
  return choices.find((r) => r.templateKey === 'STAFF')?.id ?? '';
}

// İsim, açıklama ve e-posta yerel kalır. Eksik satırları da döndürürüz:
// adres uydurulmaz ve bir sonraki kişinin adresi sessizce alınmaz.
export function parseTeam(text: string, roles: Role[]): TeamDraft[] {
  const choices = roles.filter(isTeamRole);
  const drafts: TeamDraft[] = [];
  function append(part: string) {
    const emails = part.match(mailbox) ?? [];
    const label = part.replace(mailbox, '').replace(/[<>()",;:]/gu, ' ').replace(/\s+/gu, ' ').replace(/^[\s\d•.\-–]+|[\s.\-–]+$/gu, '');
    if (!label && emails.length === 0) return;
    for (const email of emails.length ? emails : ['']) {
      // Aynı cümlede sınırı belirsiz iki adres çıkarsa açık rol seçimi gerekir.
      drafts.push({ id: drafts.length, label, email: address(email.replace(/[.!?]+$/u, '')), roleId: emails.length > 1 ? '' : suggest(label, choices) });
      if (drafts.length > TEAM_LIMIT) break;
    }
  }
  for (const line of text.split(/(?:\r?\n|\s+(?:ve|ile|ayrıca|and|und|et|y|и)\s+|[.!?]\s+|•)/iu)) {
    // Virgül ve noktalı virgül hem kişi ayırıcı hem elektronik tablo sütunu olabilir.
    let current = '';
    for (const part of line.split(/[,;،\t]/).map((s) => s.trim()).filter(Boolean)) {
      const token = words(part);
      const detail = token.length === 1 && (job.test(token[0]) || manager.test(token[0]));
      const justEmail = part.includes('@') && !words(part.replace(mailbox, '')).length;
      if (current && !(detail || (justEmail && !current.includes('@')))) {
        append(current);
        current = '';
      }
      current = (current + ' ' + part).trim();
      if (drafts.length > TEAM_LIMIT) return drafts;
    }
    append(current);
    if (drafts.length > TEAM_LIMIT) break;
  }
  return drafts;
}

export function draftProblem(row: TeamDraft, rows: TeamDraft[], taken: Set<string>) {
  const email = address(row.email);
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/u.test(email) || email.length > 254) return 'invalid';
  if (rows.some((r) => r.id !== row.id && address(r.email) === email)) return 'duplicate';
  if (taken.has(email)) return 'existing';
  return null;
}
