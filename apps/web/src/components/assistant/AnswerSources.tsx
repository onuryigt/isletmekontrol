/**
 * u-ai: asistan yanıtında kaynak gösterimi. Yanıttaki `[K1]` imleri
 * dayandığı rapora giden bağlantıya döner; yanıtın neye dayandığı (panel
 * verisi, eklenen belge ya da hiçbiri) ve verinin okunduğu an yazılır.
 */
import { Link, Typography } from '@mui/material';
import { Fragment } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { t as translate, tx } from '../../i18n';
import type { AiGrounding, AiSource } from '../../lib/ai';
import { fmtDateTime } from '../../lib/format';

export const MARK = /\[(K\d{1,3})\]/g;

/** Aynı kuralı yanıt içindeki imlere ve altındaki kaynak listesine uygula. */
export function isPanelSource(path: string): boolean {
  if (!/^\/panel(?:\/|[?#]|$)/.test(path) || path.includes('\\')) return false;
  try {
    const { pathname } = new URL(path, 'https://panel.invalid');
    return pathname === '/panel' || pathname.startsWith('/panel/');
  } catch {
    return false;
  }
}

/** k4-sadakat (78): kayıt kaynağının tür adı; etiket "Kişi: Ad" biçiminde gösterilir. */
const KIND_NOUN: Record<NonNullable<AiSource['kind']>, string> = {
  person: tx('Kişi'),
  stockProduct: tx('Stok ürünü'),
  sale: tx('Adisyon'),
  invoice: tx('Fatura'),
  party: tx('Cari'),
};

/** Kaynağın görünen adı: kayıtsa türüyle birlikte. */
export function sourceLabel(src: AiSource): string {
  const noun = src.kind ? KIND_NOUN[src.kind] : undefined;
  return noun ? translate('{kind}: {label}', { kind: translate(noun), label: src.label }) : src.label;
}

/** Yanıt metni: imler kaynağa bağlantı (yolu yoksa yalnız etiket) olarak gösterilir. */
export function AnswerText({ content, sources }: { content: string; sources: AiSource[] }) {
  const byRef = new Map(sources.filter((s) => s.ref).map((s) => [s.ref!, s]));
  if (!byRef.size) return <>{content}</>;
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of content.matchAll(MARK)) {
    const src = byRef.get(m[1]!);
    if (!src) continue;
    parts.push(content.slice(last, m.index));
    const name = translate('Kaynak {ref}: {label}', { ref: m[1]!, label: sourceLabel(src) });
    parts.push(
      <sup key={`${m.index}-${m[1]}`}>
        {isPanelSource(src.path) ? (
          <Link component={RouterLink} to={src.path} aria-label={name} title={sourceLabel(src)} underline="hover">
            {m[1]}
          </Link>
        ) : (
          <abbr title={sourceLabel(src)} aria-label={name}>
            {m[1]}
          </abbr>
        )}
      </sup>,
    );
    last = m.index! + m[0].length;
  }
  parts.push(content.slice(last));
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>{p}</Fragment>
      ))}
    </>
  );
}

const GROUNDING_TEXT: Record<Exclude<AiGrounding, 'none'>, string> = {
  data: tx('Dayanak: panel verisi'),
  document: tx('Dayanak: eklenen belge'),
  mixed: tx('Dayanak: panel verisi ve eklenen belge'),
};

/** Dayanak satırı: yanıt verisiz üretildiyse kullanıcı açıkça uyarılır. */
export function GroundingNote({ grounding, asOf, intent }: { grounding?: AiGrounding | null; asOf?: string | null; intent: string | null }) {
  if (!grounding || intent === 'help') return null;
  if (grounding === 'none') {
    return (
      <Typography variant="caption" color="warning.main" component="div" sx={{ mt: 0.5 }} data-testid="ai-grounding">
        {translate('Panel verisine dayanmıyor; genel bilgi olarak değerlendirin.')}
      </Typography>
    );
  }
  return (
    <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }} data-testid="ai-grounding">
      {translate(GROUNDING_TEXT[grounding])}
      {asOf ? ` · ${translate('{time} verisi', { time: fmtDateTime(asOf) })}` : ''}
    </Typography>
  );
}
