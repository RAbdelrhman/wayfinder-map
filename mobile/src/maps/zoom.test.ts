import { expect, it } from 'vitest';
import { fit, FITTED, limit, zoomAt } from './zoom';

const box = { width: 400, height: 800 };
it('fits the whole picture', () => {
  expect(fit({ width: 1600, height: 900 }, box)).toEqual({ width: 400, height: 225 });
  expect(fit({ width: 100, height: 1600 }, box)).toEqual({ width: 50, height: 800 });
});
it('keeps the touched point under the finger', () => {
  const point = { x: 120, y: -200 };
  const zoom = zoomAt({ scale: 1.5, x: 10, y: 20 }, 3, point);
  expect(zoomAt(zoom, 1.5, point)).toEqual({ scale: 1.5, x: 10, y: 20 });
});
it('stops at the picture’s edges and centres what is smaller than the screen', () => {
  const wide = { width: 400, height: 225 };
  expect(limit({ scale: 2, x: 900, y: 50 }, wide, box)).toEqual({ scale: 2, x: 200, y: 0 });
  expect(limit({ scale: 0.4, x: 30, y: 30 }, wide, box)).toEqual(FITTED);
  expect(limit({ scale: 40, x: 0, y: 0 }, wide, box).scale).toBe(5);
});
