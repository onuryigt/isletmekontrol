/**
 * İstekte veritabanının saklayamadığı değer: sıfır baytı, eşi olmayan yarım
 * emoji ve boş bırakılamayan alana gelen null.
 *
 * İsteğe girişte değil, veritabanı değeri geri çevirdiğinde bakılır: bazı
 * uçlar metni kendisi temizler, bazıları saklamaz (parola, asistana eklenen
 * belge) ve bu istekler çalışmayı sürdürür. Dış bildirimin gövdesi ve imzası
 * da hiç değişmez. Kayıttan önce ücretli iş yapan uç metne kendisi baştan
 * bakar (`assertSaveable`).
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { tmsg } from '../i18n/msg';

export interface Rejected {
  statusCode: 400;
  code: 'TEXT_INVALID' | 'VALUE_REQUIRED';
  /** Alanın istekteki yolu (`checklist.1.text`); değerin kendisi yazılmaz. */
  field: string;
  message: string;
}

/** 22021: metinde sıfır baytı, 22P05: JSON'da sıfır baytı; ötekiler eşi olmayan yarım karakter. */
const BAD_TEXT = /\b(?:22021|22P05)\b|hex escape|surrogate/;
const ANSI = /\u001b\[[0-9;]*m/g;

const unsaveable = (s: string) => /[\0\p{Cs}]/u.test(s);

/** Gövdenin, metinlerinden kaydedilemeyen karakterler çıkarılmış kopyası. */
export const saveableCopy = <T extends object>(body: T): T =>
  JSON.parse(JSON.stringify(body), (_key, v: unknown) => (typeof v === 'string' ? v.replace(/[\0\p{Cs}]/gu, '') : v)) as T;

interface Node {
  key?: string;
  value: unknown;
  parent?: Node;
}

/** Bütün değerler, istekteki sırasıyla; yığın taşmasın diye kendi yığınıyla gezer. */
function* walk(root: unknown): Generator<Node> {
  const stack: Node[] = [{ value: root }];
  while (stack.length) {
    const at = stack.pop()!;
    yield at;
    if (!at.value || typeof at.value !== 'object' || Buffer.isBuffer(at.value)) continue;
    for (const [key, value] of Object.entries(at.value).reverse()) stack.push({ key, value, parent: at });
  }
}

function pathOf(node: Node | undefined): string {
  const keys: string[] = [];
  for (let at = node; at?.key !== undefined; at = at.parent) keys.push(at.key);
  return keys.reverse().join('.');
}

/** Kaydedilemeyen ilk metnin yanıtı; hepsi kaydedilebiliyorsa null. */
function badText(root: unknown): Rejected | null {
  for (const node of walk(root)) {
    const badKey = node.key !== undefined && unsaveable(node.key);
    if (!badKey && !(typeof node.value === 'string' && unsaveable(node.value))) continue;
    return { statusCode: 400, code: 'TEXT_INVALID', field: pathOf(badKey ? node.parent : node), message: tmsg('Metinde kaydedilemeyen bir karakter var. Metni silip yeniden yazın.') };
  }
  return null;
}

/** Kaydedilecek metinler kaydedilebilir mi? Kayıttan önce dışarıya iş yaptıran uçlar için. */
export function assertSaveable(values: Record<string, unknown>): void {
  const bad = badText(values);
  if (bad) throw new BadRequestException(bad);
}

/** Metin çevrilen satırın alanı null olamaz mı? Hata yalnız ilişkiyi suçlayabildiği için şemaya da bakılır. */
function required(error: string, name: string): boolean {
  if (new RegExp(`Argument \`${name}\` (?:must not be null|is missing)`).test(error)) return true;
  if (!new RegExp(`\\b${name}: null\\b`).test(error)) return false;
  const model = /\.(\w+)\.\w+\(\)` invocation/.exec(error)?.[1];
  const field = Prisma.dmmf.datamodel.models.find((m) => m.name.toLowerCase() === model?.toLowerCase())?.fields.find((f) => f.name === name);
  return field?.kind !== 'object' && !!field?.isRequired;
}

/** Hatanın nedeni istekteki değerse 400 yanıtı; değilse null (sunucunun kendi hatası 500 kalır). */
export function rejectedValue(error: Error, request: { body?: unknown; query?: unknown; params?: unknown }): Rejected | null {
  const text = error.message.replace(ANSI, '');
  const parts = [request.body, request.query, request.params];
  // Doğrulama hatası isteğin verisini de basar; metin hatası yalnız son satırda ya da hata kodunda aranır.
  const cause = error instanceof Prisma.PrismaClientValidationError ? (text.trim().split('\n').at(-1) ?? '') : `${text} ${JSON.stringify((error as Prisma.PrismaClientKnownRequestError).meta ?? {})}`;
  if (BAD_TEXT.test(cause)) {
    for (const part of parts) {
      const bad = badText(part);
      if (bad) return bad;
    }
  }
  if (error instanceof Prisma.PrismaClientValidationError) {
    for (const part of parts) {
      for (const node of walk(part)) {
        if (node.value !== null || !node.key || !/^\w+$/.test(node.key) || !required(text, node.key)) continue;
        const field = pathOf(node);
        return { statusCode: 400, code: 'VALUE_REQUIRED', field, message: tmsg('{alan} alanı boş bırakılamaz; değer gönderin ya da alanı hiç göndermeyin.', { alan: field }) };
      }
    }
  }
  return null;
}
