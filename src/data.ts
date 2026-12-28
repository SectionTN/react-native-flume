export type KeyExtractor<T> = (item: T, index: number) => string;
export type TypeExtractor<T> = (item: T, index: number) => string | number | null | undefined;

// Index-aligned arrays plus one key-to-index map; look up by key through itemOf and typeOf.
export type DataState<T> = {
  keys: readonly string[];
  types: readonly string[];
  items: readonly T[];
  index: ReadonlyMap<string, number>;
};

// Which types render natively and so send their items: every type when absent, none with 'none'.
export type NativeItems = 'none' | ((type: string) => boolean);

export type DataDiff<T> = {
  keys: string[];
  types: string[];
  changedIndices: number[];
  changedItems: unknown[];
  // The rows native drew and React draws from now on.
  turned: number[];
  next: DataState<T>;
  stableKeys: boolean;
  duplicates: string[];
  // Same keys, types and native items as the previous state, so native needs no call.
  sameForNative: boolean;
  // The keys of the changed rows, when the rows are the ones from before in the same order. Native then gets those items alone.
  changedKeys?: string[];
  // Native gets each distinct type once and an index per key, so no per-key string crosses JSI.
  typeTable: string[];
  typeIds: Int32Array;
};

function ownKey(item: unknown): string | undefined {
  if (item === null || typeof item !== 'object') return undefined;
  const record = item as { id?: unknown; key?: unknown };
  if (record.key !== undefined && record.key !== null) return String(record.key);
  if (record.id !== undefined && record.id !== null) return String(record.id);
  return undefined;
}

export const hasOwnKey = (item: unknown) => ownKey(item) !== undefined;

// FlatList's default: item.key, then item.id, then the index.
export function defaultKey(item: unknown, index: number): string {
  return ownKey(item) ?? String(index);
}

export function itemOf<T>(state: DataState<T> | undefined, key: string): T | undefined {
  const index = state?.index.get(key);
  return index === undefined ? undefined : state?.items[index];
}

export function typeOf(state: DataState<unknown> | undefined, key: string): string | undefined {
  const index = state?.index.get(key);
  return index === undefined ? undefined : state?.types[index];
}

// Changed means a new key, a new reference or a new type; only items of native types are compared and sent.
// Keys are stable (so moves can animate) with a user extractor or when every item carries an id or key.
// A repeated key gets a numeric suffix so the native diff stays consistent; the wrapper warns in development.
// With unwrap, native compares and gets what it returns for an item.
export function diffData<T>(
  prev: DataState<T> | undefined,
  data: readonly T[],
  keyExtractor: KeyExtractor<T> | undefined,
  getItemType?: TypeExtractor<T>,
  sendsItem?: NativeItems,
  unwrap?: (item: T) => unknown,
  // The keys can move rows, and do not stand for the places of the items.
  keysAreStable = true,
): DataDiff<T> {
  const same = keysAreStable
    ? sameRows(prev, data, keyExtractor, getItemType, sendsItem, unwrap)
    : undefined;
  return (
    same ??
    scan(prev, data, keyExtractor, getItemType, sendsItem, unwrap, false) ??
    (scan(prev, data, keyExtractor, getItemType, sendsItem, unwrap, true) as DataDiff<T>)
  );
}

const typeText = (raw: string | number | null | undefined) =>
  raw == null ? 'default' : typeof raw === 'string' ? raw : String(raw);

// The rows from before in the same order, as when a message of a chat grows. Their index stays, and native hears of the changed
// ones only, so a long list costs little more than a short one.
function sameRows<T>(
  prev: DataState<T> | undefined,
  data: readonly T[],
  keyExtractor: KeyExtractor<T> | undefined,
  getItemType: TypeExtractor<T> | undefined,
  sendsItem: NativeItems | undefined,
  unwrap: ((item: T) => unknown) | undefined,
): DataDiff<T> | undefined {
  if (prev === undefined || prev.keys.length !== data.length) return undefined;
  const userKeys = keyExtractor !== undefined && keyExtractor !== defaultKey;
  const { keys, types, items, index } = prev as DataState<T> & { keys: string[]; types: string[] };
  const changedIndices: number[] = [];
  const changedItems: unknown[] = [];
  const changedKeys: string[] = [];
  for (let i = 0; i < data.length; i++) {
    const item = data[i] as T;
    const key = userKeys ? String(keyExtractor(item, i)) : ownKey(item);
    if (key === undefined || keys[i] !== key) return undefined;
    const type = getItemType === undefined ? 'default' : typeText(getItemType(item, i));
    if (types[i] !== type) return undefined;
    const before = items[i] as T;
    if (item === before || sendsItem === 'none') continue;
    if (sendsItem !== undefined && !sendsItem(type)) continue;
    const sent = unwrap === undefined ? item : unwrap(item);
    if (unwrap !== undefined && unwrap(before) === sent) continue;
    changedIndices.push(i);
    changedItems.push(sent);
    changedKeys.push(key);
  }
  return {
    keys,
    types,
    changedIndices,
    changedItems,
    turned: [],
    next: { keys, types, items: data, index },
    stableKeys: true,
    duplicates: [],
    sameForNative: changedIndices.length === 0,
    changedKeys,
    typeTable: [],
    typeIds: new Int32Array(0),
  };
}

