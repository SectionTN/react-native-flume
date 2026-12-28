import { describe, expect, it } from 'vitest';
import { defaultKey, diffData, itemOf, typeOf } from '../data';

const a = { id: 'a', n: 1 };
const b = { id: 'b', n: 2 };

describe('defaultKey', () => {
  it('prefers key, then id, then the index, as FlatList does', () => {
    expect(defaultKey({ id: 'x', key: 'y' }, 3)).toBe('y');
    expect(defaultKey({ id: 'x' }, 3)).toBe('x');
    expect(defaultKey({ n: 1 }, 3)).toBe('3');
    expect(defaultKey(null, 4)).toBe('4');
  });
});

describe('diffData', () => {
  it('sends everything on the first call', () => {
    const d = diffData(undefined, [a, b], defaultKey);
    expect(d.keys).toEqual(['a', 'b']);
    expect(d.types).toEqual(['default', 'default']);
    expect(d.changedIndices).toEqual([0, 1]);
    expect(d.changedItems).toEqual([a, b]);
  });

  it('sends nothing for the same references in a new array', () => {
    const first = diffData(undefined, [a, b], defaultKey);
    const d = diffData(first.next, [a, b], defaultKey);
    expect(d.changedIndices).toEqual([]);
    expect(d.changedItems).toEqual([]);
    expect(d.keys).toEqual(['a', 'b']);
  });

  it('sends only the replaced item, at its new index', () => {
    const first = diffData(undefined, [a, b], defaultKey);
    const b2 = { id: 'b', n: 3 };
    const d = diffData(first.next, [b2, a], defaultKey);
    expect(d.keys).toEqual(['b', 'a']);
    expect(d.changedIndices).toEqual([0]);
    expect(d.changedItems).toEqual([b2]);
  });

  it('finds the same changes without the keys when the rows are the ones from before', () => {
    let seed = 5;
    const upTo = (max: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    const typeOfRow = (item: { type: string }) => item.type;
    const sends = (type: string) => type !== 'react';
    for (let round = 0; round < 300; round++) {
      const rows = Array.from({ length: 1 + upTo(8) }, (_, n) => ({
        // Now and then two rows share an id.
        id: `${upTo(12) === 0 ? 0 : n}`,
        type: ['a', 'b', 'react'][upTo(3)] as string,
        n,
      }));
      const before = diffData(undefined, rows, undefined, typeOfRow, sends).next;
      const next = rows.map((row) =>
        upTo(3) === 0 ? { ...row, n: upTo(99), ...(upTo(6) === 0 ? { type: 'b' } : {}) } : row,
      );
      if (upTo(6) === 0) next.reverse();
      if (upTo(6) === 0) next.pop();
      const short = diffData(before, next, undefined, typeOfRow, sends);
      const whole = diffData(before, next, undefined, typeOfRow, sends, undefined, false);
      expect(whole.changedKeys).toBeUndefined();
      const { changedKeys, typeTable: _, typeIds: __, ...found } = short;
      const { changedKeys: ___, typeTable: ____, typeIds: _____, ...all } = whole;
      expect({ round, ...found, duplicates: [] }).toEqual({ round, ...all, duplicates: [] });
      expect(changedKeys ?? short.changedIndices.map((at) => next[at]?.id)).toHaveLength(
        short.changedIndices.length,
      );
      if (changedKeys !== undefined) expect(short.next.index).toBe(before.index);
    }
  });

  it('looks at every row again when one changed its type in place', () => {
    const rows = [
      { id: 'a', type: 'x' },
      { id: 'b', type: 'x' },
    ];
    const typeOfRow = (item: { type: string }) => item.type;
    const { next } = diffData(undefined, rows, undefined, typeOfRow);
    (rows[1] as { type: string }).type = 'y';
    const diff = diffData(next, [...rows], undefined, typeOfRow);
    expect(diff.changedKeys).toBeUndefined();
    expect(diff.changedIndices).toEqual([1]);
  });

  it('handles empty data', () => {
    const first = diffData(undefined, [a], defaultKey);
    const d = diffData(first.next, [], defaultKey);
    expect(d.keys).toEqual([]);
    expect(d.changedIndices).toEqual([]);
    expect(d.next.index.size).toBe(0);
  });
});

describe('diffData types and keys', () => {
  it('types come from getItemType', () => {
    const d = diffData(undefined, [a, b], defaultKey, (item) => (item.n > 1 ? 'big' : 'small'));
    expect(d.types).toEqual(['small', 'big']);
  });

  it('keys are stable with an extractor or ids', () => {
    expect(diffData(undefined, [a, b], defaultKey).stableKeys).toBe(true);
    expect(diffData(undefined, [{ n: 1 }], defaultKey).stableKeys).toBe(false);
    expect(diffData(undefined, [{ n: 1 }], (_item, i) => `k${i}`).stableKeys).toBe(true);
  });

  it('duplicate keys get a suffix', () => {
    const d = diffData(undefined, [a, { id: 'a', n: 9 }, { id: 'a', n: 8 }], defaultKey);
    expect(d.keys).toEqual(['a', 'a:2', 'a:3']);
    expect(d.duplicates).toEqual(['a']);
    expect(itemOf(d.next, 'a:3')).toEqual({ id: 'a', n: 8 });
  });
});

describe('diffData by type', () => {
  it('names the rows that native drew and React draws now', () => {
    const native = (type: string) => type === 'cell';
    const typed = (types: string[]) => types.map((type, i) => ({ id: `r${i}`, type }));
    const diff = (prev: Parameters<typeof diffData>[0], data: ReturnType<typeof typed>) =>
      diffData(prev as never, data, defaultKey, (row) => row.type, native);
    const first = diff(undefined, typed(['cell', 'react', 'cell', 'react']));
    expect(first.turned).toEqual([]);
    const second = diff(first.next as never, typed(['react', 'react', 'cell', 'cell']));
    expect(second.turned).toEqual([0]);
    const [r0, ...rest] = typed(['cell', 'cell', 'cell', 'cell']);
    const moved = diff(first.next as never, [...rest, { id: 'r0', type: 'react' }]);
    expect(moved.turned).toEqual([3]);
    expect(diff(second.next as never, [r0 as never, ...rest]).turned).toEqual([]);
  });

  it('sends only the items of types that render natively', () => {
    const items = [
      { id: 'a', t: 'w' },
      { id: 'b', t: 'r' },
    ];
    const d = diffData(
      undefined,
      items,
      undefined,
      (i) => i.t,
      (t) => t === 'w',
    );
    expect(d.changedIndices).toEqual([0]);
    expect(d.changedItems).toEqual([items[0]]);
    expect(typeOf(d.next, 'b')).toBe('r');
  });

  it('counts a type change as a change', () => {
    const x = { id: 'a', t: 'r' };
    const first = diffData(undefined, [x], undefined, (i) => i.t);
    expect(diffData(first.next, [x], undefined, () => 'w').changedIndices).toEqual([0]);
  });
});

describe('diffData state', () => {
  it('looks up an item and a type by key', () => {
    const d = diffData(undefined, [a, b], defaultKey, (item) => (item.n > 1 ? 'big' : 'small'));
    expect(itemOf(d.next, 'b')).toBe(b);
    expect(typeOf(d.next, 'b')).toBe('big');
    expect(itemOf(d.next, 'z')).toBeUndefined();
    expect(typeOf(d.next, 'z')).toBeUndefined();
    expect(itemOf(undefined, 'a')).toBeUndefined();
    expect(typeOf(undefined, 'a')).toBeUndefined();
  });

  it('skips the native call when nothing native changed', () => {
    const first = diffData(undefined, [a, b], defaultKey);
    expect(first.sameForNative).toBe(false);
    expect(diffData(first.next, [a, b], defaultKey).sameForNative).toBe(true);
    expect(diffData(first.next, [a, { id: 'b', n: 2 }], defaultKey).sameForNative).toBe(false);
    expect(diffData(first.next, [b, a], defaultKey).sameForNative).toBe(false);
    expect(
      diffData(first.next, [a, b], defaultKey, (item) => (item.n > 1 ? 'big' : 'default'))
        .sameForNative,
    ).toBe(false);
  });

  it('never compares items when no type renders natively', () => {
    const first = diffData(undefined, [a, b], defaultKey, undefined, 'none');
    expect(first.changedIndices).toEqual([]);
    const a2 = { id: 'a', n: 5 };
    const b2 = { id: 'b', n: 6 };
    const d = diffData(first.next, [a2, b2], defaultKey, undefined, 'none');
    expect(d.changedIndices).toEqual([]);
    expect(d.changedItems).toEqual([]);
    expect(d.sameForNative).toBe(true);
    expect(itemOf(d.next, 'a')).toBe(a2);
  });
});

describe('diffData types for native', () => {
  it('numbers each type by its first appearance', () => {
    const items = [
      { id: 'a', t: 'x' },
      { id: 'b', t: 'y' },
      { id: 'c', t: 'x' },
    ];
    const d = diffData(undefined, items, undefined, (i) => i.t);
    expect(d.typeTable).toEqual(['x', 'y']);
    expect([...d.typeIds]).toEqual([0, 1, 0]);
    expect(d.typeIds).toBeInstanceOf(Int32Array);
  });

  it('turns numeric item types into strings', () => {
    const items = [
      { id: 'a', t: 1 },
      { id: 'b', t: '1' },
      { id: 'c', t: undefined },
      { id: 'd', t: null },
    ];
    const d = diffData(undefined, items, undefined, (i) => i.t);
    expect(d.typeTable).toEqual(['1', 'default']);
    expect([...d.typeIds]).toEqual([0, 0, 1, 1]);
  });
});

describe('diffData with many types', () => {
  it('numbers types past a short table and keeps sending per type', () => {
    const items = Array.from({ length: 24 }, (_, i) => ({ id: `k${i}`, t: `t${i % 12}` }));
    const d = diffData(
      undefined,
      items,
      undefined,
      (i) => i.t,
      (t) => t === 't11',
    );
    expect(d.typeTable).toHaveLength(12);
    expect([...d.typeIds]).toEqual(items.map((_, i) => i % 12));
    expect(d.changedIndices).toEqual([11, 23]);
  });

  it('compares and sends what a row stands for', () => {
    const item = { id: 'a' };
    const row = (last: boolean) => ({ id: 'a', item, last });
    const unwrap = (given: { item: object }) => given.item;
    const first = diffData(undefined, [row(true)], undefined, undefined, undefined, unwrap);
    expect(first.changedItems[0]).toBe(item);
    const same = diffData(first.next, [row(false)], undefined, undefined, undefined, unwrap);
    expect(same.changedItems).toEqual([]);
    expect(same.next.items[0]).toEqual(row(false));
  });
});
