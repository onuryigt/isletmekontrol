import { Box } from '@mui/material';
import { useDs } from '../../design/ds';
import { FIXTURE_LABEL, footprint, type FloorArea, type FloorTable, type LayoutFixture } from '../../lib/posFloor';

/** Keep every saved grid line, giving aisles less space than occupied tracks. */
export function floorTracks(area: FloorArea, horizontal: boolean) {
  const sizes = Array<number>(horizontal ? area.gridCols : area.gridRows).fill(16);
  function reserve(item: LayoutFixture | FloorTable, minimum: number) {
    const { x, y, w, h } = footprint(item);
    const start = horizontal ? x : y;
    const span = horizontal ? w : h;
    for (let i = start; i < start + span; i++) {
      sizes[i] = Math.max(sizes[i], Math.ceil(minimum / span));
    }
  }
  area.fixtures.forEach(item => reserve(item, horizontal ? 76 : 62));
  area.tables.forEach(item => reserve(item, horizontal ? 148 : 144));
  return {
    template: sizes.map(size => size === 16 ? '16px' : `minmax(${size}px, ${size}fr)`).join(' '),
    minimum: sizes.reduce((sum, size) => sum + size, 0),
  };
}

/** Yön bulmaya yarayan kapı, kasa, bölücü: düz kutu ya da ince çizgi. */
export function FloorFixture({ fixture }: { fixture: LayoutFixture }) {
  const ds = useDs();
  const b = footprint(fixture);
  const line = fixture.kind.startsWith('DIVIDER_') || fixture.kind === 'WINDOW';
  const vertical = b.h > b.w || (b.h === b.w && fixture.kind === 'DIVIDER_V');
  const label = fixture.kind === 'LABEL';
  return (
    <Box aria-hidden data-shape={fixture.shape ?? 'RECT'} sx={{
      gridColumn: `${b.x + 1} / span ${b.w}`, gridRow: `${b.y + 1} / span ${b.h}`,
      display: 'grid', placeItems: 'center', textAlign: 'center', minWidth: 0,
      fontSize: 13, color: ds.ink2, fontWeight: 600, overflowWrap: 'anywhere',
      ...(!label && { m: '7px', p: 0.5, bgcolor: ds.accentSoft, borderRadius: fixture.shape === 'ROUND' ? '50%' : '12px' }),
      ...(line && { ...(vertical ? { width: 6, justifySelf: 'center' } : { height: 6, alignSelf: 'center' }), p: 0, borderRadius: '3px', bgcolor: ds.line2 }),
    }}>
      {fixture.label || (!line && FIXTURE_LABEL[fixture.kind])}
    </Box>
  );
}
