import { describe, expect, it } from 'vitest';
import { sameWorklet as sameAsSeen, see } from '../worklets';

// What the worklets plugin leaves on a function: a hash of its code and the values it captured.
const worklet = (hash: number, closure: object = {}) =>
  Object.assign(() => null, { __workletHash: hash, __closure: closure });

const sameWorklet = (before: unknown, after: unknown) => sameAsSeen(see(before), after);

// What worklets does in development to each object it sends to native, the captured values included.
const send = (value: unknown) => {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return;
  for (const [key, field] of Object.entries(value)) {
    send(field);
    Object.defineProperty(value, key, { get: () => field, set: () => {} });
  }
  Object.preventExtensions(value);
};

describe('sameWorklet', () => {
  it('knows a worklet again after native got the earlier one', () => {
    const inline = (selected: string) =>
      worklet(1, { selected, row: { height: 44, pad: [1, 2] }, inner: worklet(2, { gap: 4 }) });
    const first = inline('a');
    const seen = see(first);
    send(first);
    expect(sameAsSeen(seen, inline('a'))).toBe(true);
    expect(sameAsSeen(seen, inline('b'))).toBe(false);
  });

  it('takes two functions of the same code and the same values for one', () => {
    const shared = { value: 1 };
    const inner = () => worklet(9, { gap: 4 });
    expect(sameWorklet(worklet(1), worklet(1))).toBe(true);
    expect(sameWorklet(worklet(1, { shared, size: 12 }), worklet(1, { shared, size: 12 }))).toBe(
      true,
    );
    // Styles written in the component, and a worklet that captured another one.
    const styled = () => worklet(1, { style: { color: 'red', pad: [1, 2] }, inner: inner() });
    expect(sameWorklet(styled(), styled())).toBe(true);
  });

  it('tells apart other code and other values', () => {
    expect(sameWorklet(worklet(1), worklet(2))).toBe(false);
    expect(sameWorklet(worklet(1, { selected: 'a' }), worklet(1, { selected: 'b' }))).toBe(false);
    expect(sameWorklet(worklet(1, { a: 1 }), worklet(1, { a: 1, b: 2 }))).toBe(false);
    expect(sameWorklet(worklet(1, { list: [1, 2] }), worklet(1, { list: [1, 2, 3] }))).toBe(false);
    expect(sameWorklet(worklet(1, { n: Number.NaN }), worklet(1, { n: Number.NaN }))).toBe(true);
  });

  it('compares by reference what it cannot look into', () => {
    class Shared {
      value = 0;
    }
    expect(sameWorklet(worklet(1, { s: new Shared() }), worklet(1, { s: new Shared() }))).toBe(
      false,
    );
    expect(sameWorklet(worklet(1, { on: () => 1 }), worklet(1, { on: () => 1 }))).toBe(false);
    // Not a worklet, as in a test that mocks them.
    expect(
      sameWorklet(
        () => 1,
        () => 1,
      ),
    ).toBe(false);
  });

  it('never reads a getter, as the value of a shared value waits for the UI thread', () => {
    const shared = () => ({
      get value(): number {
        throw new Error('read');
      },
    });
    expect(sameWorklet(worklet(1, { s: shared() }), worklet(1, { s: shared() }))).toBe(false);
    const one = shared();
    expect(sameWorklet(worklet(1, { one }), worklet(1, { one }))).toBe(true);
  });

  it('takes what lives in native for another value, unless it is the same object', () => {
    const packed = () => ({ __serializableRef: true });
    expect(sameWorklet(worklet(1, { p: packed() }), worklet(1, { p: packed() }))).toBe(false);
    const host = () => new Proxy({}, { has: () => true, ownKeys: () => [] });
    expect(sameWorklet(worklet(1, { h: host() }), worklet(1, { h: host() }))).toBe(false);
    const kept = { p: packed(), h: host() };
    expect(sameWorklet(worklet(1, { ...kept }), worklet(1, { ...kept }))).toBe(true);
  });

  it('never takes a cell that reads a live value for the same', () => {
    const synchronizable = { __synchronizableRef: true, getDirty: () => 1 };
    expect(sameWorklet(worklet(1, { synchronizable }), worklet(1, { synchronizable }))).toBe(false);
    const shared = { _isReanimatedSharedValue: true, value: 1 };
    expect(sameWorklet(worklet(1, { shared }), worklet(1, { shared }))).toBe(false);
  });

  it('gives up on a large captured value instead of walking it', () => {
    const rows = () => Array.from({ length: 5000 }, (_, i) => ({ i }));
    expect(sameWorklet(worklet(1, { rows: rows() }), worklet(1, { rows: rows() }))).toBe(false);
    const kept = rows();
    expect(sameWorklet(worklet(1, { kept }), worklet(1, { kept }))).toBe(true);
  });
});
