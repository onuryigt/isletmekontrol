/** Input selection offsets and maxLength are UTF-16 code units, as in a textarea. */
function boundaries(text: string): number[] {
  // Segmenter is present in modern terminals; keep a conservative fallback for older webviews.
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale: string, options: { granularity: 'grapheme' }) => { segment(input: string): Iterable<{ index: number }> } }).Segmenter;
  if (Segmenter) return [...new Segmenter('tr', { granularity: 'grapheme' }).segment(text)].map(x => x.index).concat(text.length);
  const points = [0];
  let offset = 0;
  let join = false;
  let regionalCount = 0;
  for (const character of text) {
    const regional = /[\u{1F1E6}-\u{1F1FF}]/u.test(character);
    const mark = /\p{Mark}|\uFE0F|\u200D|[\u{1F3FB}-\u{1F3FF}]/u.test(character);
    if (offset && !mark && !join && !(regional && regionalCount % 2 === 1)) points.push(offset);
    regionalCount = regional ? regionalCount + 1 : 0;
    join = character === '\u200D';
    offset += character.length;
  }
  if (offset) points.push(offset);
  return points;
}

export function editNote(value: string, start: number, end: number, key: string, maxLength = Infinity): { value: string; cursor: number } {
  const bounds = boundaries(value);
  const clamp = (n: number) => Math.max(0, Math.min(value.length, Number.isFinite(n) ? Math.trunc(n) : 0));
  const low = clamp(Math.min(start, end));
  const high = clamp(Math.max(start, end));
  const before = (n: number) => bounds.filter(x => x <= n).at(-1) ?? 0;
  const after = (n: number) => bounds.find(x => x >= n) ?? value.length;
  const from = before(low);
  const to = low === high ? from : after(high);
  if (key === 'left') return { value, cursor: low !== high ? from : (bounds.filter(x => x < from).at(-1) ?? 0) };
  if (key === 'right') return { value, cursor: low !== high ? to : (bounds.find(x => x > from) ?? value.length) };
  if (key === 'back') {
    const deleteFrom = from === to ? (bounds.filter(x => x < from).at(-1) ?? 0) : from;
    return { value: value.slice(0, deleteFrom) + value.slice(to), cursor: deleteFrom };
  }
  const limit = Number.isFinite(maxLength) ? Math.max(0, Math.trunc(maxLength)) : Infinity;
  const available = Math.max(0, limit - (value.length - (to - from)));
  const insertEnd = boundaries(key).filter(x => x <= available).at(-1) ?? 0;
  const inserted = key.slice(0, insertEnd);
  return { value: value.slice(0, from) + inserted + value.slice(to), cursor: from + inserted.length };
}
