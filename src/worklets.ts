import { useRef } from 'react';

type WorkletFunction = { __workletHash?: number; __closure?: object };

// How many captured values are looked into. Past them a value counts as the same only when it is the same object.
const MOST_VALUES = 200;

// A value and its fields as they were in the render that brought it. In development, worklets turns the fields of all it
// sends to native into getters, so they are read before.
export type Seen = { value: unknown; live?: boolean; hash?: number; fields?: Map<string, Seen> };

// A host object answers yes to any key, and reading one of its fields calls native.
const isHostObject = (value: object) => '__flumeNoSuchKey' in value;

// Its content changes in place and a cell reads it as it is bound, so the same object can still mean another row.
const isLive = (value: unknown) => {
  if (typeof value !== 'object' || value === null || isHostObject(value)) return false;
  const { __synchronizableRef, _isReanimatedSharedValue } = value as Record<string, unknown>;
  return __synchronizableRef === true || _isReanimatedSharedValue === true;
};

const hashOf = (value: unknown) =>
  typeof value === 'function' ? (value as WorkletFunction).__workletHash : undefined;

// What a worklet captured, or what a plain object or an array holds. Undefined for a value to compare by reference.
function fieldsOf(value: unknown): [string, unknown][] | undefined {
  let holder = value;
  if (typeof value === 'function') {
    if (hashOf(value) === undefined) return undefined;
    holder = (value as WorkletFunction).__closure ?? {};
  }
  if (typeof holder !== 'object' || holder === null) return undefined;
  if (isHostObject(holder) || isLive(holder)) return undefined;
  // What it holds is in native.
  if ('__serializableRef' in holder) return undefined;
  if (Array.isArray(holder)) {
    if (holder.length > MOST_VALUES) return undefined;
  } else {
    const prototype = Object.getPrototypeOf(holder);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    if (Object.keys(holder).length > MOST_VALUES) return undefined;
  }
  const fields: [string, unknown][] = [];
  for (const [key, field] of Object.entries(Object.getOwnPropertyDescriptors(holder))) {
    // A getter is not read: a shared value's would wait for the UI thread.
    if (field.get) return undefined;
    fields.push([key, field.value]);
  }
  return fields;
}

export function see(worklet: unknown): Seen {
  let left = MOST_VALUES;
  const look = (value: unknown): Seen => {
    const fields = fieldsOf(value);
    if (fields === undefined || fields.length > left) return { value, live: isLive(value) };
    left -= fields.length;
    return {
      value,
      hash: hashOf(value),
      fields: new Map(fields.map(([key, field]) => [key, look(field)])),
    };
  };
  return look(worklet);
}

// Whether a worklet does the same as an earlier one: its code is the same, and so are the values it captured. A component
// that writes one inline makes a new function on every render.
export function sameWorklet(before: Seen, after: unknown): boolean {
  if (Object.is(before.value, after)) return !before.live;
  if (before.fields === undefined || before.hash !== hashOf(after)) return false;
  const fields = fieldsOf(after);
  if (fields === undefined || fields.length !== before.fields.size) return false;
  return fields.every(([key, field]) => {
    const seen = before.fields?.get(key);
    return seen !== undefined && sameWorklet(seen, field);
  });
}

// The function of an earlier render while the new one does the same, so native keeps its rows.
export function useSameWorklet<T>(worklet: T): T {
  const kept = useRef<Seen | null>(null);
  if (kept.current === null || !sameWorklet(kept.current, worklet)) kept.current = see(worklet);
  return kept.current.value as T;
}
