import { Alert, Box, Button, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ring, useClock } from '../deviceScreen';
import { connectLive } from '../liveStream';

interface Entry { ticketId: string; number: string; expiresAt?: string }
interface Board {
  board: { name: string; theme: string; sound: boolean }; serverNow: string; branchName: string;
  columns: Record<string, Entry[]>;
}
const colors: Record<string, string[]> = { DARK: ['#101820', '#f4f6f9', '#69eda1'], LIGHT: ['#fafafa', '#172536', '#006741'], CONTRAST: ['black', 'white', 'yellow'], BRAND: ['#043745', 'white', '#7cffed'] };
export function BoardPage() {
  const { anahtar } = useParams();
  const [board, set] = useState<Board>();
  const [offline, disconnected] = useState(false);
  const [gone, stop] = useState('');
  const [sound, enable] = useState(false);
  const [offset, sync] = useState(0);
  const now = useClock() + offset;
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
        const ids = data.columns.ready.map(r => r.ticketId);
        if (sound && data.board.sound && seen && ids.some(id => !seen?.has(id))) ring();
        seen = new Set(ids);
        sync(Date.parse(data.serverNow) - Date.now());
        set(data);
      },
    });
  }, [anahtar, sound]);
  const [bgcolor, color, ready] = colors[board?.board.theme ?? 'DARK'] ?? colors.DARK;
  return <Box component="main" sx={{ minHeight: '100dvh', bgcolor, color, p: '3vh', textAlign: 'center' }}>
    {gone ? <Typography variant="h3">{gone}</Typography> : <>
      {offline && <Alert severity="warning">Bağlantı yok. Yeniden bağlanılıyor.</Alert>}
      {board && <>
        <Typography variant="h4">{board.branchName} · {board.board.name}</Typography>
        {board.board.sound && !sound && <Button color="inherit" onClick={() => { ring(); enable(true); }}>Sesi açmak için dokunun</Button>}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3,1fr)' }, gap: 2, mt: '4vh' }}>
          {Object.entries({ queued: 'Sırada', preparing: 'Hazırlanıyor', ready: 'Hazır' }).map(([key, label]) => <Box key={key} sx={{ color: key === 'ready' ? ready : color }}>
            <Typography component="h2" sx={{ fontSize: 'clamp(24px,3vw,72px)', borderBottom: '2px solid', pb: 1 }}>{label}</Typography>
            {board.columns[key].filter(r => !r.expiresAt || Date.parse(r.expiresAt) > now).map(r => <Box key={r.ticketId} sx={{ fontSize: '8vh', fontWeight: 800, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>{r.number}</Box>)}
          </Box>)}
        </Box>
      </>}
    </>}
  </Box>;
}
