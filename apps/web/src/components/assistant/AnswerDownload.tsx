/** Yanıttaki tabloyu Excel ya da CSV, açık grafiği PNG ya da SVG olarak indirir. */
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { IconButton, Menu, MenuItem, Tooltip } from '@mui/material';
import { useState } from 'react';

import { t } from '../../i18n';
import type { AiMessage } from '../../lib/ai';
import { saveBlob } from '../../lib/download';
import { exportTable } from '../table/ExportMenu';
import { fileNameOf } from '../table/exportTable';
import { chartImage, chartSource } from './AnswerCopy';

export function AnswerDownload({ m, chart }: { m: AiMessage; /** Ekrandaki grafik; kapalıysa null. */ chart(): SVGSVGElement | null }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [failed, setFailed] = useState(false);
  if (!m.table?.rows.length) return null;
  const title = t('Asistan yanıtı');
  const svg = anchor ? chart() : null;
  const pick = (run: () => void | Promise<void>) => () => {
    setAnchor(null);
    setFailed(false);
    void (async () => run())().catch(() => setFailed(true));
  };
  const table = () => ({ title, headers: m.table!.columns, rows: m.table!.rows });
  const label = failed ? t('Dosya hazırlanamadı') : t('Yanıtı indir');
  return (
    <>
      <Tooltip title={label}>
        <IconButton size="small" aria-label={label} aria-haspopup="menu" color={failed ? 'error' : 'default'} onClick={(e) => setAnchor(e.currentTarget)}>
          <DownloadIcon fontSize="inherit" />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        <MenuItem onClick={pick(() => exportTable(table(), 'xlsx'))}>{t('Tablo: Excel')}</MenuItem>
        <MenuItem onClick={pick(() => exportTable(table(), 'csv'))}>{t('Tablo: CSV')}</MenuItem>
        {svg && <MenuItem onClick={pick(async () => saveBlob(await chartImage(svg), fileNameOf(title, 'png')))}>{t('Grafik: PNG')}</MenuItem>}
        {svg && <MenuItem onClick={pick(() => saveBlob(new Blob([chartSource(svg)], { type: 'image/svg+xml' }), fileNameOf(title, 'svg')))}>{t('Grafik: SVG')}</MenuItem>}
      </Menu>
    </>
  );
}
