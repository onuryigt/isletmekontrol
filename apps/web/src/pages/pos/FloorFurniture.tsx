import { Box, useTheme } from '@mui/material';
import { floorPalette } from '../../design/tokens';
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

export function FloorFixture({ fixture }: { fixture: LayoutFixture }) {
  const ds = useDs();
  const b = footprint(fixture);
  const plant = fixture.kind === 'PLANT';
  const divider = fixture.kind.startsWith('DIVIDER_');
  const vertical = b.h > b.w || (b.h === b.w && fixture.kind === 'DIVIDER_V');
  const isWindow = fixture.kind === 'WINDOW';
  const label = fixture.kind === 'LABEL';
  return (
    <Box aria-hidden data-shape={fixture.shape ?? 'RECT'} sx={{
      gridColumn: `${b.x + 1} / span ${b.w}`, gridRow: `${b.y + 1} / span ${b.h}`,
      display: 'grid', placeItems: 'center', alignContent: 'center', textAlign: 'center',
      fontSize: 12, color: ds.ink2, fontWeight: 700, overflowWrap: 'anywhere', minWidth: 0,
      borderRadius: fixture.shape === 'ROUND' ? '50%' : '10px',
      ...(!plant && !label && { m: 0.75, p: 0.5, bgcolor: ds.surface2, border: `1px solid ${ds.line2}`, boxShadow: `0 2px 0 ${ds.line2}` }),
      ...((divider || isWindow) && {
        ...(vertical ? { width: 8, justifySelf: 'center' } : { height: 8, alignSelf: 'center' }),
        bgcolor: divider ? ds.controlLine : ds.surface, border: isWindow ? `3px double ${ds.controlLine}` : 0, p: 0,
      }),
    }}>
      {plant && (
        <Box sx={{ width: 48, height: 48, position: 'relative', filter: `drop-shadow(1px 3px 2px ${floorPalette.leafShadow})` }}>
          {Array.from({ length: 8 }, (_, i) => (
            <span key={i} style={{
              position: 'absolute', bottom: '50%', left: '34%', width: '32%', height: '50%',
              borderRadius: '100% 0', background: i % 2 ? floorPalette.leaf : floorPalette.leafLight,
              transformOrigin: '50% 100%', transform: `rotate(${45 * i}deg)`,
            }} />
          ))}
        </Box>
      )}
      {fixture.label || (!divider && !isWindow && !plant && FIXTURE_LABEL[fixture.kind])}
    </Box>
  );
}

/** Chairs are decorative. The printed capacity stays exact for large banquet tables. */
export function Chairs({ table }: { table: FloorTable }) {
  const colors = floorPalette[useTheme().palette.mode];
  const count = Math.min(table.seats, 12);
  if (!count) return null;
  const turned = table.rotation === 90 || table.rotation === 270;
  const sides = count === 4 ? [1, 1, 1, 1] : [Math.ceil(count / 2), 0, Math.floor(count / 2), 0];
  if (turned) sides.unshift(sides.pop()!);
  return (
    <Box aria-hidden sx={{
      position: 'absolute', inset: 0, pointerEvents: 'none',
      '& span': {
        position: 'absolute', boxSizing: 'border-box', borderRadius: '9px',
        background: colors.chair,
        border: `4px solid ${colors.frame}`, boxShadow: `0 1px 3px ${floorPalette.frameShadow}`,
      },
    }}>
      {sides.map((n, side) => Array.from({ length: n }, (_, i) => {
        const along = `${100 * (i + 0.5) / n}%`;
        const size = `min(42px, ${90 / n}%)`;
        const inset = table.shape === 'ROUND' && n > 1 ? `${(1 - Math.sqrt(1 - (2 * (i + .5) / n - 1) ** 2)) * 50}%` : '0%';
        const offset = `calc(${inset} - 15px)`;
        return <span key={i} style={side % 2 === 0
          ? { width: size, height: 30, left: along, transform: 'translateX(-50%)', [side === 0 ? 'top' : 'bottom']: offset }
          : { height: size, width: 30, top: along, transform: 'translateY(-50%)', [side === 1 ? 'right' : 'left']: offset }} />;
      }))}
    </Box>
  );
}
