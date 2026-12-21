import {brandColors} from './tokens';

/** Decorative next to the configurable product name. */
export function BrandMark({size = 32, color = brandColors.mint}: {size?: number; color?: string}) {
  return <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false" style={{display:'block',flexShrink:0}}>
    <rect width="32" height="32" rx="9" fill={color}/>
    <g fill={brandColors.ink}>
      <rect x="7" y="7" width="5" height="5" rx="2"/>
      <rect x="7" y="14" width="5" height="11" rx="2.5"/>
      <rect x="16" y="7" width="6" height="18" rx="3" transform="rotate(30 19 16)"/>
      <circle cx="23" cy="22" r="3"/>
    </g>
  </svg>;
}
