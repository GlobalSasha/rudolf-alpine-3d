/**
 * Unified 2-tone glossy SVG icon registry for «Alpine Toy Gloss».
 * Every icon shares the #072f68 outline weight and crisp white specular highlight
 * so UI badges match the Rudolf medallion across Android, iOS, macOS, and Windows.
 */

export type UiIconSize = 'xs' | 'sm' | 'md' | 'lg';

const STROKE = 'stroke="#072f68" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"';

const ICON_BODY = {
  ski: `<g transform="rotate(-35 12 12)"><rect x="7" y="2" width="4" height="20" rx="2" fill="#4cc3ff" ${STROKE}/><rect x="13" y="2" width="4" height="20" rx="2" fill="#ffd24d" ${STROKE}/><path d="M8.5 5v4M14.5 5v4" stroke="#fff" stroke-width="1.2" stroke-linecap="round"/></g>`,
  snowboard: `<g transform="rotate(-35 12 12)"><rect x="7.5" y="1.5" width="9" height="21" rx="4.5" fill="#ff5468" ${STROKE}/><rect x="9" y="6.5" width="6" height="3" rx="1" fill="#ffd24d" ${STROKE}/><rect x="9" y="14.5" width="6" height="3" rx="1" fill="#ffd24d" ${STROKE}/></g>`,
  sled: `<path d="M3 16h15a3 3 0 0 0 3-3" stroke="#072f68" stroke-width="3.2" stroke-linecap="round"/><path d="M3 16h15a3 3 0 0 0 3-3" stroke="#ffd24d" stroke-width="1.6" stroke-linecap="round"/><rect x="4" y="9" width="13" height="4" rx="1.5" fill="#c47d44" ${STROKE}/><path d="M7 13v3M14 13v3" ${STROKE}/>`,
  saucer: `<ellipse cx="12" cy="13" rx="9" ry="5" fill="#4cc3ff" ${STROKE}/><ellipse cx="12" cy="12" rx="5.5" ry="2.6" fill="#ffd24d" ${STROKE}/><path d="M5.5 11.5c1.5-1 3.5-1.5 6.5-1.5" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/>`,
  trophy: `<path d="M7 4h10l-1 6a4 4 0 0 1-8 0z" fill="#ffd24d" ${STROKE}/><path d="M7 6H4.5c0 3 1.4 4.2 3 4.2M17 6h2.5c0 3-1.4 4.2-3 4.2" fill="none" stroke="#072f68" stroke-width="1.7" stroke-linecap="round"/><rect x="10.2" y="14" width="3.6" height="3.2" fill="#f5ad26" ${STROKE}/><rect x="7.5" y="17" width="9" height="3" rx="1.4" fill="#c67a0c" ${STROKE}/><path d="M9.5 6.2h2.2" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/>`,
  duel: `<path d="M4 20L19 5M15 5h4v4" stroke="#072f68" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 20L19 5" stroke="#ff5468" stroke-width="1.8" stroke-linecap="round"/><path d="M20 20L5 5M9 5H5v4" stroke="#072f68" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 20L5 5" stroke="#4cc3ff" stroke-width="1.8" stroke-linecap="round"/>`,
  gift: `<rect x="4" y="9" width="16" height="11" rx="2" fill="#ff5468" ${STROKE}/><rect x="3" y="6.5" width="18" height="4" rx="1.5" fill="#ff7d8d" ${STROKE}/><rect x="10.3" y="6.5" width="3.4" height="13.5" fill="#ffd24d" stroke="#072f68" stroke-width="1.2"/><path d="M12 6.5c-2.5-3.2-5-.8-2.5 0M12 6.5c2.5-3.2 5-.8 2.5 0" fill="#ffd24d" ${STROKE}/>`,
  cookie: `<circle cx="12" cy="12" r="8.5" fill="#e8a454" ${STROKE}/><circle cx="9.2" cy="9.5" r="1.4" fill="#5c3317"/><circle cx="14.5" cy="9" r="1.2" fill="#5c3317"/><circle cx="11.5" cy="14" r="1.5" fill="#5c3317"/><circle cx="15.6" cy="14.2" r="1.1" fill="#5c3317"/><path d="M7.5 8a5.5 5.5 0 0 1 4.5-2.6" stroke="#fff0c8" stroke-width="1.3" stroke-linecap="round"/>`,
  star: `<path d="M12 2.8l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" fill="#ffd24d" ${STROKE}/><path d="M10.5 9l1.5-3.2" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/>`,
  starDim: `<path d="M12 2.8l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" fill="rgba(255,255,255,0.22)" stroke="rgba(255,255,255,0.62)" stroke-width="1.5" stroke-linejoin="round"/>`,
  starWhite: `<path d="M12 2.8l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" fill="#fff"/>`,
  timer: `<circle cx="12" cy="13.5" r="7.5" fill="#7ad8ff" ${STROKE}/><path d="M9.5 3.5h5M12 3.5V6M12 13.5V9.5M12 13.5l3 2" stroke="#072f68" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="13.5" r="1.2" fill="#072f68"/>`,
  flag: `<path d="M5 20V4" stroke="#072f68" stroke-width="2.2" stroke-linecap="round"/><rect x="6" y="4" width="13" height="9.5" rx="1.5" fill="#fff" ${STROKE}/><path d="M6 4h3.25v3.2H6zm6.5 0h3.25v3.2H12.5zM9.25 7.2h3.25v3.1H9.25zm6.5 0H19v3.1h-3.25zM6 10.3h3.25v3.2H6zm6.5 0h3.25v3.2H12.5z" fill="#0b3c94"/>`,
  chalet: `<path d="M3 11.5L12 4l9 7.5v8.5H3z" fill="#c47d44" ${STROKE}/><path d="M2 12l10-8.2L22 12" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 12l10-8.2L22 12" stroke="#072f68" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><rect x="9.5" y="13.5" width="5" height="6.5" rx="1" fill="#ffd24d" ${STROKE}/>`,
  lock: `<path d="M7.5 11V8a4.5 4.5 0 0 1 9 0v3" stroke="#072f68" stroke-width="2.2" stroke-linecap="round"/><rect x="5" y="11" width="14" height="10" rx="2.5" fill="#ffd24d" ${STROKE}/><circle cx="12" cy="15.8" r="1.6" fill="#072f68"/>`,
  crown: `<path d="M3 17L5 7l5 4.5L12 5l2 6.5L19 7l2 10z" fill="#ffd24d" ${STROKE}/><rect x="3" y="17" width="18" height="3" rx="1.2" fill="#e59312" ${STROKE}/>`,
  snow: `<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" stroke="#7ad8ff" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="12" r="2.2" fill="#fff" stroke="#072f68" stroke-width="1.3"/>`,
  sun: `<circle cx="12" cy="12" r="4.6" fill="#ffd24d" ${STROKE}/><path d="M12 2.5v2.3M12 19.2v2.3M2.5 12h2.3M19.2 12h2.3M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6" stroke="#ffe48d" stroke-width="2" stroke-linecap="round"/>`,
  blizzard: `<path d="M4 9h11a2.5 2.5 0 1 0-2.4-3.2M3 13h15a2.5 2.5 0 1 1-2.4 3.2M6 17h6" stroke="#bfe9ff" stroke-width="2.3" stroke-linecap="round"/>`,
  soundOn: `<path d="M4 9.5h4l5-4v13l-5-4H4z" fill="#fff" ${STROKE}/><path d="M16.5 9a4.5 4.5 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11" stroke="#bfe9ff" stroke-width="2" stroke-linecap="round"/>`,
  soundOff: `<path d="M4 9.5h4l5-4v13l-5-4H4z" fill="#d8e8f8" ${STROKE}/><path d="M16 9.5l5 5M21 9.5l-5 5" stroke="#ff5468" stroke-width="2.4" stroke-linecap="round"/>`,
  music: `<path d="M10 17.5V6l9-2v11.5" stroke="#072f68" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 17.5V6l9-2v11.5" stroke="#bfe9ff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7.5" cy="17.5" r="2.6" fill="#ffd24d" ${STROKE}/><circle cx="16.5" cy="15.5" r="2.6" fill="#ffd24d" ${STROKE}/>`,
  haptics: `<rect x="7" y="4" width="10" height="16" rx="2.5" fill="#7ad8ff" ${STROKE}/><rect x="9.5" y="6.8" width="5" height="9" rx="1" fill="#fff"/><path d="M4 8.5v7M20 8.5v7M2 10.5v3M22 10.5v3" stroke="#ffd24d" stroke-width="1.8" stroke-linecap="round"/>`,
  gear: `<circle cx="12" cy="12" r="7" fill="#7ad8ff" ${STROKE}/><circle cx="12" cy="12" r="2.8" fill="#fff" ${STROKE}/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" stroke="#072f68" stroke-width="2" stroke-linecap="round"/>`,
  gearWhite: `<circle cx="12" cy="12" r="6.8" fill="#fff"/><circle cx="12" cy="12" r="2.9" fill="#1470e0"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2 2M16.5 16.5l2 2M18.5 5.5l-2 2M7.5 16.5l-2 2" stroke="#fff" stroke-width="2.3" stroke-linecap="round"/>`,
  pause: `<rect x="6" y="4.5" width="4.6" height="15" rx="1.6" fill="#072f68"/><rect x="13.4" y="4.5" width="4.6" height="15" rx="1.6" fill="#072f68"/>`,
  pauseWhite: `<rect x="6" y="4.5" width="4.6" height="15" rx="1.6" fill="#ffd24d" ${STROKE}/><rect x="13.4" y="4.5" width="4.6" height="15" rx="1.6" fill="#ffd24d" ${STROKE}/>`,
  retry: `<path d="M19 12a7 7 0 1 1-2.1-5" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><path d="M19 4v4.2h-4.2" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  retryDark: `<path d="M19 12a7 7 0 1 1-2.1-5" stroke="#0b3c94" stroke-width="2.4" stroke-linecap="round"/><path d="M19 4v4.2h-4.2" stroke="#0b3c94" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  play: `<path d="M7 4.8l12 7.2-12 7.2z" fill="#fff" stroke="#0b6830" stroke-width="1.4" stroke-linejoin="round"/>`,
  playGreen: `<path d="M8 5.2l11 6.8-11 6.8z" fill="#14a44d"/>`,
  plus: `<path d="M12 5v14M5 12h14" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`,
  close: `<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke="#072f68" stroke-width="2.6" stroke-linecap="round"/>`,
  mountain: `<path d="M2 19L9.5 5l6 10.5 3-4.5L22 19z" fill="#7ad8ff" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/><path d="M7.2 9.4l2.3-4.4 2.5 4.4z" fill="#fff"/>`,
  rudolf: `<g transform="scale(0.75)"><path d="M9 11L6 6M9 8.5L7.5 7M23 11L26 6M23 8.5L24.5 7" stroke="#5c3317" stroke-width="2.2" stroke-linecap="round"/><circle cx="16" cy="18.5" r="8.5" fill="#c47d44" stroke="#5c3317" stroke-width="1.3"/><ellipse cx="16" cy="21" rx="5.2" ry="3.8" fill="#f3d2b0"/><path d="M9.5 13C10.5 7.5 15 4.5 18.8 5.4C21.2 6 22.5 8.5 23 13Z" fill="#e0314b" stroke="#7d1026" stroke-width="1.1"/><path d="M10.4 10.6h12.2" stroke="#2f8f46" stroke-width="1.8"/><circle cx="23.4" cy="6.6" r="2.1" fill="#fff"/><rect x="8.8" y="11.6" width="14.4" height="2.8" rx="1.4" fill="#fff"/><circle cx="13" cy="17.6" r="1.45" fill="#2d1b10"/><circle cx="19" cy="17.6" r="1.45" fill="#2d1b10"/><circle cx="16" cy="20.4" r="2.65" fill="#ff2e4c"/></g>`,
  map: `<path d="M3 6.5l5.5-2.5L15 6.8l6-2.8v13.5l-6 2.7-6.5-2.7L3 20z" fill="#7ad8ff" ${STROKE}/><path d="M8.5 4v13.5M15 6.8v13.4" stroke="#072f68" stroke-width="1.4"/><circle cx="11.8" cy="11.5" r="1.8" fill="#ff5468" stroke="#fff" stroke-width="1"/>`,
  menu: `<path d="M4.5 7h15M4.5 12h15M4.5 17h15" stroke="#072f68" stroke-width="2.6" stroke-linecap="round"/>`,
  shield: `<path d="M12 3l7.5 3v5.5c0 4.6-3.1 8.3-7.5 9.6-4.4-1.3-7.5-5-7.5-9.6V6z" fill="#7ad8ff" ${STROKE}/><path d="M12 6.5v11.5" stroke="#fff" stroke-width="1.5" stroke-linecap="round" opacity="0.75"/>`,
} as const;

export type UiIconName = keyof typeof ICON_BODY;

export const UI_ICON_NAMES = Object.keys(ICON_BODY) as UiIconName[];

export function uiIcon(name: UiIconName, size: UiIconSize = 'md'): string {
  return `<svg class="ui-ico ui-ico-${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${ICON_BODY[name]}</svg>`;
}
