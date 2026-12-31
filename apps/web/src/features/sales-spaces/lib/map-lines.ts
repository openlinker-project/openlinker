/**
 * Map Lines
 *
 * The lines of the connections map, from the boxes on the screen. Pure, so both
 * layouts are tested without a browser.
 *
 * @module features/sales-spaces/lib
 */
export interface Box {
  /** Left edge. */
  x: number;
  y: number;
  /** Right edge. */
  r: number;
  h: number;
}
export interface MapBoxes {
  width: number;
  hub: Box;
  /** Accounts, top to bottom. */
  ins: ReadonlyArray<{ id: string; box: Box }>;
  /** What serves them, top to bottom. */
  outs: ReadonlyArray<{ id: string; box: Box }>;
  /** What stands over OpenLinker. */
  up?: { id: string; box: Box };
}
export interface MapLine {
  id: string;
  d: string;
  /** On a phone: only as far as the next card, so a broken line does not run over a working one. */
  part?: string;
}

/** How far the phone's trunk stands from the left edge of OpenLinker. */
const TRUNK = 12;

/** On a phone OpenLinker is a bar across the page. */
export const isUpright = ({ width, hub }: Pick<MapBoxes, 'width' | 'hub'>): boolean =>
  hub.r - hub.x > width * 0.7;

const n = (value: number): string => value.toFixed(1);

function curve(x1: number, y1: number, x2: number, y2: number): string {
  const bend = (x2 - x1) * 0.55;
  return `M${n(x1)} ${n(y1)} C${n(x1 + bend)} ${n(y1)} ${n(x2 - bend)} ${n(y2)} ${n(x2)} ${n(y2)}`;
}

export function mapLines(boxes: MapBoxes): MapLine[] {
  const { up, hub } = boxes;
  const sides = sideLines(boxes);
  if (!up) return sides;
  const x = n((up.box.x + up.box.r) / 2);
  return [...sides, { id: up.id, d: `M${x} ${n(hub.y)} L${x} ${n(up.box.y + up.box.h)}` }];
}

function sideLines(boxes: MapBoxes): MapLine[] {
  const { hub, ins, outs } = boxes;
  if (isUpright(boxes)) {
    // One trunk along the left edge: down from the accounts, on to what serves them.
    const x = hub.x + TRUNK;
    const middle = ({ y, h }: Box): number => y + h / 2;
    return [
      ...ins.map(({ id, box }, i) => {
        const y = middle(box);
        const to = (end: number): string =>
          `M${n(box.x)} ${n(y)} L${n(x + 8)} ${n(y)} Q${n(x)} ${n(y)} ${n(x)} ${n(y + 8)} L${n(x)} ${n(end)}`;
        const next = ins[i + 1];
        return { id, d: to(hub.y), part: to(next ? middle(next.box) : hub.y) };
      }),
      ...outs.map(({ id, box }, i) => {
        const y = middle(box);
        const from = (start: number): string =>
          `M${n(x)} ${n(start)} L${n(x)} ${n(y - 8)} Q${n(x)} ${n(y)} ${n(x + 8)} ${n(y)} L${n(box.x)} ${n(y)}`;
        const last = outs[i - 1];
        return { id, d: from(hub.y + hub.h), part: from(last ? middle(last.box) : hub.y + hub.h) };
      }),
    ];
  }
  const slot = (i: number, count: number): number =>
    hub.y + hub.h * (count === 1 ? 0.5 : 0.18 + (0.64 * i) / (count - 1));
  return [
    ...ins.map(({ id, box }, i) => ({
      id,
      d: curve(box.r, box.y + box.h / 2, hub.x, slot(i, ins.length)),
    })),
    ...outs.map(({ id, box }, i) => ({
      id,
      d: curve(hub.r, slot(i, outs.length), box.x, box.y + box.h / 2),
    })),
  ];
}
