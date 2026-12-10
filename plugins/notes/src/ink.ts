import type { InkColor, InkStroke } from "./model.ts";

export const PEN_COLORS: Record<Exclude<InkColor, "ink">, string> = { blue: "#2563eb", red: "#dc2626", green: "#16a34a" };
export const MARKER_COLORS: Record<InkColor, string> = {
  ink: "rgba(250, 204, 21, 0.38)", blue: "rgba(96, 165, 250, 0.38)", red: "rgba(248, 113, 113, 0.38)", green: "rgba(74, 222, 128, 0.38)",
};
export const ERASER_RADIUS = 10;

export function strokeColor(stroke: Pick<InkStroke, "kind" | "color">, foreground: string): string {
  if (stroke.kind === "marker") return MARKER_COLORS[stroke.color];
  return stroke.color === "ink" ? foreground : PEN_COLORS[stroke.color];
}

/** Pen width follows pressure; mouse and finger report none and get 0.5. */
export function segmentWidth(base: number, pressureA: number, pressureB: number): number {
  return base * (0.35 + 0.95 * (pressureA + pressureB) / 2);
}

export function paintStroke(context: CanvasRenderingContext2D, stroke: InkStroke, foreground: string): void {
  const p = stroke.points, color = strokeColor(stroke, foreground);
  context.lineCap = "round"; context.lineJoin = "round";
  context.strokeStyle = color; context.fillStyle = color;
  if (stroke.kind === "marker") {
    // One path, so overlapping segments of a translucent marker do not darken.
    context.lineWidth = stroke.width;
    context.beginPath();
    context.moveTo(p[0]!, p[1]!);
    if (p.length === 3) context.lineTo(p[0]! + 0.01, p[1]!);
    for (let i = 3; i < p.length; i += 3) context.lineTo(p[i]!, p[i + 1]!);
    context.stroke();
    return;
  }
  if (p.length === 3) {
    context.beginPath();
    context.arc(p[0]!, p[1]!, segmentWidth(stroke.width, p[2]!, p[2]!) / 2, 0, Math.PI * 2);
    context.fill();
    return;
  }
  for (let i = 3; i < p.length; i += 3) paintSegment(context, stroke, i - 3, i, color);
}

export function paintSegment(context: CanvasRenderingContext2D, stroke: InkStroke, a: number, b: number, color: string): void {
  const p = stroke.points;
  context.strokeStyle = color; context.lineCap = "round";
  context.lineWidth = segmentWidth(stroke.width, p[a + 2]!, p[b + 2]!);
  context.beginPath(); context.moveTo(p[a]!, p[a + 1]!); context.lineTo(p[b]!, p[b + 1]!); context.stroke();
}

function pointSegmentDistanceSquared(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  return (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
}

function segmentsDistanceSquared(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  const ux = bx - ax, uy = by - ay, vx = dx - cx, vy = dy - cy, cross = ux * vy - uy * vx;
  if (cross !== 0) {
    const t = ((cx - ax) * vy - (cy - ay) * vx) / cross, u = ((cx - ax) * uy - (cy - ay) * ux) / cross;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0; // the segments cross
  }
  return Math.min(pointSegmentDistanceSquared(ax, ay, cx, cy, dx, dy), pointSegmentDistanceSquared(bx, by, cx, cy, dx, dy),
    pointSegmentDistanceSquared(cx, cy, ax, ay, bx, by), pointSegmentDistanceSquared(dx, dy, ax, ay, bx, by));
}

/** Does the eraser segment (ax,ay)-(bx,by) come within `radius` of the stroke
 * (plus the stroke's half width)? */
export function touches(stroke: InkStroke, ax: number, ay: number, bx: number, by: number, radius = ERASER_RADIUS): boolean {
  const p = stroke.points, reach = radius + stroke.width / 2, reachSquared = reach * reach;
  if (p.length === 3) return pointSegmentDistanceSquared(p[0]!, p[1]!, ax, ay, bx, by) <= reachSquared;
  for (let i = 3; i < p.length; i += 3)
    if (segmentsDistanceSquared(p[i - 3]!, p[i - 2]!, p[i]!, p[i + 1]!, ax, ay, bx, by) <= reachSquared) return true;
  return false;
}

/** Strokes left after an eraser pass; the same array when nothing was hit. */
export function eraseAlong(strokes: InkStroke[], ax: number, ay: number, bx: number, by: number): InkStroke[] {
  const kept = strokes.filter(stroke => !touches(stroke, ax, ay, bx, by));
  return kept.length === strokes.length ? strokes : kept;
}

/** Drop points closer than `minimum` to the previous kept one (keeps files small). */
export function shouldAppend(points: number[], x: number, y: number, minimum = 0.6): boolean {
  if (points.length < 3) return true;
  const dx = x - points[points.length - 3]!, dy = y - points[points.length - 2]!;
  return dx * dx + dy * dy >= minimum * minimum;
}

export const round = (n: number, digits: number) => { const f = 10 ** digits; return Math.round(n * f) / f; };