const SHORT_TABLE = 8;

// Without dedupe a repeated key leaves the map short and the caller scans again with dedupe, so unique data pays
// one map write per item.
function scan<T>(
  prev: DataState<T> | undefined,
  data: readonly T[],
  keyExtractor: KeyExtractor<T> | undefined,
  getItemType: TypeExtractor<T> | undefined,
  sendsItem: NativeItems | undefined,
  unwrap: ((item: T) => unknown) | undefined,
  dedupe: boolean,
): DataDiff<T> | undefined {
  const extract = keyExtractor ?? defaultKey;
  const userKeys = keyExtractor !== undefined && keyExtractor !== defaultKey;
  const count = data.length;
  const keys = new Array<string>(count);
  const types = new Array<string>(count);
  const index = new Map<string, number>();
  const changedIndices: number[] = [];
  const changedItems: unknown[] = [];
  const turned: number[] = [];
  const duplicates: string[] = [];
  const sendsAll = sendsItem === undefined;
  const sendsNone = sendsItem === 'none';
  const typeTable: string[] = [];
  const typeIds = new Int32Array(count);
  const typeIndex = new Map<string, number>();
  const sendsById: boolean[] = [];
  let idType: string | undefined;
  let typeId = 0;
  let stableKeys = true;
  let same = prev !== undefined && prev.keys.length === count;
  for (let i = 0; i < count; i++) {
    const item = data[i] as T;
    let key: string;
    if (userKeys) {
      key = String(extract(item, i));
    } else {
      const own = ownKey(item);
      if (own === undefined) stableKeys = false;
      key = own ?? String(i);
    }
    if (dedupe && index.has(key)) {
      const base = key;
      let suffix = 2;
      while (index.has(`${base}:${suffix}`)) suffix++;
      if (suffix === 2) duplicates.push(base);
      key = `${base}:${suffix}`;
    }
    index.set(key, i);
    keys[i] = key;
    const type = typeText(getItemType?.(item, i));
    types[i] = type;
    // Lists switch type often and have few types: a short table is searched in place, a long one through the map.
    if (type !== idType) {
      idType = type;
      typeId =
        typeTable.length <= SHORT_TABLE ? typeTable.indexOf(type) : (typeIndex.get(type) ?? -1);
      if (typeId === -1) {
        typeId = typeTable.push(type) - 1;
        typeIndex.set(type, typeId);
        sendsById.push(sendsAll || (!sendsNone && (sendsItem as (type: string) => boolean)(type)));
      }
    }
    typeIds[i] = typeId;
    if (same && (prev?.keys[i] !== key || prev?.types[i] !== type)) same = false;
    if (!sendsById[typeId]) {
      if (prev === undefined || sendsNone) continue;
      const previous = prev.keys[i] === key ? i : prev.index.get(key);
      const was = previous === undefined ? type : (prev.types[previous] as string);
      if (was !== type && (sendsItem as (type: string) => boolean)(was)) turned.push(i);
      continue;
    }
    const sent = unwrap === undefined ? item : unwrap(item);
    let changed = true;
    if (prev !== undefined) {
      const previous = prev.keys[i] === key ? i : prev.index.get(key);
      const before = previous === undefined ? undefined : (prev.items[previous] as T);
      changed =
        previous === undefined ||
        (unwrap === undefined ? before : unwrap(before as T)) !== sent ||
        prev.types[previous] !== type;
    }
    if (changed) {
      changedIndices.push(i);
      changedItems.push(sent);
    }
  }
  if (!dedupe && index.size !== count) return undefined;
  return {
    keys,
    types,
    changedIndices,
    changedItems,
    turned,
    next: { keys, types, items: data, index },
    stableKeys,
    duplicates,
    sameForNative: same && changedIndices.length === 0,
    typeTable,
    typeIds,
  };
}
