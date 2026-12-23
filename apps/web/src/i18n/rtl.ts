/** stylis'in bildirim öğesi (türleri paketle gelmiyor; yalnız kullanılan alanlar). */
interface Element { type: string; props: unknown; children: unknown; return: string }

/**
 * Sağdan sola diller için küçük stylis eklentisi: soldaki kenar boşluğunu
 * sağa, sağdakini sola çevirir. Yalnız bu uygulamada geçen biçimler: yön
 * adı içeren özellikler (margin-left, padding-right, border-left-color,
 * left/right, border-top-left-radius), text-align/float/clear değerleri ve
 * dört değerli margin/padding kısaltması. Dönüşümde yalnız pikselle verilen
 * yatay kayma çevrilir (kutu etiketi, anahtar düğmesi); ortalama için kullanılan
 * yüzdeler ve gölge dokunulmaz. Simgeler ayrıca çevrilmez.
 */
const swapWord = (s: string) => s.replace(/left|right/g, (m) => (m === 'left' ? 'right' : 'left'));

const VALUE_SWAP = new Set(['text-align', 'float', 'clear', 'justify-self', 'transform-origin']);
const FOUR = new Set(['margin', 'padding', 'border-width', 'border-color', 'border-style', 'inset']);

export function flipDeclaration(prop: string, value: string): [string, string] {
  if (/(^|-)(left|right)(-|$)/.test(prop)) {
    // border-top-left-radius → border-top-right-radius; left → right.
    return [swapWord(prop), value];
  }
  if (VALUE_SWAP.has(prop)) return [prop, value.replace(/\b(left|right)\b/g, (m) => (m === 'left' ? 'right' : 'left'))];
  if (prop === 'transform') {
    return [prop, value.replace(/\b(translate(?:X|3d)?\()(-?)(\d*\.?\d+)px/g, (all, fn, sign, n) => (Number(n) === 0 ? all : `${fn}${sign ? '' : '-'}${n}px`))];
  }
  if (FOUR.has(prop)) {
    const parts = value.trim().split(/\s+(?![^(]*\))/);
    if (parts.length === 4 && !/!important/.test(value)) return [prop, [parts[0], parts[3], parts[2], parts[1]].join(' ')];
  }
  if (prop === 'border-radius') {
    const parts = value.trim().split(/\s+(?![^(]*\))/);
    if (parts.length === 4 && !value.includes('/')) return [prop, [parts[1], parts[0], parts[3], parts[2]].join(' ')];
  }
  return [prop, value];
}

export function rtlPlugin(element: Element): void {
  if (element.type !== 'decl' || typeof element.props !== 'string' || typeof element.children !== 'string') return;
  const [prop, value] = flipDeclaration(element.props, element.children);
  if (prop === element.props && value === element.children) return;
  element.return = `${prop}:${value};`;
}
