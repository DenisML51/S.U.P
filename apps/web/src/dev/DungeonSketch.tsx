import React from 'react';

/** Cells of the sketch and their side in px: a map of 32 × 22 cells, 70 px each. */
export const SKETCH = { columns: 32, rows: 22, cell: 70 } as const;

type Rect = [x: number, y: number, w: number, h: number];

const ROOMS: Rect[] = [
  [2, 2, 8, 7],
  [13, 3, 9, 8],
  [24, 2, 7, 6],
  [3, 13, 8, 7],
  [15, 14, 8, 7],
  [25, 12, 6, 8],
];
const CORRIDORS: Rect[] = [
  [10, 5, 3, 2],
  [22, 4, 2, 2],
  [5, 9, 2, 4],
  [17, 11, 2, 3],
  [23, 16, 2, 2],
  [11, 16, 4, 2],
  [27, 8, 2, 4],
];
const PILLARS: [number, number][] = [
  [15, 5],
  [19, 5],
  [15, 8],
  [19, 8],
];

/**
 * A dungeon drawn in SVG, standing in for a master's uploaded map in the showcase: stone floors,
 * walls, pillars and a pool, with no grid of its own (the board lays one over it). Development only.
 */
export const DungeonSketch: React.FC = () => {
  const { columns, rows, cell } = SKETCH;
  const px = ([x, y, w, h]: Rect) => ({ x: x * cell, y: y * cell, width: w * cell, height: h * cell });
  const floors = [...ROOMS, ...CORRIDORS];
  return (
    <svg width={columns * cell} height={rows * cell} viewBox={`0 0 ${columns * cell} ${rows * cell}`} className="block">
      <defs>
        <filter id="sketch-grain" x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="4" seed="7" />
          <feColorMatrix values="0 0 0 0 0.10  0 0 0 0 0.09  0 0 0 0 0.08  0 0 0 0.9 0" />
          <feComposite in2="SourceGraphic" operator="in" />
        </filter>
        <pattern id="sketch-flags" width={cell} height={cell} patternUnits="userSpaceOnUse">
          <rect width={cell} height={cell} fill="#5b5448" />
          <path
            d={`M0 ${cell * 0.5}H${cell * 0.62}M${cell * 0.62} 0V${cell}M${cell * 0.3} ${cell * 0.5}V${cell}`}
            stroke="#3e3830"
            strokeWidth="2"
          />
          <rect x="3" y="3" width={cell * 0.55} height={cell * 0.42} fill="#635b4e" opacity="0.6" />
          <rect x={cell * 0.66} y={cell * 0.55} width={cell * 0.3} height={cell * 0.4} fill="#4f483e" opacity="0.7" />
        </pattern>
        <radialGradient id="sketch-pool" cx="50%" cy="45%" r="60%">
          <stop offset="0" stopColor="#2f5d63" />
          <stop offset="0.7" stopColor="#173238" />
          <stop offset="1" stopColor="#0e1d21" />
        </radialGradient>
        <radialGradient id="sketch-light" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#ffcf7a" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ffcf7a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="#1b1814" />
      <rect width="100%" height="100%" fill="#000" filter="url(#sketch-grain)" opacity="0.8" />
      {floors.map((r, i) => (
        <rect key={`w${i}`} {...px(r)} fill="none" stroke="#0b0907" strokeWidth="26" strokeLinejoin="round" />
      ))}
      {floors.map((r, i) => (
        <rect key={`f${i}`} {...px(r)} fill="url(#sketch-flags)" />
      ))}
      {floors.map((r, i) => (
        <rect key={`g${i}`} {...px(r)} fill="#000" filter="url(#sketch-grain)" opacity="0.35" />
      ))}
      <ellipse cx={19 * cell} cy={17.5 * cell} rx={2.6 * cell} ry={1.9 * cell} fill="url(#sketch-pool)" stroke="#2b2620" strokeWidth="10" />
      {PILLARS.map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <circle cx={(x + 0.5) * cell} cy={(y + 0.5) * cell} r={cell * 0.42} fill="#2a2620" />
          <circle cx={(x + 0.5) * cell} cy={(y + 0.5) * cell} r={cell * 0.32} fill="#6e665a" stroke="#1c1915" strokeWidth="4" />
        </g>
      ))}
      <rect x={27 * cell + 8} y={3 * cell + 8} width={cell * 1.6} height={cell - 16} rx="6" fill="#5a3b22" stroke="#2a1a0e" strokeWidth="4" />
      <rect x={4 * cell} y={14 * cell} width={cell * 2} height={cell} fill="#3a2f25" stroke="#1a140e" strokeWidth="4" />
      <circle cx={6 * cell} cy={4.5 * cell} r={cell * 2.4} fill="url(#sketch-light)" />
      <circle cx={6 * cell} cy={4.5 * cell} r={cell * 0.18} fill="#ffb347" />
      <circle cx={28 * cell} cy={16 * cell} r={cell * 2} fill="url(#sketch-light)" />
      <circle cx={28 * cell} cy={16 * cell} r={cell * 0.16} fill="#ffb347" />
    </svg>
  );
};
