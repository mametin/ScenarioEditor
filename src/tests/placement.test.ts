import { describe, expect, it } from 'vitest';
import { findOpenPosition } from '../domain/placement';

const size = { width: 260, height: 128 };

describe('新規ノードの配置', () => {
  it('空いていれば指定した中心にノードの中心を合わせる', () => {
    expect(findOpenPosition({ x: 500, y: 300 }, size, [])).toEqual({ x: 370, y: 236 });
  });

  it('既存ノードと重なる場合は近くの空いた位置へずらす', () => {
    const occupied = [{ x: 370, y: 236, width: 260, height: 128 }];
    const result = findOpenPosition({ x: 500, y: 300 }, size, occupied);
    const overlaps = occupied.some(rect => result.x < rect.x + rect.width && rect.x < result.x + size.width && result.y < rect.y + rect.height && rect.y < result.y + size.height);
    expect(overlaps).toBe(false);
    expect(Math.hypot(result.x - 370, result.y - 236)).toBeLessThan(400);
  });

  it('中心が埋まっていれば同じ高さの右、次に左へ並べる（接続線がカードの裏を通らない）', () => {
    const first = { x: 370, y: 236, ...size };
    const second = findOpenPosition({ x: 500, y: 300 }, size, [first]);
    expect(second).toEqual({ x: 370 + 260 + 96, y: 236 });
    const third = findOpenPosition({ x: 500, y: 300 }, size, [first, { ...second, ...size }]);
    expect(third).toEqual({ x: 370 - 260 - 96, y: 236 });
    const fourth = findOpenPosition({ x: 500, y: 300 }, size, [first, { ...second, ...size }, { ...third, ...size }]);
    expect(fourth).toEqual({ x: 370, y: 236 + 128 + 48 });
  });

  it('横に並べたカードの間は、接続線と矢印が見えるだけ空ける', () => {
    const first = { x: 370, y: 236, ...size };
    const second = findOpenPosition({ x: 500, y: 300 }, size, [first]);
    // The handles stick out 16px on each side, so this leaves well over 48px of visible line between them.
    expect(second.x - (first.x + first.width)).toBeGreaterThanOrEqual(80);
    // A card moved off the grid by hand gets the same room: the cell 24px to its right is not used.
    const moved = { x: 100, y: 236, ...size };
    const next = findOpenPosition({ x: 100 + 260 + 24 + 130, y: 300 }, size, [moved]);
    const across = Math.max(next.x - (moved.x + moved.width), moved.x - (next.x + size.width));
    const down = Math.max(next.y - (moved.y + moved.height), moved.y - (next.y + size.height));
    expect(across >= 96 || down >= 48).toBe(true);
  });

  it('見えている範囲の空きを、範囲外のより近い空きより優先する', () => {
    const first = { x: 370, y: 236, ...size };
    // A view only a little wider than one card: the cells to the right and left are off screen, the one below is not.
    const within = { x: 340, y: 100, width: 320, height: 500 };
    expect(findOpenPosition({ x: 500, y: 300 }, size, [first], { within })).toEqual({ x: 370, y: 236 + 128 + 48 });
    // With nothing free in view, the nearest cell is used and the caller scrolls to it.
    const below = { x: 370, y: 412, ...size }; const above = { x: 370, y: 60, ...size };
    expect(findOpenPosition({ x: 500, y: 300 }, size, [first, below, above], { within })).toEqual({ x: 370 + 260 + 96, y: 236 });
  });

  it('続けて追加しても前に追加したノードと重ならない', () => {
    const occupied: Array<{ x: number; y: number; width: number; height: number }> = [];
    for (let index = 0; index < 6; index++) {
      const point = findOpenPosition({ x: 0, y: 0 }, size, occupied);
      expect(occupied.some(rect => point.x < rect.x + rect.width && rect.x < point.x + size.width && point.y < rect.y + rect.height && rect.y < point.y + size.height)).toBe(false);
      occupied.push({ ...point, ...size });
    }
  });

  it('近くに空きがなくても既存ノードの外側へ置く', () => {
    const huge = { x: -20000, y: -20000, width: 40000, height: 40000 };
    const result = findOpenPosition({ x: 0, y: 0 }, size, [huge]);
    expect(result.x).toBeGreaterThanOrEqual(huge.x + huge.width);
  });

  it('大きなグループの上でも外側の空き位置を見つける', () => {
    const group = { x: -1000, y: -1000, width: 2000, height: 2000 };
    const result = findOpenPosition({ x: 0, y: 0 }, size, [group]);
    expect(result.x >= group.x + group.width || result.x + size.width <= group.x || result.y >= group.y + group.height || result.y + size.height <= group.y).toBe(true);
  });
});
