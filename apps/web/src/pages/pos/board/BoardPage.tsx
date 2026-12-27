import { Alert, Box, Button, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { APP_HEADERS, API_BASE } from '../../../config';
import { paletteOf, playBoardSound, type BoardColumns, type BoardLook } from '../../../lib/boardLook';
import { useClock } from '../deviceScreen';
import { connectLive } from '../liveStream';
import { BoardView } from './BoardView';

interface Board {
  board: { name: string; sound: boolean } & BoardLook; serverNow: string; branchName: string;
  columns: BoardColumns;
}

/** "Logo göster" açıksa logoyu bir kez alır; yoksa (204) ya da hata olursa gösterilmez. */
function useLogo(key: string | undefined, on: boolean | undefined) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!key || !on || typeof URL.createObjectURL !== 'function') return;
    let alive = true;
    let made: string | undefined;
    fetch(`${API_BASE}/pos/board/${encodeURIComponent(key)}/logo`, { headers: APP_HEADERS })
      .then(r => (r.status === 200 ? r.blob() : null))
      .then(b => { if (alive && b) setUrl(made = URL.createObjectURL(b)); })
      .catch(() => { });
    return () => { alive = false; setUrl(undefined); if (made) URL.revokeObjectURL(made); };
  }, [key, on]);
  return url;
}

export function BoardPage() {
  const { anahtar } = useParams();
  const [board, set] = useState<Board>();
  const [offline, disconnected] = useState(false);
  const [gone, stop] = useState('');
  const [sound, enable] = useState(false);
  const [offset, sync] = useState(0);
  const now = useClock() + offset;
  const logo = useLogo(anahtar, board?.board.showLogo);
  useEffect(() => {
    let seen: Set<string> | undefined;
    const fatal = (err: unknown) => stop((err as { code?: string }).code === 'POS_BOARD_INACTIVE' ? 'Bu ekran kapalı. Panelden etkinleştirin.' : 'Bağlantı değişti. Panelden yeni TV bağlantısını açın.');
    stop(''); set(undefined);
    return connectLive({
      path: '/pos/board/' + encodeURIComponent(anahtar ?? '') + '/stream', headers: () => ({}), idleMs: 32000,
      onFatal: fatal, onStatus: s => disconnected(s === 'polling'),
      onEvent: e => {
        if (e.type === 'gone') fatal(e);
        if (e.type !== 'board') return;
        const data = e as unknown as Board;
        const ids = [...data.columns.ready, ...(data.columns.delivery ?? [])].map(r => r.ticketId);
        if (sound && data.board.sound && seen && ids.some(id => !seen?.has(id))) playBoardSound(data.board.soundKind, data.board.soundVolume, data.board.soundRepeat);
        seen = new Set(ids);
        sync(Date.parse(data.serverNow) - Date.now());
        set(data);
      },
    });
  }, [anahtar, sound]);
  const { bg, ink } = paletteOf(board?.board ?? { theme: 'DARK' });
  if (gone || !board) return <Box component="main" sx={{ minHeight: 'var(--rp-screen-height, 100dvh)', bgcolor: bg, color: ink, p: '3vh', textAlign: 'center' }}>
    {gone && <Typography variant="h3">{gone}</Typography>}
    {!gone && offline && <Alert severity="warning">Bağlantı yok. Yeniden bağlanılıyor.</Alert>}
  </Box>;
  return <Box component="main">
    <BoardView title={`${board.branchName} · ${board.board.name}`} look={board.board} columns={board.columns} logoUrl={logo} now={now}
      top={<>
        {offline && <Alert severity="warning">Bağlantı yok. Yeniden bağlanılıyor.</Alert>}
        {board.board.sound && !sound && <Button color="inherit" onClick={() => { playBoardSound(board.board.soundKind, board.board.soundVolume, board.board.soundRepeat); enable(true); }}>Sesi açmak için dokunun</Button>}
      </>} />
  </Box>;
}
