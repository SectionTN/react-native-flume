import type { DataState } from './data';
import type { FlumeHost } from './store';
import type { FlumeRef, ItemLayout, ListState } from './types';

// The data native can still answer for, by the version it counts. New data shows a frame or more after it was sent.
export type SentData<T> = {
  sent(state: DataState<T>, versions: readonly number[]): void;
  same(state: DataState<T>): void; // equal for native, so it was not sent
  shown(version: number): void; // the list shows it, so native is past the ones before
  of(version?: number): DataState<T> | undefined; // the newest without one
};

export function sentData<T>(): SentData<T> {
  const held = new Map<number, DataState<T>>();
  let newest: { version: number; state: DataState<T> } | undefined;
  const take = (version: number, state: DataState<T>) => {
    newest = { version, state };
    held.set(version, state);
  };
  return {
    sent(state, versions) {
      for (const version of [...held.keys()]) if (!versions.includes(version)) held.delete(version);
      take(versions[0] ?? 0, state);
    },
    same(state) {
      if (newest !== undefined) take(newest.version, state);
    },
    shown(version) {
      for (const older of [...held.keys()]) if (older < version) held.delete(older);
    },
    of: (version) => (version === undefined ? undefined : held.get(version)) ?? newest?.state,
  };
}

type Source<T> = {
  host: FlumeHost;
  storeId: number;
  horizontal: boolean;
  data: SentData<T>;
};

type Reader<T> = Pick<
  FlumeRef<T>,
  | 'getLayout'
  | 'getFirstVisibleIndex'
  | 'computeVisibleIndices'
  | 'getAbsoluteLastScrollOffset'
  | 'getFirstItemOffset'
  | 'getWindowSize'
  | 'getChildContainerDimensions'
  | 'getState'
>;

// Where the first row in view goes with other data: along with the first row that stays, or else to the place of the rows that went.
// Native holds the list by the same rule, so React renders the rows it is about to show.
function placeIn(
  first: number,
  last: number,
  before: DataState<unknown>,
  next: DataState<unknown>,
): number {
  for (let at = first; at <= last; at++) {
    const now = next.index.get(before.keys[at] ?? '');
    if (now !== undefined) return now - (at - first);
  }
  let start = first;
  let place = 0;
  for (; start > 0; start--) {
    const now = next.index.get(before.keys[start - 1] ?? '');
    if (now === undefined) continue;
    place = now + 1;
    break;
  }
  let come = 0;
  while (come < first - start) {
    const key = next.keys[place + come];
    if (key === undefined || before.index.has(key)) break;
    come++;
  }
  return place + come;
}

// The places of the rows in view, from what readLayout gives. With the data before and after a change, the ones the list goes to.
// With less data than that the list goes back to its last rows.
export function rowsInView(
  values: readonly number[] | null,
  count: number,
  before?: DataState<unknown>,
  next?: DataState<unknown>,
): number[] {
  const [first = -1, last = -1] = values?.slice(9, 11) ?? [];
  if (first < 0) return [];
  const place = before && next ? placeIn(first, last, before, next) : first;
  const from = Math.max(0, Math.min(place, count - 1 - (last - first)));
  const rows: number[] = [];
  for (let index = from; index <= Math.min(from + last - first, count - 1); index++) {
    rows.push(index);
  }
  return rows;
}

// Native answers at once, from what the list last showed and from the places its rows have now.
export function layoutReader<T>(source: () => Source<T>): Reader<T> {
  const read = () => {
    const { host, storeId, data } = source();
    const values = host.readLayout(storeId);
    const [offset = 0, length = 0, cross = 0, content = 0, fromStart = 0, fromEnd = 0, ...rows] =
      values ?? [];
    const [firstItem = 0, items = 0, itemsCross = 0, first = -1, last = -1, version] = rows;
    if (version !== undefined) data.shown(version);
    const place = { offset, length, cross, content, fromStart, fromEnd };
    return {
      ...place,
      firstItem,
      items,
      itemsCross,
      first,
      last,
      version,
      laidOut: values !== null,
    };
  };
  const size = (along: number, across: number) =>
    source().horizontal ? { width: along, height: across } : { width: across, height: along };
  const readRow = (index: number) => {
    const { host, storeId } = source();
    const [version, ...rect] = host.readRow(storeId, Number.isInteger(index) ? index : -1) ?? [];
    const [x = 0, y = 0, width = 0, height = 0] = rect;
    return { version, layout: rect.length > 0 ? { x, y, width, height } : undefined };
  };
  const along = (layout: ItemLayout | undefined) => (source().horizontal ? layout?.x : layout?.y);
  const getLayout = (index: number) => readRow(index).layout;
  // Native can take new data between two questions, so the index has to come from the data of the rows that answer.
  const layoutByKey = (key: string) => {
    const { data } = source();
    let state = data.of();
    for (let tries = 0; tries < 3; tries++) {
      const index = state?.index.get(key);
      const { version, layout } = readRow(index ?? -1);
      const answering = data.of(version);
      if (answering === state) return index === undefined ? undefined : layout;
      state = answering;
    }
    return undefined;
  };
  return {
    getLayout,
    getFirstVisibleIndex: () => read().first,
    computeVisibleIndices: () => {
      const { first, last } = read();
      return { startIndex: first, endIndex: last };
    },
    getAbsoluteLastScrollOffset: () => read().offset,
    getFirstItemOffset: () => read().firstItem,
    getWindowSize: () => {
      const { length, cross } = read();
      return size(length, cross);
    },
    getChildContainerDimensions: () => {
      const { items, itemsCross } = read();
      return size(items, itemsCross);
    },
    getState: (): ListState<T> => {
      const { offset, length, content, fromStart, fromEnd, first, last, version, laidOut } = read();
      const state = source().data.of(version);
      // By its key, as the index is of this state's data.
      const layoutAt = (index: number) => {
        const key = state?.keys[index];
        return key === undefined ? undefined : layoutByKey(key);
      };
      return {
        data: state?.items ?? [],
        start: first,
        end: last,
        scroll: offset,
        scrollLength: length,
        contentLength: content,
        distanceFromEnd: fromEnd,
        isAtStart: laidOut && fromStart <= 1,
        isAtEnd: laidOut && fromEnd <= 1,
        indexByKey: (key) => state?.index.get(key),
        positionAtIndex: (index) => along(layoutAt(index)),
        positionByKey: (key) => along(layoutByKey(key)),
        sizeAtIndex: (index) => {
          const layout = layoutAt(index);
          return source().horizontal ? layout?.width : layout?.height;
        },
      };
    },
  };
}
