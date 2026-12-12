/** Logo: tờ bill xé làm đôi, hai nửa so le. Toạ độ trong khung 24 x 24. */
type Point = readonly [number, number];
export type Rect = readonly [x: number, y: number, w: number, h: number];

const half = (x: number, y: number): Point[] => [
  [x, y], [x + 8, y], [x + 8, y + 16], [x + 6, y + 14], [x + 4, y + 16], [x + 2, y + 14], [x, y + 16],
];

export const LOGO_SIZE = 24;
export const LOGO_HALVES = [half(3, 3), half(13, 5)] as const;
/** Các dòng chữ trên bill. */
export const LOGO_LINES: readonly Rect[] = [[5, 6.5, 4, 1.5], [5, 10, 4, 1.5], [15, 8.5, 4, 1.5], [15, 12, 2.5, 1.5]];

export function logoSvg(colors: { left: string; right: string; lines: string }): string {
  const poly = (points: readonly Point[], fill: string) => `<path fill="${fill}" d="M${points.map((p) => p.join(' ')).join('L')}z"/>`;
  const lines = LOGO_LINES.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LOGO_SIZE} ${LOGO_SIZE}" aria-hidden="true">` +
    `${poly(LOGO_HALVES[0], colors.left)}${poly(LOGO_HALVES[1], colors.right)}<path fill="${colors.lines}" d="${lines}"/></svg>`
  );
}
