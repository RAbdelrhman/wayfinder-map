export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
/** How far the picture is enlarged and moved from fitting the middle of the screen. */
export type Zoom = Point & { scale: number };

export const FITTED: Zoom = { scale: 1, x: 0, y: 0 };
const MAX = 5;

export function fit(image: Size, box: Size): Size {
  const scale = Math.min(box.width / image.width, box.height / image.height);
  return Number.isFinite(scale) ? { width: image.width * scale, height: image.height * scale } : box;
}
/** Keeps the picture on screen: it stops at its own edges, and stays centred where it is smaller than the screen. */
export function limit(zoom: Zoom, picture: Size, box: Size): Zoom {
  const scale = Math.min(MAX, Math.max(1, zoom.scale));
  const within = (value: number, size: number, room: number) => {
    const most = Math.max(0, (size * scale - room) / 2);
    return Math.min(most, Math.max(-most, value)) || 0;
  };
  return { scale, x: within(zoom.x, picture.width, box.width), y: within(zoom.y, picture.height, box.height) };
}
/** Enlarges to `scale`, moving what was under `from` to `to`. Points are measured from the middle of the screen. */
export function zoomAt(zoom: Zoom, scale: number, from: Point, to: Point = from): Zoom {
  const next = Math.min(MAX, Math.max(1, scale));
  const by = next / zoom.scale;
  return { scale: next, x: to.x - (from.x - zoom.x) * by, y: to.y - (from.y - zoom.y) * by };
}
