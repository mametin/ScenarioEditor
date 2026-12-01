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
