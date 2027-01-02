import {
  createElement,
  createRef,
  Fragment,
  type ReactNode,
  StrictMode,
  Suspense,
  startTransition,
  useEffect,
  useState,
} from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firstShown, SlotKind } from '../slots';
import type { FlumeHost } from '../store';
import type { CellInfo, FlumeRef } from '../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-native-worklets', () => ({
  createSerializable: (value: unknown) => ({ serializable: value }),
  createWorkletRuntime: () => ({}),
  getUISchedulerHolder: () => ({}),
  runOnRuntimeSync: (_runtime: unknown, worklet: () => void) => worklet(),
}));
vi.mock('../specs/NativeFlume', () => ({ default: { setStats: vi.fn(), logStats: vi.fn() } }));
vi.mock('../specs/FlumeViewNativeComponent', () => ({
  default: 'FlumeView',
  Commands: {
    scrollToIndex: vi.fn(),
    scrollToOffset: vi.fn(),
    scrollToEnd: vi.fn(),
    scrollIndexIntoView: vi.fn(),
    scrollTo: vi.fn(),
    flashScrollIndicators: vi.fn(),
    recordInteraction: vi.fn(),
    cancelScroll: vi.fn(),
    setNativeRefreshing: vi.fn(),
  },
}));
vi.mock('../specs/FlumeSlotViewNativeComponent', () => ({ default: 'FlumeSlotView' }));
// What the app has required, by number.
const required = vi.hoisted(() => [] as { uri: string; width?: number; height?: number }[]);

vi.mock('react-native', () => ({
  Dimensions: { get: () => ({ width: 360, height: 400 }) },
  Keyboard: {
    isVisible: vi.fn(() => true),
    dismiss: vi.fn(),
    addListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  I18nManager: { isRTL: false },
  Image: { resolveAssetSource: (number: number) => required[number - 1] ?? null },
  PixelRatio: { getFontScale: () => 1 },
  View: 'View',
}));

type DataCall = {
  storeId: number;
  keys: string[];
  changedIndices: number[];
  changedItems: unknown[];
  // Set when only the items went, for the rows native has.
  changedKeys?: string[];
  alive: boolean;
  deferred: boolean;
  typeTable: string[];
  typeIds: number[];
  sticky: number[];
};
type CellCall = { storeId: number; alive: boolean };
type KindsCall = { storeId: number; reactByDefault: boolean; reactTypes: string[] };
type MeasureCall = {
  rows: number;
  separators: readonly unknown[] | null;
  horizontal: boolean;
  width: number;
  height: number;
};
type StickyCall = { storeId: number; sticky: number[] };

// Records what reaches the native host, in order, and whether the store was still alive when it did.
function installHost() {
  const alive = new Set<number>();
  const data: DataCall[] = [];
  const cells: CellCall[] = [];
  const kinds: KindsCall[] = [];
  const stickies: StickyCall[] = [];
  const measures: MeasureCall[] = [];
  // The rows that take more than one column, each time they reached native.
  const wide: number[][] = [];
  const lengths: (readonly number[])[] = [];
  const place: { now: number[] | null; rows?: number } = { now: null };
  const log: string[] = [];
  let reporter: ((level: number, message: string) => void) | undefined;
  let next = 1;
  const host: FlumeHost = {
    install: () => {},
    addImages: (images) => log.push(`images ${JSON.stringify(images)}`),
    setScheduler: () => {},
    createStore: () => {
      const id = next++;
      alive.add(id);
      return id;
    },
    releaseStore: (storeId) => {
      alive.delete(storeId);
    },
    setData: (
      storeId,
      keys,
      typeTable,
      typeIds,
      changedIndices,
      changedItems,
      _stableKeys,
      deferred,
      sticky,
      _separatorBreaks,
      wideRows,
      rowLengths,
    ) => {
      wide.push(wideRows);
      lengths.push(rowLengths);
      data.push({
        storeId,
        keys,
        typeTable,
        typeIds: [...typeIds],
        changedIndices,
        changedItems,
        alive: alive.has(storeId),
        deferred,
        sticky: [...sticky],
      });
      log.push(`data [${changedIndices.join(',')}]`);
      // Native still shows the data before this one.
      return [data.length, data.length - 1];
    },
    changeItems: (
      storeId,
      changedIndices,
      changedKeys,
      changedItems,
      deferred,
      sticky,
      _b,
      w,
      l,
    ) => {
      wide.push(w);
      lengths.push(l);
      const { keys, typeTable, typeIds } = data.findLast(
        (each) => each.storeId === storeId,
      ) as DataCall;
      const alone = { changedIndices, changedItems, changedKeys, deferred, sticky: [...sticky] };
      data.push({ storeId, keys, typeTable, typeIds, alive: alive.has(storeId), ...alone });
      log.push(`data [${changedIndices.join(',')}]`);
      return [data.length, data.length - 1];
    },
    setCell: (storeId) => {
      log.push('cell');
      cells.push({ storeId, alive: alive.has(storeId) });
    },
    setSeparatorCell: (_storeId, separatorCell) => {
      log.push(`separator ${separatorCell === null ? 'null' : 'set'}`);
    },
    setCellKinds: (storeId, reactByDefault, reactTypes) => {
      kinds.push({ storeId, reactByDefault, reactTypes });
      log.push(`kinds ${reactByDefault} [${reactTypes.join(',')}]`);
    },
    setStickyHeaderIndices: (
      storeId,
      sticky,
      _separatorBreaks,
      wideRows,
      _deferred,
      rowLengths,
    ) => {
      wide.push(wideRows);
      lengths.push(rowLengths);
      stickies.push({ storeId, sticky: [...sticky] });
      log.push(`sticky [${sticky.join(',')}]`);
    },
    readLayout: () => place.now,
    readRow: (_storeId, index) =>
      place.now && [place.rows ?? 1, ...(index === 1 ? [0, 60, 200, 40] : [])],
    setReporter: (fn) => {
      reporter = fn;
    },
    layoutRows: () => null,
    measureRows: (trees, separators, horizontal, _inverted, width, height) => {
      log.push('measure');
      measures.push({ rows: trees.length, separators, horizontal, width, height });
      return trees.flatMap((tree) => [width, (tree as { style: { height: number } }).style.height]);
    },
  };
  (globalThis as { __flume?: FlumeHost }).__flume = host;
  return {
    alive,
    data,
    cells,
    kinds,
    stickies,
    measures,
    wide,
    lengths,
    place,
    log,
    report: (level: number, message: string) => reporter?.(level, message),
    hasReporter: () => reporter !== undefined,
  };
}

const item = { id: 'a' };
const renderCell = () => ({ type: 'view' as const });
// Stands in for React Native's RefreshControl, which the react-native mock does not provide.
const RefreshControlStub = (_props: { refreshing: boolean; onRefresh?: () => void }) => null;

// Host refs resolve to a stub, as a native view would, so the ref commands have a target.
async function mount(element: Parameters<typeof create>[0]): Promise<ReactTestRenderer> {
  let tree: ReactTestRenderer | undefined;
  await act(async () => {
    tree = create(element, { createNodeMock: () => ({}) });
  });
  return tree as ReactTestRenderer;
}

function renderedStoreId(tree: ReactTestRenderer): number {
  return tree.root.find((node) => String(node.type) === 'FlumeView').props.storeId as number;
}

type Entry = {
  slot: number;
  kind: number;
  key: string;
  index: number;
  bound: boolean;
  minMain: number;
  placeWidth: number;
  placeHeight: number;
};

const rowEntry = (slot: number, key: string, index: number): Entry => ({
  slot,
  kind: 0,
  key,
  index,
  bound: true,
  minMain: 0,
  placeWidth: 0,
  placeHeight: 0,
});

// Delivers a native slot table the way the host's onSlotsChanged event does; React Native releases the pooled
// event once the handler returns.
async function sendSlots(
  tree: ReactTestRenderer,
  slots: Entry[],
  cellWidth = -1,
  jsSeen = 0,
  width = -1,
) {
  const native = tree.root.find((node) => String(node.type) === 'FlumeView');
  await act(async () => {
    const event: { nativeEvent: unknown } = { nativeEvent: { slots, jsSeen, cellWidth, width } };
    native.props.onSlotsChanged(event);
    event.nativeEvent = null;
  });
}

function slotViews(tree: ReactTestRenderer, slot: number) {
  return tree.root.findAll(
    (node) => String(node.type) === 'FlumeSlotView' && node.props.slot === slot,
  );
}

// A renderItem that records every CellInfo it gets.
function recordingCell() {
  const infos: CellInfo<unknown>[] = [];
  const renderItem = (info: CellInfo<unknown>) => {
    infos.push(info);
    return createElement('Row', { id: (info.item as { id: string }).id });
  };
  return { infos, renderItem };
}

describe('Flume store lifecycle', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('rebinds to a live store after StrictMode replays the effects', async () => {
    const host = installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(StrictMode, null, createElement(Flume, { data: [item], renderCell })),
    );
    const storeId = renderedStoreId(tree);
    expect(host.alive.has(storeId)).toBe(true);
    expect(host.cells.at(-1)).toEqual({ storeId, alive: true });
    expect(host.data.at(-1)).toEqual({
      storeId,
      keys: ['a'],
      typeTable: ['default'],
      typeIds: [0],
      changedIndices: [0],
      changedItems: [item],
      alive: true,
      deferred: false,
      sticky: [],
    });
  });

  it('leaves no store behind after a StrictMode mount and unmount', async () => {
    const host = installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(StrictMode, null, createElement(Flume, { data: [item], renderCell })),
    );
    expect([...host.alive]).toEqual([renderedStoreId(tree)]);
    await act(async () => {
      tree.unmount();
    });
    expect(host.alive.size).toBe(0);
  });

  it('releases the rendered store on unmount', async () => {
    const host = installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(createElement(Flume, { data: [item], renderCell }));
    const storeId = renderedStoreId(tree);
    await act(async () => {
      tree.unmount();
    });
    expect(host.alive.has(storeId)).toBe(false);
  });
});

describe('Flume props', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('calls onContentSizeChange with the native width and height', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const onContentSizeChange = vi.fn();
    const tree = await mount(
      createElement(Flume, { data: [item], renderCell, onContentSizeChange }),
    );
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    native.props.onContentSizeChange({ nativeEvent: { width: 390, height: 1200 } });
    expect(onContentSizeChange).toHaveBeenCalledWith(390, 1200);
  });

  it('tells the native list the number Expo Modules gave the app', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const app = globalThis as { expo?: { __expo_app_identifier__?: string } };
    const sent = async () => {
      const tree = await mount(createElement(Flume, { data: [item], renderCell }));
      return tree.root.find((node) => String(node.type) === 'FlumeView').props.expoApp;
    };
    expect(await sent()).toBeUndefined();
    app.expo = { __expo_app_identifier__: '1' };
    expect(await sent()).toBe('1');
    delete app.expo;
  });

  it('calls onLoad with the time from its mount to the rows on screen', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const onLoad = vi.fn();
    const list = (data: readonly unknown[]) => createElement(Flume, { data, renderCell, onLoad });
    const tree = await mount(list([]));
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native().props.loadCount).toBe(0);
    await act(async () => {
      tree.update(list([item]));
    });
    expect(native().props.loadCount).toBe(1);
    // JavaScript was busy when the event came, which the native time leaves out.
    clock.mockReturnValue(5000);
    native().props.onListLoad({ nativeEvent: { time: 1042 } });
    expect(onLoad.mock.calls).toEqual([[{ elapsedTimeInMs: 42 }]]);
  });

  it('asks native for no load event without onLoad, or when it comes after the mount', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const list = (onLoad?: () => void) =>
      createElement(Flume, { data: [item], renderCell, onLoad });
    const tree = await mount(list());
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native().props.loadCount).toBe(-1);
    await act(async () => {
      tree.update(list(() => {}));
    });
    expect(native().props.loadCount).toBe(-1);
  });

  it('tells which item is pinned, under the names of both lists', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const rows = (...ids: string[]) => ids.map((id) => ({ id }));
    const [a, b] = rows('A', 'B');
    const onChangeStickyIndex = vi.fn();
    const onStickyHeaderChange = vi.fn();
    const list = (data: object[], more: object) =>
      createElement(Flume, { data, renderCell, stickyHeaderIndices: [0, 2], ...more });
    const tree = await mount(list([], {}));
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    const update = (data: object[], more: object) => act(async () => tree.update(list(data, more)));
    const pin = (index: number, key: string) =>
      native().props.onStickyChange({ nativeEvent: { index, key } });
    expect(native().props.emitStickyChange).toBe(false);
    const handlers = { onChangeStickyIndex, onStickyHeaderChange };
    await update([a, ...rows('a1'), b] as object[], handlers);
    expect(native().props.emitStickyChange).toBe(true);
    pin(0, 'A');
    pin(0, 'A');
    pin(2, 'B');
    pin(-1, '');
    expect(onChangeStickyIndex.mock.calls).toEqual([
      [0, -1],
      [2, 0],
      [-1, 2],
    ]);
    // Nothing is pinned at the end, which has no item to give.
    expect(onStickyHeaderChange.mock.calls).toEqual([
      [{ index: 0, item: a }],
      [{ index: 2, item: b }],
    ]);

    // Another header at the index of the one before it, as after a search.
    pin(0, 'A');
    await update([b, ...rows('b1')] as object[], handlers);
    onStickyHeaderChange.mockClear();
    pin(0, 'B');
    expect(onStickyHeaderChange.mock.calls).toEqual([[{ index: 0, item: b }]]);

    // Rows came above it before JavaScript read the event, and one for a header that left says nothing.
    await update([...rows('new'), a, b] as object[], handlers);
    onStickyHeaderChange.mockClear();
    pin(0, 'A');
    pin(3, 'gone');
    expect(onStickyHeaderChange.mock.calls).toEqual([[{ index: 1, item: a }]]);

    // Without handlers for a while, the next one starts over as native does.
    await update([a, b] as object[], {});
    await update([a, b] as object[], handlers);
    onChangeStickyIndex.mockClear();
    pin(0, 'A');
    expect(onChangeStickyIndex.mock.calls).toEqual([[0, -1]]);
  });

  it('maps a press event to the item by key', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const onPress = vi.fn();
    const tree = await mount(createElement(Flume, { data: [item], renderCell, onPress }));
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    native.props.onCellPress({ nativeEvent: { index: 0, key: 'a', id: '' } });
    expect(onPress).toHaveBeenCalledWith({ item, index: 0, id: undefined });
  });

  it('tells of a finger that goes down on a row and lets go, and asks native for it only then', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const onPressIn = vi.fn();
    const onPressOut = vi.fn();
    const list = (props: object) => createElement(Flume, { data: [item], renderCell, ...props });
    const tree = await mount(list({ onPressIn, onPressOut }));
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native().props.tellsPressed).toBe(true);
    native().props.onCellPressIn({ nativeEvent: { index: 0, key: 'a', id: 'like', pageX: 4 } });
    expect(onPressIn).toHaveBeenCalledWith({ item, index: 0, id: 'like' });
    native().props.onCellPressOut({ nativeEvent: { index: 0, key: 'a', id: 'like' } });
    expect(onPressOut).toHaveBeenCalledWith({ item, index: 0, id: 'like' });
    await act(async () => tree.update(list({ onPress: () => {} })));
    expect(native().props.tellsPressed).toBe(false);
  });

  it('lets native take a long press only when the app listens to one', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const list = (props: object) => createElement(Flume, { data: [item], renderCell, ...props });
    const tree = await mount(list({ onPress: () => {} }));
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native().props.takesLongPress).toBe(false);
    await act(async () => tree.update(list({ onPress: () => {}, onLongPress: () => {} })));
    expect(native().props.takesLongPress).toBe(true);
  });

  it('fills its parent without a style', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(createElement(Flume, { data: [item], renderCell }));
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native.props.style).toEqual({ overflow: 'scroll', flexGrow: 1, flexShrink: 1 });
  });

  it('takes the height of its React rows in a horizontal list without one', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const strip = (style?: object) =>
      createElement(Flume, { data: [item], renderItem, horizontal: true, style });
    const tree = await mount(strip());
    await sendSlots(tree, [rowEntry(1, 'a', 0)], -1, -1);
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView').props.style;
    const slot = () => slotViews(tree, 1)[0]?.props.style;
    expect(native()).toMatchObject({ flexDirection: 'row', alignItems: 'stretch' });
    expect(slot()).not.toHaveProperty('position');
    await act(async () => {
      tree.update(strip({ height: 96 }));
    });
    expect(native()).toEqual({ overflow: 'scroll', height: 96 });
    expect(slot()).toHaveProperty('position', 'absolute');
  });

  it('asks its parent for the length of its content when it has no height', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const list = (props?: object) =>
      createElement(Flume, { data: [item], renderCell, estimatedItemSize: 40, ...props });
    const tree = await mount(list());
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    const sizer = () => native().findAll((node) => String(node.type) === 'View')[0]?.props.style;
    expect(native().props).toMatchObject({ fitLength: 40, fitCount: 1 });
    expect(sizer()).toEqual({ height: 40 });
    await act(async () => {
      native().props.onFitLength({ nativeEvent: { length: 64 } });
    });
    expect(native().props.fitLength).toBe(64);
    expect(sizer()).toEqual({ height: 64 });
    for (const sized of [{ style: { height: 200 } }, { horizontal: true }]) {
      await act(async () => {
        tree.update(list(sized));
      });
      expect(native().props).toMatchObject({ fitLength: -1, fitCount: -1 });
      expect(sizer()).toBeUndefined();
    }
  });

  it('opens at an offset on the rows getItemLayout puts there', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const rendered: number[] = [];
    const renderItem = ({ index }: { index: number }) => {
      rendered.push(index);
      return null;
    };
    const getItemLayout = (_: unknown, index: number) => ({
      length: 100,
      offset: 100 * index,
      index,
    });
    const data = Array.from({ length: 200 }, (_, i) => ({ id: String(i) }));
    const props = { data, renderItem, getItemLayout, contentOffset: { x: 0, y: 10000 } };
    await mount(createElement(Flume<{ id: string }>, props));
    expect(rendered).toContain(100);
  });

  it('takes the length of its React rows once each of them is rendered', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}` }));
    const list = (n: number, props?: object) =>
      createElement(Flume, {
        data: rows(n),
        renderItem,
        contentContainerStyle: { padding: 8, gap: 4 },
        ...props,
      });
    const tree = await mount(list(3));
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    const slots = () =>
      native()
        .findAll((node) => String(node.type) === 'FlumeSlotView')
        .map((node) => [node.props.itemKey, node.props.style.position]);
    const sizer = () => native().findAll((node) => String(node.type) === 'View')[0]?.props.style;
    expect(slots()).toEqual([
      ['r2', undefined],
      ['r1', undefined],
      ['r0', undefined],
    ]);
    expect(native().props.style).toMatchObject({ flexDirection: 'column', gap: 0 });
    expect(native().props.fitLength).toBe(-1);
    // Both paddings and the gaps between three rows.
    expect(sizer()).toEqual({ height: 24 });
    await act(async () => {
      tree.update(list(5));
    });
    expect(slots().map(([key]) => key)).toEqual(['r4', 'r3', 'r2', 'r1', 'r0']);
    expect(native().props.fitLength).toBe(-1);
    await act(async () => {
      tree.update(list(1));
    });
    // The rows that left play their exit outside the flow.
    expect(slots().filter(([, position]) => position === undefined)).toEqual([['r0', undefined]]);
    expect(sizer()).toEqual({ height: 16 });
    await act(async () => {
      tree.update(list(1, { style: { height: 200 } }));
    });
    expect(slots().every(([, position]) => position === 'absolute')).toBe(true);
    expect(native().props.style).toEqual({ overflow: 'scroll', height: 200 });
    expect(sizer()).toBeUndefined();
  });

  it('leaves room for the lines between its React rows', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const data = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const tree = await mount(createElement(Flume, { data, renderItem, separator: { size: 2 } }));
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    const sizer = native.findAll((node) => String(node.type) === 'View')[0];
    expect(sizer?.props.style).toEqual({ height: 4 });
  });

  it('keeps its React rows out of the flow when its style has a flex', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const tree = await mount(
      createElement(Flume, { data: [item], renderItem, style: { flex: 1 } }),
    );
    const slot = tree.root.find((node) => String(node.type) === 'FlumeSlotView');
    expect(slot.props.style).toHaveProperty('position', 'absolute');
  });

  it('estimates a long list from the length its rows gave it', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const onLayout = vi.fn();
    const list = (n: number) =>
      createElement(Flume, {
        data: Array.from({ length: n }, (_, i) => ({ id: `r${i}` })),
        renderItem,
        onLayout,
      });
    const tree = await mount(list(20));
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native().props.fitLength).toBe(-1);
    const event = { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 1600 } } };
    await act(async () => {
      native().props.onLayout(event);
    });
    expect(onLayout).toHaveBeenCalledWith(event);
    // Ten more rows still fit among the ones React renders up front, thirty more do not.
    await act(async () => {
      tree.update(list(30));
    });
    expect(native().props.fitLength).toBe(-1);
    await act(async () => {
      tree.update(list(60));
    });
    expect(native().props.fitLength).toBe(4800);
    await act(async () => {
      native().props.onFitLength({ nativeEvent: { length: 5000 } });
    });
    expect(native().props.fitLength).toBe(5000);
  });

  it('does not render the rows native dropped again when a list that grew is past the screen', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const list = (n: number) =>
      createElement(Flume, {
        data: Array.from({ length: n }, (_, i) => ({ id: `r${i}` })),
        renderItem,
      });
    const tree = await mount(list(18));
    await act(async () => {
      tree.update(list(35));
    });
    const rendered = () =>
      tree.root
        .findAll((node) => String(node.type) === 'FlumeSlotView')
        .map((n) => n.props.itemKey);
    expect(rendered()).toHaveLength(35);
    const kept = Array.from({ length: 30 }, (_, i) => rowEntry(i + 1, `r${i}`, i));
    await sendSlots(tree, kept, -1, -35);
    expect(rendered()).toEqual(kept.map(({ key }) => key));
  });

  describe('before its first frame', () => {
    const rows = (...heights: number[]) => heights.map((height, i) => ({ id: `r${i}`, height }));
    const cell = (item: unknown) => ({
      type: 'view' as const,
      style: { height: (item as { height: number }).height },
    });
    // Native views whose size the test sets, as Fabric answers measure() in a layout effect.
    const mountMeasured = async (
      element: Parameters<typeof create>[0],
      frame: { width: number; height: number },
      slotHeight: number | ((key: string) => number) = 0,
    ) => {
      let tree: ReactTestRenderer | undefined;
      const measureLayout =
        (type: unknown, key: string) => (_to: unknown, done: (...args: number[]) => void) =>
          String(type) === 'FlumeView'
            ? done(0, 0, frame.width, frame.height)
            : done(
                0,
                0,
                frame.width,
                typeof slotHeight === 'number' ? slotHeight : slotHeight(key),
              );
      await act(async () => {
        tree = create(element, {
          createNodeMock: ({ type, props }) => ({
            measureLayout: measureLayout(type, (props as { itemKey?: string }).itemKey ?? ''),
          }),
        });
      });
      return tree as ReactTestRenderer;
    };
    const native = (tree: ReactTestRenderer) =>
      tree.root.find((node) => String(node.type) === 'FlumeView');
    const sizer = (tree: ReactTestRenderer) =>
      native(tree).findAll((node) => String(node.type) === 'View')[0]?.props.style;

    // Where the list opens, and the rows React rendered for its first frame.
    it.each([
      [{}, 240, [0, 1, 2, 3]],
      [{}, 50, [0, 1, 2, 3, 4, 5, 6, 7]],
      [{ initialScrollAtEnd: true }, 240, [96, 97, 98, 99]],
      [{ initialScrollIndex: 50 }, 240, [49, 50, 51, 52, 53, 54]],
      [{ estimatedItemSize: 80 }, 240, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
    ])('with %o and rows of %i renders the rows of one screen', async (props, height, shown) => {
      installHost();
      const { Flume } = await import('../Flume');
      const seen = new Set<number>();
      const renderItem = ({ index }: { index: number }) => {
        seen.add(index);
        return null;
      };
      const list = createElement(Flume, {
        data: rows(...Array(100).fill(height)),
        renderItem,
        style: { flex: 1 },
        ...props,
      });
      await mountMeasured(list, { width: 300, height: 700 }, height);
      expect([...seen].sort((a, b) => a - b)).toEqual(shown);
    });

    // What the list shows before: its header or its spinner, or rows of another length that went away.
    it.each(['header', 'spinner', 'tall rows'])(
      'renders the rows of one screen after %s',
      async (before) => {
        installHost();
        const { Flume } = await import('../Flume');
        let seen = new Set<number>();
        const list = (data: object[]) =>
          createElement(Flume, {
            data,
            renderItem: ({ index }: { index: number }) => {
              seen.add(index);
              return null;
            },
            style: { flex: 1 },
            ListHeaderComponent: before === 'header' ? () => null : undefined,
            ListEmptyComponent: before === 'spinner' ? () => null : undefined,
          });
        const many = (id: string) => Array.from({ length: 100 }, (_, i) => ({ id: `${id}${i}` }));
        const tree = await mountMeasured(
          list(before === 'tall rows' ? many('a') : []),
          { width: 300, height: 700 },
          (key) => (key.startsWith('a') ? 240 : 50),
        );
        if (before === 'tall rows') {
          await sendSlots(
            tree,
            [0, 1, 2, 3].map((i) => rowEntry(i + 1, `a${i}`, i)),
            -1,
            -9,
            300,
          );
          await act(async () => tree.update(list([])));
        } else {
          const kind = before === 'header' ? SlotKind.header : SlotKind.empty;
          await sendSlots(tree, [{ ...rowEntry(1, before, -1), kind }], -1, -9, 300);
        }
        seen = new Set();
        await act(async () => tree.update(list(many('b'))));
        expect([...seen].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      },
    );

    // The rows on the screen, and all the new ones there are.
    it.each([
      [[0, 1], 100, [0, 1, 2, 3, 4, 5, 6, 7, 8]],
      [[50, 51], 100, [50, 51, 52, 53, 54, 55, 56, 57, 58]],
      [[0, 1], 3, [0, 1, 2]],
      // The list goes back to its end.
      [[96, 97], 100, [91, 92, 93, 94, 95, 96, 97, 98, 99]],
    ])('fills the screen when short rows come in place of %o', async (places, count, shown) => {
      installHost();
      const { Flume } = await import('../Flume');
      let seen = new Set<number>();
      const list = (id: string, n: number) =>
        createElement(Flume, {
          data: Array.from({ length: n }, (_, i) => ({ id: `${id}${i}` })),
          renderItem: ({ index }: { index: number }) => {
            seen.add(index);
            return null;
          },
          style: { flex: 1 },
        });
      const tree = await mountMeasured(list('a', 100), { width: 300, height: 400 }, (key) =>
        key.startsWith('a') ? 240 : 50,
      );
      const slots = places.map((at, i) => rowEntry(i + 1, `a${at}`, at));
      await sendSlots(tree, slots, -1, -9, 300);
      seen = new Set();
      await act(async () => tree.update(list('b', count)));
      expect([...seen].sort((a, b) => a - b)).toEqual(shown);
      // From then on native asks for the rows it needs.
      seen = new Set();
      await sendSlots(tree, [rowEntry(9, 'b2', 2)], -1, -99, 300);
      expect([...seen].filter((at) => at > Math.max(...shown))).toEqual([]);
    });

    it('renders the rows on the screen before React rows take the place of worklet cells', async () => {
      const { data, place } = installHost();
      const { Flume } = await import('../Flume');
      const seen = new Set<number>();
      const items = rows(...Array(100).fill(50));
      const renderItem = ({ index }: { index: number }) => {
        seen.add(index);
        return null;
      };
      const list = (cells: object) =>
        createElement(Flume, { data: items, style: { flex: 1 }, ...cells });
      const tree = await mountMeasured(list({ renderCell: cell }), { width: 300, height: 400 }, 50);
      // The first and the last row in view are its tenth and eleventh number.
      place.now = [2500, 400, 300, 5000, 2500, 2100, 0, 5000, 300, 50, 57, 1];
      await act(async () => tree.update(list({ renderItem })));
      // Two more, as the first one can be cut by the edge.
      expect([...seen].sort((x, y) => x - y)).toEqual([50, 51, 52, 53, 54, 55, 56, 57, 58, 59]);
      expect(data.at(-1)?.deferred).toBe(true);
    });

    it('renders every row on the screen before the cells change, also when they are small', async () => {
      const { place } = installHost();
      const { Flume } = await import('../Flume');
      const seen = new Set<number>();
      const items = rows(...Array(100).fill(10));
      const renderItem = ({ index }: { index: number }) => {
        seen.add(index);
        return null;
      };
      const list = (cells: object) =>
        createElement(Flume, { data: items, style: { flex: 1 }, ...cells });
      const tree = await mountMeasured(list({ renderCell: cell }), { width: 300, height: 400 }, 10);
      place.now = [500, 400, 300, 1000, 500, 100, 0, 1000, 300, 50, 89, 1];
      await act(async () => tree.update(list({ renderItem })));
      expect([...seen].sort((x, y) => x - y)).toEqual(Array.from({ length: 50 }, (_, i) => 50 + i));
    });

    // Android keeps rows from before a jump bound, and rows past the edges.
    it.each([
      // What native keeps bound, its first and last row in view, and all the new rows there are.
      [[4, 49, 50, 51, 52], [50, 51], 100, [4, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58]],
      // The rows on the screen are gone, so the list shows its last ones.
      [[149, 150, 151, 152], [150, 151], 100, [92, 93, 94, 95, 96, 97, 98, 99]],
      [[150, 151], [150, 151], 1, [0]],
    ])(
      'fills the screen from the row in view when %o are bound',
      async (bound, view, count, shown) => {
        const { place } = installHost();
        const { Flume } = await import('../Flume');
        let seen = new Set<number>();
        const list = (id: string, n: number) =>
          createElement(Flume, {
            data: Array.from({ length: n }, (_, i) => ({ id: `${id}${i}` })),
            renderItem: ({ index }: { index: number }) => {
              seen.add(index);
              return null;
            },
            style: { flex: 1 },
          });
        const tree = await mountMeasured(list('a', 300), { width: 300, height: 400 }, (key) =>
          key.startsWith('a') ? 240 : 50,
        );
        await sendSlots(
          tree,
          bound.map((at, i) => rowEntry(i + 1, `a${at}`, at)),
          -1,
          -9,
          300,
        );
        const [first = 0, last = 0] = view;
        place.now = [0, 400, 300, 72000, 0, 0, 0, 72000, 300, first, last, 1];
        seen = new Set();
        await act(async () => tree.update(list('b', count)));
        expect([...seen].sort((a, b) => a - b)).toEqual(shown);
        // The rows in view then are of no interest once native told what it shows.
        seen = new Set();
        await sendSlots(tree, [rowEntry(90, 'b0', 0)], -1, -99, 300);
        await sendSlots(tree, [rowEntry(91, 'b0', 0)], -1, -99, 300);
        expect([...seen]).toEqual([0]);
      },
    );

    it('fills the screen from the row in view when reactCells draw the rows', async () => {
      const { place } = installHost();
      const { Flume } = await import('../Flume');
      let seen = new Set<number>();
      const draw = ({ index }: { index: number }) => {
        seen.add(index);
        return null;
      };
      const list = (id: string) =>
        createElement(Flume, {
          data: Array.from({ length: 100 }, (_, i) => ({ id: `${id}${i}` })),
          getItemType: () => 'row',
          reactCells: { row: draw },
          style: { flex: 1 },
        });
      const tree = await mountMeasured(list('a'), { width: 300, height: 400 }, (key) =>
        key.startsWith('a') ? 240 : 50,
      );
      const bound = [4, 49, 50, 51, 52];
      await sendSlots(
        tree,
        bound.map((at, i) => rowEntry(i + 1, `a${at}`, at)),
        -1,
        -9,
        300,
      );
      place.now = [0, 400, 300, 72000, 0, 0, 0, 72000, 300, 50, 51, 1];
      seen = new Set();
      await act(async () => tree.update(list('b')));
      expect([...seen].sort((x, y) => x - y)).toEqual([4, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
    });

    it('does not take a pinned row for the first one on the screen', () => {
      expect(firstShown([50, 51, 48], [48])).toBe(50);
      expect(firstShown([50, 51, 49], [49])).toBe(49);
      expect(firstShown([7], [7])).toBe(7);
      expect(firstShown([], [])).toBeUndefined();
    });

    it('waits for the width of a grid before it counts its rows', async () => {
      installHost();
      const { Flume } = await import('../Flume');
      const seen = new Set<number>();
      const renderItem = ({ index }: { index: number }) => {
        seen.add(index);
        return null;
      };
      const data = rows(...Array(200).fill(100));
      const list = createElement(Flume, { data, renderItem, numColumns: 2, style: { flex: 1 } });
      const tree = await mountMeasured(list, { width: 300, height: 400 }, 100);
      expect(seen.size).toBe(0);
      await sendSlots(tree, [], 150, 0, 300);
      expect(seen.size).toBe(8);
    });

    it('asks for the length of its worklet rows and its header', async () => {
      const { measures } = installHost();
      const { Flume } = await import('../Flume');
      const ListHeaderComponent = () => createElement('Header');
      const list = (...heights: number[]) =>
        createElement(Flume, {
          data: rows(...heights),
          renderCell: cell,
          ListHeaderComponent,
          contentContainerStyle: { paddingHorizontal: 10 },
        });
      const frame = { width: 300, height: 150 };
      const tree = await mountMeasured(list(20, 20, 30), frame, 12);
      expect(measures).toEqual([
        { rows: 3, separators: null, horizontal: false, width: 280, height: Number.NaN },
      ]);
      expect(native(tree).props.fitLength).toBe(82);
      expect(sizer(tree)).toEqual({ height: 82 });
      // The list asks for one more row at the mean of the others.
      frame.height = (82 / 3) * 4;
      await act(async () => {
        tree.update(list(20, 20, 30, 40));
      });
      expect(native(tree).props.fitLength).toBe(122);
    });

    it('measures nothing when its parent sizes it', async () => {
      const { measures } = installHost();
      const { Flume } = await import('../Flume');
      const list = (n: number, style?: object) =>
        createElement(Flume, { data: rows(...Array(n).fill(20)), renderCell: cell, style });
      await mountMeasured(list(20, { flex: 1 }), { width: 300, height: 700 });
      await mountMeasured(list(500), { width: 300, height: 700 });
      expect(measures).toEqual([]);
    });

    it('asks for less when its rows are shorter than the most it may take', async () => {
      installHost();
      const { Flume } = await import('../Flume');
      const list = createElement(Flume, {
        data: rows(20, 20, 20),
        renderCell: cell,
        style: { maxHeight: 100 },
      });
      const tree = await mountMeasured(list, { width: 300, height: 100 });
      expect(native(tree).props.fitLength).toBe(60);
    });

    it('tells native about an image its rows require as they are measured', async () => {
      const { log } = installHost();
      const { Flume } = await import('../Flume');
      const drawn = () => {
        if (required.length === 0) required.push({ uri: 'star', width: 24, height: 20 });
        return { type: 'image', source: 1 } as const;
      };
      const list = createElement(Flume, { data: rows(40), renderCell: drawn, horizontal: true });
      await mountMeasured(list, { width: 300, height: 0 });
      expect(log.filter((line) => /^(images|measure)/.test(line)).slice(0, 2)).toEqual([
        'images [[1,"star",24,20]]',
        'measure',
      ]);
      required.length = 0;
    });

    it('takes the height of its worklet rows when it is horizontal', async () => {
      const { measures } = installHost();
      const { Flume } = await import('../Flume');
      const list = createElement(Flume, {
        data: rows(40, 96, 60),
        renderCell: cell,
        horizontal: true,
        contentContainerStyle: { paddingVertical: 8 },
      });
      const tree = await mountMeasured(list, { width: 300, height: 16 });
      expect(measures).toEqual([
        {
          rows: 3,
          separators: null,
          horizontal: true,
          width: Number.NaN,
          height: Number.NaN,
        },
      ]);
      expect(sizer(tree)).toEqual({ height: 112 });
    });

    it('measures once when its parent sizes it', async () => {
      const { measures } = installHost();
      const { Flume } = await import('../Flume');
      const list = () =>
        createElement(Flume, {
          data: rows(20, 20),
          renderCell: cell,
          keyExtractor: (item) => (item as { id: string }).id,
        });
      const tree = await mountMeasured(list(), { width: 300, height: 700 });
      await act(async () => {
        tree.update(list());
      });
      expect(measures).toHaveLength(1);
      expect(native(tree).props.fitLength).toBe(40);
    });

    it('keeps the length native measured over an estimate of its own', async () => {
      installHost();
      const { Flume } = await import('../Flume');
      const data = rows(...Array(80).fill(20));
      const list = () =>
        createElement(Flume, {
          data,
          renderCell: cell,
          keyExtractor: (item) => (item as { id: string }).id,
        });
      const frame = { width: 300, height: 4000 };
      const tree = await mountMeasured(list(), frame);
      expect(native(tree).props.fitLength).toBe(1600);
      await act(async () => {
        native(tree).props.onFitLength({ nativeEvent: { length: 1750 } });
      });
      frame.height = 1750;
      await act(async () => {
        tree.update(list());
      });
      expect(native(tree).props.fitLength).toBe(1750);
    });

    it('leaves the header out of the mean row it takes from the length native measured', async () => {
      installHost();
      const { Flume } = await import('../Flume');
      const ListHeaderComponent = () => createElement('Header');
      const list = (n: number) =>
        createElement(Flume, {
          data: rows(...Array(n).fill(20)),
          renderCell: cell,
          ListHeaderComponent,
        });
      const frame = { width: 300, height: 4000 };
      const tree = await mountMeasured(list(80), frame, 100);
      await act(async () => {
        native(tree).props.onFitLength({ nativeEvent: { length: 1700 } });
      });
      frame.height = (1700 / 80) * 90;
      await act(async () => {
        tree.update(list(90));
      });
      expect(native(tree).props.fitLength).toBe(1900);
    });

    it('gives up the height of a strip that emptied', async () => {
      installHost();
      const { Flume } = await import('../Flume');
      const list = (...heights: number[]) =>
        createElement(Flume, { data: rows(...heights), renderCell: cell, horizontal: true });
      const tree = await mountMeasured(list(40), { width: 300, height: 0 });
      expect(sizer(tree)).toEqual({ height: 40 });
      await act(async () => {
        tree.update(list());
      });
      expect(sizer(tree)).toBeUndefined();
    });

    it('reports a renderCell that throws when its strip gets no height', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      installHost();
      const { Flume } = await import('../Flume');
      const renderCell = () => {
        throw new Error('no');
      };
      await mountMeasured(createElement(Flume, { data: rows(20), renderCell, horizontal: true }), {
        width: 300,
        height: 0,
      });
      expect(error).toHaveBeenCalledWith('[Flume] renderCell threw: no');
    });

    it('insets its React rows by a percent of its width', async () => {
      installHost();
      const { Flume } = await import('../Flume');
      const { renderItem } = recordingCell();
      const tree = await mountMeasured(
        createElement(Flume, {
          data: rows(1),
          renderItem,
          contentContainerStyle: { paddingHorizontal: '10%' },
        }),
        { width: 300, height: 100 },
      );
      const slot = native(tree).findAll((node) => String(node.type) === 'FlumeSlotView')[0];
      expect(slot?.props.style).toEqual({ marginLeft: 30, marginRight: 30 });
    });

    it('keeps its estimate when renderCell throws', async () => {
      installHost();
      const { Flume } = await import('../Flume');
      const renderCell = () => {
        throw new Error('no');
      };
      const list = createElement(Flume, { data: rows(20), renderCell });
      const tree = await mountMeasured(list, { width: 300, height: 50 });
      expect(native(tree).props.fitLength).toBe(50);
    });

    it('asks for the length of its React grid rows', async () => {
      installHost();
      const { Flume } = await import('../Flume');
      const { renderItem } = recordingCell();
      const list = createElement(Flume, { data: rows(1, 2, 3), renderItem, numColumns: 2 });
      const tree = await mountMeasured(list, { width: 300, height: 100 }, 70);
      const slot = native(tree).findAll((node) => String(node.type) === 'FlumeSlotView')[0];
      expect(slot?.props.style).toEqual({ position: 'absolute', width: 150 });
      expect(native(tree).props.fitLength).toBe(140);
    });
  });

  it('shows the empty component of a list without a height in its first commit', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const ListEmptyComponent = () => createElement('Empty');
    const list = (horizontal: boolean) =>
      createElement(Flume, { data: [], renderItem, ListEmptyComponent, horizontal });
    const slot = async (horizontal: boolean) =>
      (await mount(list(horizontal))).root.find((node) => String(node.type) === 'FlumeSlotView');
    expect((await slot(false)).props).toMatchObject({ kind: 3, style: { flexGrow: 1 } });
    expect((await slot(true)).props).toMatchObject({ kind: 3, style: { marginTop: 0 } });
  });

  it('insets its React rows by the padding of its style', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const tree = await mount(
      createElement(Flume, { data: [item], renderItem, style: { paddingHorizontal: 16 } }),
    );
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    expect(slotViews(tree, 1)[0]?.props.style).toMatchObject({ left: 16, right: 16 });
  });

  it('warns once about a prop of another list that does not work yet', async () => {
    installHost();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    const spread = {
      onUserScroll: () => {},
      maximumZoomScale: 0,
      fadingEdgeLength: undefined,
      onContentSizeChange: () => {},
    };
    const list = () => createElement(Flume, { data: [item], renderCell, ...spread });
    const tree = await mount(list());
    await act(async () => {
      tree.update(list());
    });
    expect(warn.mock.calls).toEqual([['[Flume] onUserScroll does not work in Flume yet']]);
  });

  it('warns about what only the other lists have, and keeps it off the native view', async () => {
    installHost();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    // As a spread from plain JavaScript or a wrapper gives them, since the types refuse them.
    const spread = {
      stickyHeaderConfig: { backdropComponent: 'View' },
      dataVersion: 2,
      onUserScroll: () => {},
    };
    const tree = await mount(createElement(Flume, { data: [item], renderCell, ...spread }));
    expect(warn.mock.calls.flat().sort()).toEqual([
      '[Flume] dataVersion does not work in Flume yet',
      '[Flume] onUserScroll does not work in Flume yet',
      '[Flume] stickyHeaderConfig.backdropComponent does not work in Flume yet',
    ]);
    const { props } = tree.root.find((node) => String(node.type) === 'FlumeView');
    for (const name of Object.keys(spread)) expect(props).not.toHaveProperty(name);
  });

  it('takes the paging and snap props without a warning', async () => {
    installHost();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(Flume, {
        data: [item],
        renderCell,
        pagingEnabled: true,
        snapToInterval: 260,
        snapToOffsets: [100],
        snapToIndices: [0],
        snapToAlignment: 'start',
        disableIntervalMomentum: true,
      }),
    );
    expect(warn).not.toHaveBeenCalled();
    expect(tree.root.find((node) => String(node.type) === 'FlumeView').props).toMatchObject({
      pagingEnabled: true,
      snapToInterval: 260,
      disableIntervalMomentum: true,
    });
  });

  it('takes maintainScrollAtEnd without a warning', async () => {
    installHost();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    await mount(
      createElement(Flume, {
        data: [item],
        renderCell,
        maintainScrollAtEnd: { on: { dataAppend: true } },
        maintainScrollAtEndThreshold: 0.2,
      }),
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('tells once in an app which props of another list it does not need', async () => {
    installHost();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    const list = (props: object) =>
      createElement(Flume, { data: [item], renderCell, maxToRenderPerBatch: undefined, ...props });
    const tree = await mount(list({ windowSize: 5, removeClippedSubviews: false }));
    await act(async () => {
      tree.update(list({ windowSize: 5, removeClippedSubviews: false }));
    });
    const getItemLayout = (_: unknown, index: number) => ({
      length: 44,
      offset: 44 * index,
      index,
    });
    await mount(list({ windowSize: 7, debug: true, getItemLayout }));
    const said = (names: string) => [
      `[Flume] You can remove these props, Flume does not need them: ${names}`,
    ];
    expect(info.mock.calls).toEqual([said('windowSize, removeClippedSubviews'), said('debug')]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('sends the lengths of a getItemLayout whose rows differ, unless another prop gives them', async () => {
    const { lengths } = installHost();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    const heights = [30, 60, 20];
    const getItemLayout = (_: unknown, index: number) => ({
      length: heights[index] ?? 0,
      offset: heights.slice(0, index).reduce((sum, height) => sum + height, 0),
      index,
    });
    const data = heights.map((_, index) => ({ ...item, id: `r${index}` }));
    const list = (props: object) =>
      createElement(Flume, { data, renderItem: () => null, getItemLayout, ...props });
    await mount(list({}));
    expect(lengths.pop()).toEqual(heights);
    expect(info).not.toHaveBeenCalled();
    await mount(list({ estimatedItemSize: 40 }));
    expect(lengths.pop()).toEqual([]);
    expect(info.mock.calls.flat()).toEqual([
      '[Flume] You can remove these props, Flume does not need them: getItemLayout',
    ]);
  });

  it('tells that it does not need a getItemLayout next to an estimatedItemSize', async () => {
    installHost();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    const getItemLayout = (_: unknown, index: number) => ({
      length: 44,
      offset: 44 * index,
      index,
    });
    const props = { data: [item, { id: 'b' }], renderCell, getItemLayout, estimatedItemSize: 44 };
    await mount(createElement(Flume, props));
    expect(info.mock.calls).toEqual([
      ['[Flume] You can remove these props, Flume does not need them: getItemLayout'],
    ]);
  });

  it('warns once when renderItem accompanies renderCell', async () => {
    installHost();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    const renderItem = () => null;
    const tree = await mount(createElement(Flume, { data: [item], renderCell, renderItem }));
    await act(async () => {
      tree.update(createElement(Flume, { data: [item], renderCell, renderItem }));
    });
    const calls = warn.mock.calls.filter((call) => String(call[0]).includes('renderItem'));
    expect(calls).toHaveLength(1);
  });

  it('tells native about a required image before the rows that show it', async () => {
    const host = installHost();
    const { Flume } = await import('../Flume');
    required.push({ uri: 'star', width: 24, height: 20 });
    const list = await mount(createElement(Flume, { data: [{ id: 'a', icon: 1 }], renderCell }));
    const sent = host.log.filter((line) => /^(images|cell|data)/.test(line));
    expect(sent).toEqual(['images [[1,"star",24,20]]', 'cell', 'data [0]']);
    required.push({ uri: 'moon', width: 8, height: 8 });
    await act(async () =>
      list.update(createElement(Flume, { data: [{ id: 'a', icon: 2 }], renderCell })),
    );
    expect(host.log.filter((line) => /^(images|data)/.test(line)).slice(2)).toEqual([
      'images [[2,"moon",8,8]]',
      'data [0]',
    ]);
    required.length = 0;
  });

  it('sends the number keys of a keyExtractor as text', async () => {
    const host = installHost();
    const { Flume } = await import('../Flume');
    const keyExtractor = ((row: { n: number }) => row.n) as unknown as () => string;
    await mount(createElement(Flume, { data: [{ n: 7 }, { n: 0 }], renderCell, keyExtractor }));
    expect(host.data.at(-1)?.keys).toEqual(['7', '0']);
  });

  // What `condition && <Header />` and `condition && handler` leave in plain JavaScript.
  it('treats the false that a condition leaves as not given', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const off = {
      ListHeaderComponent: false,
      ListFooterComponent: '',
      ListEmptyComponent: 0,
      ItemSeparatorComponent: false,
      ListItemComponent: false,
      CellRendererComponent: false,
      onEndReached: false,
      onPress: false,
      onScroll: false,
    } as unknown as object;
    const { infos, renderItem } = recordingCell();
    const tree = await mount(createElement(Flume, { data: [item], renderItem, ...off }));
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(infos.length).toBeGreaterThan(0);
    expect(native.props).toMatchObject({ listHeader: false, listFooter: false, listEmpty: false });
    expect(native.props.onEndReached).toBeUndefined();
    expect(native.props.onCellPress).toBeUndefined();
    expect(native.props.onScroll).toBeUndefined();
  });

  it('renders an empty list for null, undefined and false data', async () => {
    const host = installHost();
    const { Flume } = await import('../Flume');
    const renderItem = () => null;
    const tree = await mount(createElement(Flume, { data: null, renderItem }));
    for (const data of [undefined, [item], null, false, [item], null]) {
      await act(async () => {
        tree.update(createElement(Flume, { data: data as null, renderItem }));
      });
    }
    expect(host.data.at(-1)?.keys).toEqual([]);
    expect(host.data.some((call) => call.keys.includes('a'))).toBe(true);
    expect(new Set(host.data.map((call) => call.storeId)).size).toBe(1);
  });

  it('turns anchoring off and on again without a remount', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(Flume, { data: [item], renderCell, maintainVisibleContentPosition: {} }),
    );
    const disabled = () =>
      tree.root.find((node) => String(node.type) === 'FlumeView').props
        .maintainVisibleContentPosition.disabled;
    const id = renderedStoreId(tree);
    for (const [value, expected] of [
      [false, true],
      [{ autoscrollToBottomThreshold: 0.2 }, false],
    ] as const) {
      await act(async () => {
        tree.update(
          createElement(Flume, { data: [item], renderCell, maintainVisibleContentPosition: value }),
        );
      });
      expect(disabled()).toBe(expected);
    }
    expect(renderedStoreId(tree)).toBe(id);
  });

  it('passes host view props to the native view', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(Flume, {
        data: [item],
        renderCell,
        nativeID: 'list',
        // Not in the types, from the scroll component of react-native-keyboard-controller.
        ...({ contentInsetBottom: 300 } as object),
        pointerEvents: 'box-none',
        accessibilityRole: 'list',
      }),
    );
    expect(tree.root.find((node) => String(node.type) === 'FlumeView').props).toMatchObject({
      nativeID: 'list',
      contentInsetBottom: 300,
      pointerEvents: 'box-none',
      accessibilityRole: 'list',
    });
  });

  it('is the scroll view of renderScrollComponent, which gets the native view', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const scrollRef = { current: null as unknown };
    const list = { current: null as unknown };
    const tree = await mount(
      createElement(Flume, {
        data: [item, { id: 'b' }],
        renderCell,
        initialScrollIndex: 1,
        ref: list as never,
        renderScrollComponent: ({ ScrollViewComponent, ...props }) =>
          createElement(ScrollViewComponent, {
            ...props,
            ref: scrollRef,
            contentOffset: { x: 0, y: 0 },
            contentInsetBottom: 300,
          }),
      }),
    );
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native.props).toMatchObject({
      emitScrollEvents: true,
      contentInsetBottom: 300,
      initialScrollIndex: 1,
      initialOffset: -1,
    });
    expect(native.props).not.toHaveProperty('renderScrollComponent');
    expect(native.props).not.toHaveProperty('hostRef');
    expect(list.current).toHaveProperty('scrollToIndex');
    expect(scrollRef.current).toHaveProperty('scrollTo');
  });

  it('keeps ignored props off the native view', async () => {
    installHost();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(Flume, {
        data: [item],
        renderCell,
        windowSize: 5,
        getItemLayout: () => ({ length: 10, offset: 0, index: 0 }),
        removeClippedSubviews: true,
      }),
    );
    const props = tree.root.find((node) => String(node.type) === 'FlumeView').props;
    expect(props).not.toHaveProperty('windowSize');
    expect(props).not.toHaveProperty('getItemLayout');
    expect(props).not.toHaveProperty('removeClippedSubviews');
    expect(warn).not.toHaveBeenCalled();
  });

  it('opens at the index of an initialScrollIndex object with its offset', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(Flume, {
        data: [item, item, item, item],
        renderCell,
        initialScrollIndex: { index: 3, viewOffset: 10 },
      }),
    );
    expect(tree.root.find((node) => String(node.type) === 'FlumeView').props).toMatchObject({
      initialScrollIndex: 3,
      initialViewPosition: 0,
      initialViewOffset: 10,
    });
  });

  it('treats null callbacks as not given', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(Flume, {
        data: [item],
        renderCell,
        onEndReached: null,
        onRefresh: null,
        onViewableItemsChanged: null,
        onPress: null,
      }),
    );
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native.props.onEndReached).toBeUndefined();
    expect(native.props.onRefresh).toBeUndefined();
    expect(native.props.onViewableItemsChanged).toBeUndefined();
    expect(native.props.onCellPress).toBeUndefined();
  });

  it('says where an image has to be required when a worklet tries to', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const host = installHost();
    const { Flume } = await import('../Flume');
    await mount(createElement(Flume, { data: [{ id: 'a' }], renderCell }));
    host.report(2, "renderCell threw: Property 'require' doesn't exist");
    expect(error).toHaveBeenCalledWith(
      "[Flume] renderCell threw: Property 'require' doesn't exist. Call require outside the worklet and use what it returns inside.",
    );
    error.mockRestore();
  });

  it('registers a reporter in development', async () => {
    const host = installHost();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    await mount(createElement(Flume, { data: [item], renderCell }));
    expect(host.hasReporter()).toBe(true);
    host.report(2, 'boom');
    expect(error).toHaveBeenCalledWith('[Flume] boom');
  });
});

describe('Flume cell kinds', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('a React list sends keys and types without items', async () => {
    const host = installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(createElement(Flume, { data: [item], renderItem: () => null }));
    const storeId = renderedStoreId(tree);
    expect(host.kinds.at(-1)).toEqual({ storeId, reactByDefault: true, reactTypes: [] });
    expect(host.data.at(-1)).toMatchObject({ storeId, keys: ['a'], changedIndices: [] });
  });

  it('a kinds change sends the worklet items again', async () => {
    const host = installHost();
    const { Flume } = await import('../Flume');
    const data = [item];
    const reactCells = { default: () => null };
    const tree = await mount(createElement(Flume, { data, renderCell, reactCells }));
    expect(host.data.at(-1)?.changedIndices).toEqual([]);
    const mark = host.log.length;
    await act(async () => {
      tree.update(createElement(Flume, { data, renderCell }));
    });
    expect(host.log.slice(mark)).toEqual(['kinds false []', 'data [0]']);
  });

  it('reports a type without a renderer once', async () => {
    installHost();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { Flume } = await import('../Flume');
    const props = { data: [item], getItemType: () => 'x', reactCells: { voice: () => null } };
    const tree = await mount(createElement(Flume, props));
    await act(async () => {
      tree.update(createElement(Flume, { ...props, data: [{ ...item }] }));
    });
    const calls = error.mock.calls.filter((call) =>
      String(call[0]).includes('no renderer for type "x"'),
    );
    expect(calls).toHaveLength(1);
  });
});

describe('Flume React parts', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  // The slot of a part, whose kinds start at 5.
  const slotOf = (part: { part: number }, slot: number, key: string, index: number): Entry => ({
    ...rowEntry(slot, key, index),
    kind: 5 + part.part,
    placeWidth: 44,
    placeHeight: 30,
  });
  const Like = ({ item, index }: { item: unknown; index: number }) =>
    createElement('Like', { id: (item as { id: string }).id, index });
  const Badge = () => createElement('Badge');
  const drawn = (tree: ReactTestRenderer, type: string) =>
    tree.root.findAll((node) => String(node.type) === type);

  it('draws a part at the size of its place, with its item', async () => {
    installHost();
    const { Flume, cellPart } = await import('../index');
    const like = cellPart(Like);
    const list = (data: { id: string }[]) => createElement(Flume, { data, renderCell } as never);
    const tree = await mount(list([{ id: 'a' }, { id: 'b' }]));
    await sendSlots(tree, [slotOf(like, 1, 'b', 1)]);
    const [view] = slotViews(tree, 1);
    expect(view?.props.style).toEqual({ position: 'absolute', width: 44, height: 30 });
    expect(view?.props.pointerEvents).toBe('box-none');
    expect(drawn(tree, 'Like')[0]?.props).toEqual({ id: 'b', index: 1 });
    // The row that left keeps its part while native still shows it.
    await act(async () => tree.update(list([{ id: 'a' }])));
    expect(drawn(tree, 'Like')[0]?.props.id).toBe('b');
  });

  it('gives each component a number of its own, and the same one each time', async () => {
    installHost();
    const { Flume, cellPart } = await import('../index');
    const like = cellPart(Like);
    const badge = cellPart(Badge);
    expect(cellPart(Like)).toBe(like);
    expect(badge.part).not.toBe(like.part);
    expect(() => cellPart(undefined as never)).toThrow('cellPart needs a React component');
    const tree = await mount(createElement(Flume, { data: [{ id: 'a' }], renderCell } as never));
    await sendSlots(tree, [slotOf(like, 1, 'a', 0), slotOf(badge, 2, 'a', 0)]);
    expect(drawn(tree, 'Like')).toHaveLength(1);
    expect(slotViews(tree, 2)[0]?.findAll((node) => String(node.type) === 'Badge')).toHaveLength(1);
  });

  it('closes the keyboard for a tap on plain content of a part in handled mode', async () => {
    installHost();
    const { Flume, cellPart } = await import('../index');
    const like = cellPart(Like);
    const list = (keyboardShouldPersistTaps: string) =>
      createElement(Flume, {
        data: [{ id: 'a' }],
        renderCell,
        keyboardShouldPersistTaps,
      } as never);
    const tree = await mount(list('never'));
    await sendSlots(tree, [slotOf(like, 1, 'a', 0)]);
    expect(slotViews(tree, 1)[0]?.props.onResponderRelease).toBeUndefined();
    await act(async () => tree.update(list('handled')));
    expect(slotViews(tree, 1)[0]?.props.onResponderRelease).toBeTypeOf('function');
  });

  it('unmounts a waiting part once its row left the data', async () => {
    installHost();
    const { Flume, cellPart } = await import('../index');
    const like = cellPart(Like);
    const list = (data: { id: string }[]) => createElement(Flume, { data, renderCell } as never);
    const tree = await mount(list([{ id: 'a' }, { id: 'b' }]));
    await sendSlots(tree, [{ ...slotOf(like, 1, 'b', 1), bound: false }]);
    expect(drawn(tree, 'Like')).toHaveLength(1);
    await act(async () => tree.update(list([{ id: 'a' }])));
    expect(drawn(tree, 'Like')).toHaveLength(0);
  });

  it('draws nothing for a place without a size', async () => {
    installHost();
    const { Flume, cellPart } = await import('../index');
    const like = cellPart(Like);
    const tree = await mount(createElement(Flume, { data: [{ id: 'a' }], renderCell } as never));
    await sendSlots(tree, [{ ...slotOf(like, 1, 'a', 0), placeWidth: 0 }]);
    expect(drawn(tree, 'FlumeSlotView')).toHaveLength(0);
  });
});

describe('Flume React cells', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('renders a React cell for every slot native lists', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { infos, renderItem } = recordingCell();
    const tree = await mount(createElement(Flume, { data: [item], renderItem }));
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    const [view] = slotViews(tree, 1);
    expect(view?.props.style).toEqual({ position: 'absolute', left: 0, right: 0 });
    expect(infos.at(-1)).toEqual({
      item,
      index: 0,
      target: 'Cell',
      extraData: undefined,
      data: [item],
      type: 'default',
      separators: expect.any(Object),
    });
  });

  it('gives renderItem the data and the item type', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { infos, renderItem } = recordingCell();
    const data = [{ id: 'a', kind: 'photo' }];
    const tree = await mount(
      createElement(Flume, {
        data,
        renderItem,
        getItemType: (i: unknown) => (i as { kind: string }).kind,
      }),
    );
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    expect(infos.at(-1)?.data).toBe(data);
    expect(infos.at(-1)?.type).toBe('photo');
  });

  it('renders a fragment from renderItem', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const renderItem = () =>
      createElement(
        Fragment,
        null,
        createElement('Text', null, 'a'),
        createElement('Text', null, 'b'),
      );
    const tree = await mount(createElement(Flume, { data: [item], renderItem }));
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    expect(slotViews(tree, 1)).toHaveLength(1);
  });

  it('renders the new item in the commit that changes the data', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { infos, renderItem } = recordingCell();
    const tree = await mount(createElement(Flume, { data: [item], renderItem }));
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    const next = { id: 'a' };
    await act(async () => {
      tree.update(createElement(Flume, { data: [next], renderItem }));
    });
    expect(infos.at(-1)?.item).toBe(next);
  });

  it('keeps the last item when its key leaves the data', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { infos, renderItem } = recordingCell();
    const tree = await mount(createElement(Flume, { data: [item], renderItem }));
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    await act(async () => {
      tree.update(createElement(Flume, { data: [], renderItem }));
    });
    expect(slotViews(tree, 1)).toHaveLength(1);
    expect(infos.every((info) => info.item !== undefined)).toBe(true);
  });

  it('keeps the type and data of a row that left the data', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { infos, renderItem } = recordingCell();
    const photo = { id: 'a', kind: 'photo' };
    const getItemType = (i: unknown) => (i as { kind: string }).kind;
    const tree = await mount(createElement(Flume, { data: [photo], renderItem, getItemType }));
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    await act(async () => {
      tree.update(createElement(Flume, { data: [], renderItem, getItemType }));
    });
    expect(infos.map((info) => info.type)).not.toContain('default');
    expect(infos.at(-1)?.data).toEqual([photo]);
  });

  it('renders the list components in their slots', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const Header = () => createElement('HeaderNode');
    const Footer = () => createElement('FooterNode');
    const tree = await mount(
      createElement(Flume, {
        data: [item],
        renderItem: () => null,
        ListHeaderComponent: Header,
        ListFooterComponent: createElement(Footer),
      }),
    );
    const entry = (slot: number, kind: number, key: string): Entry => ({
      slot,
      kind,
      key,
      index: -1,
      bound: true,
      minMain: 0,
      placeWidth: 0,
      placeHeight: 0,
    });
    await sendSlots(tree, [entry(1, 1, 'header'), entry(2, 2, 'footer')]);
    const ofKind = (kind: number) =>
      tree.root.findAll(
        (node) => String(node.type) === 'FlumeSlotView' && node.props.kind === kind,
      );
    expect(ofKind(1).length).toBeGreaterThan(0);
    expect(ofKind(2).length).toBeGreaterThan(0);
    for (const view of ofKind(1)) expect(view.findAllByType(Header)).toHaveLength(1);
    for (const view of ofKind(2)) expect(view.findAllByType(Footer)).toHaveLength(1);
  });

  it('re-renders mounted cells when extraData changes', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { infos, renderItem } = recordingCell();
    const data = [item];
    const tree = await mount(createElement(Flume, { data, renderItem }));
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    await act(async () => {
      tree.update(createElement(Flume, { data, renderItem, extraData: 1 }));
    });
    expect(infos.at(-1)?.extraData).toBe(1);
  });

  it('pre-renders the first rows in the mount commit', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { infos, renderItem } = recordingCell();
    const data = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const tree = await mount(createElement(Flume, { data, renderItem }));
    const views = tree.root.findAll((node) => String(node.type) === 'FlumeSlotView');
    expect(views.map((view) => [view.props.slot, view.props.itemKey])).toEqual([
      [-3, 'c'],
      [-2, 'b'],
      [-1, 'a'],
    ]);
    expect(infos.map((info) => info.index).sort()).toEqual([0, 1, 2]);
  });

  it('renders a sticky copy as a sticky header', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { infos, renderItem } = recordingCell();
    const tree = await mount(createElement(Flume, { data: [item], renderItem, numColumns: 2 }));
    await sendSlots(tree, [{ ...rowEntry(7, 'a', 0), kind: 4 }], 180);
    const [view] = slotViews(tree, 7);
    expect(view?.props.style).toEqual({ position: 'absolute', left: 0, right: 0 });
    expect(infos).toContainEqual({
      item,
      index: 0,
      target: 'StickyHeader',
      extraData: undefined,
      data: [item],
      type: 'default',
      separators: expect.any(Object),
    });
  });

  it('keeps a React cell mounted at its new width when numColumns changes', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    let unmounts = 0;
    const Cell = () => {
      useEffect(
        () => () => {
          unmounts++;
        },
        [],
      );
      return createElement('Row');
    };
    const renderItem = () => createElement(Cell);
    const contentContainerStyle = { paddingLeft: 16, paddingRight: 8 };
    const props = { data: [item], renderItem, contentContainerStyle };
    const tree = await mount(createElement(Flume, props));
    await sendSlots(tree, [rowEntry(1, 'a', 0)], -1, -1, 360);
    unmounts = 0;
    await act(async () => {
      tree.update(createElement(Flume, { ...props, numColumns: 2 }));
    });
    expect(unmounts).toBe(0);
    expect(slotViews(tree, 1)[0]?.props.style).toEqual({ position: 'absolute', width: 168 });
  });

  it('renders the new column width with gaps in the same render as a numColumns change', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const columnWrapperStyle = { gap: 8, paddingHorizontal: 16 };
    const props = { data: [item], renderItem, columnWrapperStyle, numColumns: 3 };
    const tree = await mount(createElement(Flume, props));
    await sendSlots(tree, [rowEntry(1, 'a', 0)], -1, 84, 300);
    expect(slotViews(tree, 1)[0]?.props.style).toEqual({ position: 'absolute', width: 84 });
    await act(async () => {
      tree.update(createElement(Flume, { ...props, numColumns: 2 }));
    });
    expect(slotViews(tree, 1)[0]?.props.style).toEqual({ position: 'absolute', width: 130 });
  });

  it('a cell under handled closes the keyboard when no child takes the tap', async () => {
    installHost();
    const { Keyboard } = await import('react-native');
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const props = { data: [item], renderItem };
    const tree = await mount(
      createElement(Flume, { ...props, keyboardShouldPersistTaps: 'handled' }),
    );
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    const [view] = slotViews(tree, 1);
    expect(view?.props.onStartShouldSetResponder()).toBe(true);
    view?.props.onResponderRelease();
    expect(Keyboard.dismiss).toHaveBeenCalledTimes(1);
    await act(async () => {
      tree.update(createElement(Flume, { ...props, keyboardShouldPersistTaps: 'never' }));
    });
    const [after] = slotViews(tree, 1);
    expect(after?.props.onStartShouldSetResponder).toBeUndefined();
    expect(after?.props.onResponderRelease).toBeUndefined();
  });

  it('pre-renders the first rows when the data refills after the opening ran', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const rows = Array.from({ length: 30 }, (_, i) => ({ id: `a${i}` }));
    const tree = await mount(
      createElement(Flume, { data: rows, renderItem, initialScrollIndex: 20 }),
    );
    await act(async () => {
      tree.update(createElement(Flume, { data: [], renderItem, initialScrollIndex: 20 }));
    });
    const refill = Array.from({ length: 30 }, (_, i) => ({ id: `b${i}` }));
    await act(async () => {
      tree.update(createElement(Flume, { data: refill, renderItem, initialScrollIndex: 20 }));
    });
    const keys = tree.root
      .findAll((node) => String(node.type) === 'FlumeSlotView')
      .map((view) => view.props.itemKey);
    expect(keys).toContain('b0');
    expect(keys).not.toContain('b20');
  });

  it('holds a data change for the mount that carries its pre-rendered cells', async () => {
    const { data } = installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const tree = await mount(createElement(Flume, { data: [item], renderItem }));
    await sendSlots(tree, [rowEntry(-1, 'a', 0)], -1, -1);
    const added = { id: 'n' };
    await act(async () => {
      tree.update(createElement(Flume, { data: [added, item], renderItem }));
    });
    await act(async () => {
      tree.update(createElement(Flume, { data: [item], renderItem }));
    });
    expect(data.map((call) => call.deferred)).toEqual([false, true, false]);
  });

  it('keeps a pre-rendered cell mounted when native registers it', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { infos, renderItem } = recordingCell();
    const tree = await mount(createElement(Flume, { data: [item], renderItem }));
    const [before] = slotViews(tree, -1);
    const rendered = infos.length;
    await sendSlots(tree, [{ ...rowEntry(-1, 'a', -1), bound: false }], -1, -1);
    const [after] = slotViews(tree, -1);
    expect(before).toBeDefined();
    expect(after).toBe(before);
    expect(infos.length).toBe(rendered);
  });
});

describe('Flume host props', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('forwards the host props', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(Flume, {
        data: [item],
        renderCell,
        testID: 'list',
        accessibilityLabel: 'Chats',
        horizontal: true,
      }),
    );
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native.props).toMatchObject({
      testID: 'list',
      accessibilityLabel: 'Chats',
      horizontal: true,
    });
  });

  it('FlumeView gets no stickyHeaderIndices prop', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(Flume, { data: [item], renderCell, stickyHeaderIndices: [0] }),
    );
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native.props).not.toHaveProperty('stickyHeaderIndices');
  });
});

describe('Flume viewability', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('maps viewable keys to items', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const onViewableItemsChanged = vi.fn();
    const tree = await mount(
      createElement(Flume, { data: [item], renderCell, onViewableItemsChanged }),
    );
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    vi.spyOn(Date, 'now').mockReturnValueOnce(1500);
    native.props.onViewableItemsChanged({
      nativeEvent: {
        id: 0,
        viewable: [{ index: 0, key: 'a', isViewable: true }],
        changed: [
          { index: 0, key: 'a', isViewable: true },
          { index: 5, key: 'gone', isViewable: false },
        ],
      },
    });
    expect(onViewableItemsChanged).toHaveBeenCalledWith({
      viewableItems: [{ item, key: 'a', index: 0, isViewable: true, timestamp: 1500 }],
      changed: [{ item, key: 'a', index: 0, isViewable: true, timestamp: 1500 }],
    });
  });

  it('reports the exit of a visible item removed from the data', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const onViewableItemsChanged = vi.fn();
    const removed = { id: 'b' };
    const tree = await mount(
      createElement(Flume, { data: [item, removed], renderCell, onViewableItemsChanged }),
    );
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    native().props.onViewableItemsChanged({
      nativeEvent: {
        id: 0,
        viewable: [
          { index: 0, key: 'a', isViewable: true },
          { index: 1, key: 'b', isViewable: true },
        ],
        changed: [
          { index: 0, key: 'a', isViewable: true },
          { index: 1, key: 'b', isViewable: true },
        ],
      },
    });
    await act(async () => {
      tree.update(createElement(Flume, { data: [item], renderCell, onViewableItemsChanged }));
    });
    native().props.onViewableItemsChanged({
      nativeEvent: {
        id: 0,
        viewable: [{ index: 0, key: 'a', isViewable: true }],
        changed: [{ index: 1, key: 'b', isViewable: false }],
      },
    });
    expect(onViewableItemsChanged).toHaveBeenLastCalledWith({
      viewableItems: [expect.objectContaining({ item, key: 'a', index: 0, isViewable: true })],
      changed: [expect.objectContaining({ item: removed, key: 'b', index: 1, isViewable: false })],
    });
  });

  it('calls the callback of the pair native reports, the latest one', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const calls: string[] = [];
    const list = (name: string, data: object[], both = true) =>
      createElement(Flume, {
        data,
        renderCell,
        onViewableItemsChanged: () => calls.push(`own ${name}`),
        viewabilityConfigCallbackPairs: [
          ...(both
            ? [
                {
                  viewabilityConfig: { itemVisiblePercentThreshold: 50 },
                  onViewableItemsChanged: () => calls.push(`first ${name}`),
                },
              ]
            : []),
          {
            viewabilityConfig: { itemVisiblePercentThreshold: 100 },
            onViewableItemsChanged: ({ changed }) =>
              calls.push(
                `second ${name} ${changed.map((token) => (token.item as { id: string }).id)}`,
              ),
          },
        ],
      });
    const removed = { id: 'b' };
    const tree = await mount(list('before', [item, removed]));
    const send = (id: number, viewable: string[], changed: string[]) =>
      tree.root
        .find((node) => String(node.type) === 'FlumeView')
        .props.onViewableItemsChanged({
          nativeEvent: {
            id,
            viewable: viewable.map((key, index) => ({ index, key, isViewable: true })),
            changed: changed.map((key, index) => ({ index, key, isViewable: false })),
          },
        });
    send(2, ['a', 'b'], ['a', 'b']);
    // Another callback saw less, which takes nothing from what the second one saw.
    send(1, ['a'], ['a']);
    await act(async () => {
      tree.update(list('after', [item]));
    });
    send(2, ['a'], ['b']);
    send(0, ['a'], ['a']);
    send(7, ['a'], ['a']);
    // Without the first pair, the second one keeps its id and the item it saw.
    await act(async () => {
      tree.update(list('alone', [], false));
    });
    send(1, [], ['a']);
    send(2, [], ['a']);
    expect(calls).toEqual([
      'second before a,b',
      'first before',
      'second after b',
      'own after',
      'second alone a',
    ]);
  });
});

describe('Flume edges', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('unwraps the end reached event', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const onEndReached = vi.fn();
    const tree = await mount(createElement(Flume, { data: [item], renderCell, onEndReached }));
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    native.props.onEndReached({ nativeEvent: { distanceFromEnd: 12 } });
    expect(onEndReached).toHaveBeenCalledWith({ distanceFromEnd: 12 });
  });
});

describe('Flume ref', () => {
  const frames: Array<() => void> = [];
  const nextFrame = () => {
    for (const run of frames.splice(0)) run();
  };
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const track = (done: Promise<void> | undefined) => {
    const state = { resolved: false };
    void done?.then(() => {
      state.resolved = true;
    });
    return state;
  };
  const endCommand = (tree: ReactTestRenderer, id: number) =>
    act(() => {
      tree.root
        .find((node) => String(node.type) === 'FlumeView')
        .props.onScrollCommandEnd({ nativeEvent: { id } });
    });

  beforeEach(() => {
    vi.resetModules();
    frames.length = 0;
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
  });

  it('scrollToIndex resolves when native reports its end', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const ref = createRef<FlumeRef>();
    const tree = await mount(createElement(Flume, { ref, data: [item], renderCell }));
    const state = track(ref.current?.scrollToIndex({ index: 0 }));
    await flush();
    expect(state.resolved).toBe(false);
    await endCommand(tree, 1);
    await flush();
    expect(state.resolved).toBe(true);
  });

  it('resolves at once without a native view', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    await act(async () => {
      create(createElement(Flume, { ref, data: [item], renderCell }), {
        createNodeMock: () => null,
      });
    });
    const state = track(ref.current?.scrollToOffset({ offset: 10 }));
    await flush();
    expect(state.resolved).toBe(true);
    expect(Commands.scrollToOffset).not.toHaveBeenCalled();
  });

  it('resolves pending scrolls on unmount', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const ref = createRef<FlumeRef>();
    const tree = await mount(createElement(Flume, { ref, data: [item], renderCell }));
    const state = track(ref.current?.scrollToEnd());
    await act(async () => tree.unmount());
    await flush();
    expect(state.resolved).toBe(true);
  });

  it('sends a command again under a new id after data of the same frame', async () => {
    const host = installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    vi.mocked(Commands.scrollToIndex).mockImplementation((_view, id) => {
      host.log.push(`index ${id}`);
    });
    const ref = createRef<FlumeRef>();
    const tree = await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.scrollToIndex({ index: 1, animated: false });
    await act(async () =>
      tree.update(createElement(Flume, { ref, data: [item, { id: 'b' }], renderCell })),
    );
    expect(host.log.slice(-3)).toEqual(['index 1', 'data [1]', 'index 2']);
    expect(Commands.scrollToIndex).toHaveBeenLastCalledWith(
      expect.anything(),
      2,
      1,
      false,
      0,
      0,
      false,
    );
  });

  it('keeps a scroll sent again pending until its new id ends', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const ref = createRef<FlumeRef>();
    const tree = await mount(createElement(Flume, { ref, data: [item], renderCell }));
    const state = track(ref.current?.scrollToIndex({ index: 1 }));
    await act(async () =>
      tree.update(createElement(Flume, { ref, data: [item, { id: 'b' }], renderCell })),
    );
    await endCommand(tree, 1);
    await flush();
    expect(state.resolved).toBe(false);
    await endCommand(tree, 2);
    await flush();
    expect(state.resolved).toBe(true);
  });

  it('does not send a scroll again once native ended it', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    const tree = await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.scrollToEnd();
    await endCommand(tree, 1);
    await act(async () =>
      tree.update(createElement(Flume, { ref, data: [item, { id: 'b' }], renderCell })),
    );
    expect(Commands.scrollToEnd).toHaveBeenCalledTimes(1);
  });

  it('sends a scroll again when only an older command ended', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    const tree = await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.scrollToOffset({ offset: 10 });
    ref.current?.scrollToEnd();
    await endCommand(tree, 1);
    await act(async () =>
      tree.update(createElement(Flume, { ref, data: [item, { id: 'b' }], renderCell })),
    );
    expect(Commands.scrollToEnd).toHaveBeenCalledTimes(2);
  });

  it('does not send a scroll again once its frame passed', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    const tree = await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.scrollToEnd();
    nextFrame();
    await act(async () =>
      tree.update(createElement(Flume, { ref, data: [item, { id: 'b' }], renderCell })),
    );
    expect(Commands.scrollToEnd).toHaveBeenCalledTimes(1);
  });

  it('does not send a scroll again when native data is unchanged', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    const tree = await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.scrollToOffset({ offset: 10 });
    await act(async () => tree.update(createElement(Flume, { ref, data: [item], renderCell })));
    expect(Commands.scrollToOffset).toHaveBeenCalledTimes(1);
  });

  it('checks an index against the data of the same frame', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ref = createRef<FlumeRef>();
    const tree = await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.scrollToIndex({ index: 1 });
    await act(async () =>
      tree.update(createElement(Flume, { ref, data: [item, { id: 'b' }], renderCell })),
    );
    nextFrame();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('warns about an index past the data once its frame passes', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ref = createRef<FlumeRef>();
    await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.scrollToIndex({ index: 5 });
    expect(warn).not.toHaveBeenCalled();
    nextFrame();
    expect(warn).toHaveBeenCalledWith('[Flume] scrollToIndex: index 5 is out of range for 1 items');
    warn.mockRestore();
  });

  it("scrollToItem scrolls to the item's index", async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    const second = { id: 'b' };
    await mount(createElement(Flume, { ref, data: [item, second], renderCell }));
    ref.current?.scrollToItem({ item: second, viewPosition: 0.5 });
    expect(Commands.scrollToIndex).toHaveBeenCalledWith(
      expect.anything(),
      1,
      1,
      true,
      0.5,
      0,
      false,
    );
  });

  it('scrollToKey follows its row through new data, and resolves at once without it', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    const rows = ['a', 'b', 'c'].map((id) => ({ id }));
    const list = (data: { id: string }[]) => createElement(Flume, { ref, data, renderCell });
    const tree = await mount(list(rows));
    const missing = track(ref.current?.scrollToKey({ key: 'z' }));
    await flush();
    expect(missing.resolved).toBe(true);
    expect(Commands.scrollToIndex).not.toHaveBeenCalled();
    const sent = () => vi.mocked(Commands.scrollToIndex).mock.calls.map((call) => call[2]);
    await act(async () => {
      ref.current?.scrollToKey({ key: 'b', animated: false });
      tree.update(list([{ id: 'new' }, ...rows]));
    });
    expect(sent()).toEqual([1, 2]);
    // Gone, so it goes where it was last.
    await act(async () => {
      ref.current?.scrollToKey({ key: 'c' });
      tree.update(list(rows.slice(0, 2)));
    });
    expect(sent().at(-1)).toBe(3);
  });

  it('tells which row is the first one in view, once for each', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const onFirstVisibleItemChanged = vi.fn();
    const [a, b, c] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const props = (data: { id: string }[]) => ({ data, renderCell, onFirstVisibleItemChanged });
    const tree = await mount(createElement(Flume, props([b, c])));
    const native = () => tree.root.findByType('FlumeView' as never).props;
    expect(native().emitFirstVisible).toBe(true);
    const see = (index: number, key: string) =>
      native().onFirstVisibleChange({ nativeEvent: { index, key } });
    see(0, 'b');
    see(0, 'b');
    expect(onFirstVisibleItemChanged.mock.calls).toEqual([[{ index: 0, item: b, key: 'b' }]]);
    // A row above it is on its way to native, which still counts without it.
    await act(async () => {
      tree.update(createElement(Flume, props([a, b, c])));
    });
    see(1, 'c');
    expect(onFirstVisibleItemChanged).toHaveBeenLastCalledWith({ index: 2, item: c, key: 'c' });
    // The same row by its new index says nothing again, and one that left has no item to give.
    see(2, 'c');
    see(0, 'gone');
    expect(onFirstVisibleItemChanged).toHaveBeenCalledTimes(2);
    await act(async () => {
      tree.update(createElement(Flume, { data: [a], renderCell }));
    });
    expect(native().emitFirstVisible).toBe(false);

    // Added again, it hears of the row that is still the first one.
    const later = vi.fn();
    await act(async () => {
      tree.update(createElement(Flume, props([a, b, c])));
    });
    see(2, 'c');
    await act(async () => {
      tree.update(createElement(Flume, { data: [a, b, c], renderCell }));
    });
    await act(async () => {
      tree.update(
        createElement(Flume, { data: [a, b, c], renderCell, onFirstVisibleItemChanged: later }),
      );
    });
    see(2, 'c');
    expect(later).toHaveBeenCalledExactlyOnceWith({ index: 2, item: c, key: 'c' });
  });

  it('tells where the list is under the names of FlashList and LegendList', async () => {
    const { place } = installHost();
    const { Flume } = await import('../Flume');
    const ref = createRef<FlumeRef>();
    const data = ['a', 'b', 'c'].map((id) => ({ id }));
    await mount(createElement(Flume, { ref, data, renderCell }));
    const list = ref.current as FlumeRef;
    // Before the first layout.
    expect(list.getFirstVisibleIndex()).toBe(-1);
    expect(list.getWindowSize()).toEqual({ width: 0, height: 0 });
    expect(list.getState()).toMatchObject({ data, start: -1, isAtStart: false, isAtEnd: false });
    // Scrolled by 90 in 1,000, in a view of 300 by 200, with the rows from 50 to 950, 180 wide, and rows 1 and 2 in view.
    place.now = [90, 300, 200, 1000, 90, 610, 50, 900, 180, 1, 2, 1];
    expect(list.getLayout(1)).toEqual({ x: 0, y: 60, width: 200, height: 40 });
    expect(list.getLayout(7)).toBeUndefined();
    expect(list.computeVisibleIndices()).toEqual({ startIndex: 1, endIndex: 2 });
    expect(list.getAbsoluteLastScrollOffset()).toBe(90);
    expect(list.getFirstItemOffset()).toBe(50);
    expect(list.getWindowSize()).toEqual({ width: 200, height: 300 });
    expect(list.getChildContainerDimensions()).toEqual({ width: 180, height: 900 });
    expect(list.getLayout(Number.NaN)).toBeUndefined();
    const state = list.getState();
    expect(state).toMatchObject({ data, start: 1, end: 2, scroll: 90, distanceFromEnd: 610 });
    expect(state).toMatchObject({ isAtStart: false, isAtEnd: false });
    expect([state.indexByKey('b'), state.positionByKey('b'), state.sizeAtIndex(1)]).toEqual([
      1, 60, 40,
    ]);
    expect(state.positionByKey('z')).toBeUndefined();
  });

  it('pairs what the list shows with the data it is from while new data is on its way', async () => {
    const { place } = installHost();
    const { Flume } = await import('../Flume');
    const ref = createRef<FlumeRef>();
    const old = ['a', 'b', 'c'].map((id) => ({ id }));
    const tree = await mount(createElement(Flume, { ref, data: old, renderCell }));
    const next = [{ id: 'new' }, ...old];
    await act(async () => {
      tree.update(createElement(Flume, { ref, data: next, renderCell }));
    });
    const list = ref.current as FlumeRef;
    // Sent, and the list still shows the first data.
    place.now = [0, 300, 200, 300, 0, 0, 0, 300, 200, 0, 2, 1];
    place.rows = 1;
    const before = list.getState();
    expect(before.data).toBe(old);
    expect([before.indexByKey('b'), before.indexByKey('new')]).toEqual([1, undefined]);
    // 'b' is row 1 of what native has, and row 2 of the new data.
    expect(before.positionByKey('b')).toBe(60);
    place.now = [0, 300, 200, 300, 0, 0, 0, 300, 200, 0, 2, 2];
    place.rows = 2;
    const after = list.getState();
    expect(after.data).toBe(next);
    expect(after.indexByKey('b')).toBe(2);
    expect(after.positionByKey('a')).toBe(60);
  });

  it('cancelScroll settles the Promise under way and stops native', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    await mount(createElement(Flume, { ref, data: [item], renderCell }));
    const state = track(ref.current?.scrollToOffset({ offset: 100 }));
    await flush();
    expect(state.resolved).toBe(false);
    ref.current?.cancelScroll();
    await flush();
    expect(state.resolved).toBe(true);
    expect(Commands.cancelScroll).toHaveBeenCalledOnce();
  });

  it('scrollToItem resolves at once for an item not in data', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    await mount(createElement(Flume, { ref, data: [item], renderCell }));
    const state = track(ref.current?.scrollToItem({ item: { id: 'a' } }));
    await flush();
    expect(state.resolved).toBe(true);
    expect(Commands.scrollToIndex).not.toHaveBeenCalled();
  });

  it('scrollToItem finds the item in the data on screen while a newer render suspends', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    const first = { id: 'a' };
    const second = { id: 'b' };
    const never = new Promise<void>(() => {});
    const Gate = ({ open }: { open: boolean }) => {
      if (!open) throw never;
      return null;
    };
    const element = (list: { id: string }[], open: boolean) =>
      createElement(
        Suspense,
        { fallback: null },
        createElement(Flume, { ref, data: list, renderCell }),
        createElement(Gate, { open }),
      );
    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = create(element([first, second], true), {
        createNodeMock: () => ({}),
        unstable_isConcurrent: true,
      } as Parameters<typeof create>[1]);
    });
    // React keeps a, b on screen and throws the render of b, a away.
    await act(async () => {
      startTransition(() => {
        tree?.update(element([second, first], false));
      });
    });
    ref.current?.scrollToItem({ item: second });
    expect(Commands.scrollToIndex).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      1,
      true,
      0,
      0,
      false,
    );
  });

  it('scrollToTop scrolls to offset 0', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.scrollToTop({ animated: false });
    expect(Commands.scrollToOffset).toHaveBeenCalledWith(expect.anything(), 1, 0, false);
  });

  it("scrollItemIntoView sends the item's index", async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    const second = { id: 'b' };
    await mount(createElement(Flume, { ref, data: [item, second], renderCell }));
    ref.current?.scrollItemIntoView({ item: second, viewOffset: 8 });
    expect(Commands.scrollIndexIntoView).toHaveBeenCalledWith(expect.anything(), 1, 1, true, 8);
  });

  it('setNativeProps forwards to the native view', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const ref = createRef<FlumeRef>();
    const setNativeProps = vi.fn();
    await act(async () => {
      create(createElement(Flume, { ref, data: [item], renderCell }), {
        createNodeMock: () => ({ setNativeProps }),
      });
    });
    ref.current?.setNativeProps({ scrollEnabled: false });
    expect(setNativeProps).toHaveBeenCalledWith({ scrollEnabled: false });
  });

  it('scrolls to the start for a NaN offset, as ScrollView does', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.scrollToOffset({ offset: Number.NaN, animated: false });
    expect(Commands.scrollToOffset).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.any(Number),
      0,
      false,
    );
    ref.current?.getScrollResponder().scrollTo({ x: Number.NaN, y: Number.NaN });
    expect(Commands.scrollTo).toHaveBeenLastCalledWith(expect.anything(), 0, 0, true);
  });

  it("takes ScrollView's scrollTo(y, x, animated) form", async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.getScrollResponder().scrollTo(400, 20, false);
    expect(Commands.scrollTo).toHaveBeenLastCalledWith(expect.anything(), 20, 400, false);
    ref.current?.getScrollResponder().scrollTo(300);
    expect(Commands.scrollTo).toHaveBeenLastCalledWith(expect.anything(), 0, 300, true);
  });

  it('getScrollResponder().scrollTo sends the scrollTo command', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.getScrollResponder().scrollTo({ y: 400 });
    expect(Commands.scrollTo).toHaveBeenCalledWith(expect.anything(), 0, 400, true);
  });

  it.each(['scrollViewRef', 'refScrollView'] as const)(
    '%s receives the scroll responder',
    async (prop) => {
      installHost();
      const { Flume } = await import('../Flume');
      const ref = createRef<FlumeRef>();
      const scrollRef = createRef<unknown>();
      await mount(createElement(Flume, { ref, data: [item], renderCell, [prop]: scrollRef }));
      expect(scrollRef.current).toBe(ref.current?.getScrollResponder());
    },
  );

  it('getNativeScrollRef returns the host instance', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const ref = createRef<FlumeRef>();
    const host = { setNativeProps: vi.fn() };
    await act(async () => {
      create(createElement(Flume, { ref, data: [item], renderCell }), {
        createNodeMock: () => host,
      });
    });
    expect(ref.current?.getNativeScrollRef()).toBe(host);
  });

  it('the ref has the tag that findNodeHandle looks for', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const ref = createRef<FlumeRef>();
    await act(async () => {
      create(createElement(Flume, { data: [item], renderCell, ref }), {
        createNodeMock: () => ({ __nativeTag: 42 }),
      });
    });
    expect((ref.current as unknown as { __nativeTag: number }).__nativeTag).toBe(42);
  });

  it("getNativeScrollRef returns a view with ScrollView's methods, as FlatList's does", async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    const host = { setNativeProps: vi.fn() };
    await act(async () => {
      create(createElement(Flume, { ref, data: [item], renderCell }), {
        createNodeMock: () => host,
      });
    });
    ref.current?.getNativeScrollRef()?.scrollTo({ y: 400, animated: false });
    expect(Commands.scrollTo).toHaveBeenLastCalledWith(host, 0, 400, false);
    const responder = ref.current?.getScrollResponder();
    expect(responder?.getNativeScrollRef()).toBe(host);
    expect(ref.current?.getNativeScrollRef()?.getScrollResponder()).toBe(responder);
  });

  it('flashScrollIndicators sends its command', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.flashScrollIndicators();
    expect(Commands.flashScrollIndicators).toHaveBeenCalledWith(expect.anything());
  });

  it('recordInteraction sends its command', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.recordInteraction();
    expect(Commands.recordInteraction).toHaveBeenCalledWith(expect.anything());
  });

  it('sends the commands with FlatList defaults and a growing id', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const ref = createRef<FlumeRef>();
    await mount(createElement(Flume, { ref, data: [item], renderCell }));
    ref.current?.scrollToIndex({ index: 0 });
    ref.current?.scrollToOffset({ offset: 20, animated: false });
    ref.current?.scrollToEnd();
    expect(Commands.scrollToIndex).toHaveBeenCalledWith(expect.anything(), 1, 0, true, 0, 0, false);
    expect(Commands.scrollToOffset).toHaveBeenCalledWith(expect.anything(), 2, 20, false);
    expect(Commands.scrollToEnd).toHaveBeenCalledWith(expect.anything(), 3, true);
  });
});

describe('Flume keyboard events', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it.each([
    ['onKeyboardWillShow', 'keyboardWillShow'],
    ['onKeyboardWillHide', 'keyboardWillHide'],
    ['onKeyboardDidShow', 'keyboardDidShow'],
    ['onKeyboardDidHide', 'keyboardDidHide'],
  ] as const)('calls %s from the Keyboard event', async (prop, name) => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Keyboard } = await import('react-native');
    const handler = vi.fn();
    await mount(createElement(Flume, { data: [item], renderCell, [prop]: handler }));
    const calls = vi.mocked(Keyboard.addListener).mock.calls;
    expect(calls.map((call) => call[0])).toEqual([name]);
    const event = { endCoordinates: { screenY: 300, height: 320 } };
    (calls[0] as unknown as [string, (event: unknown) => void])[1](event);
    expect(handler).toHaveBeenCalledWith(event);
  });

  it('subscribes to no keyboard event without a handler', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Keyboard } = await import('react-native');
    await mount(createElement(Flume, { data: [item], renderCell }));
    expect(Keyboard.addListener).not.toHaveBeenCalled();
  });

  it('calls the keyboard handler on screen while a newer render suspends', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Keyboard } = await import('react-native');
    const shown = vi.fn();
    const thrownAway = vi.fn();
    const never = new Promise<void>(() => {});
    const Gate = ({ open }: { open: boolean }) => {
      if (!open) throw never;
      return null;
    };
    const element = (handler: () => void, open: boolean) =>
      createElement(
        Suspense,
        { fallback: null },
        createElement(Flume, { data: [item], renderCell, onKeyboardDidShow: handler }),
        createElement(Gate, { open }),
      );
    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = create(element(shown, true), {
        createNodeMock: () => ({}),
        unstable_isConcurrent: true,
      } as Parameters<typeof create>[1]);
    });
    await act(async () => {
      startTransition(() => {
        tree?.update(element(thrownAway, false));
      });
    });
    const calls = vi.mocked(Keyboard.addListener).mock.calls;
    (calls[0] as unknown as [string, (event: unknown) => void])[1]({});
    expect(shown).toHaveBeenCalledTimes(1);
    expect(thrownAway).not.toHaveBeenCalled();
  });

  it('removes the keyboard subscription on unmount', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Keyboard } = await import('react-native');
    const tree = await mount(
      createElement(Flume, { data: [item], renderCell, onKeyboardDidShow: () => {} }),
    );
    const subscription = vi.mocked(Keyboard.addListener).mock.results[0]?.value as {
      remove: () => void;
    };
    await act(async () => tree.unmount());
    expect(subscription.remove).toHaveBeenCalled();
  });
});

describe('Flume stats', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const statsLines = (log: { mock: { calls: unknown[][] } }) =>
    log.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith('FlumeStats'));

  it('logs one setData line while stats are on', async () => {
    installHost();
    const { unstable_setFlumeStats } = await import('../stats');
    const { Flume } = await import('../Flume');
    unstable_setFlumeStats(true);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await mount(createElement(Flume, { data: items, renderCell }));
    const lines = statsLines(log);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^FlumeStats setData keys=3 items=3 diff=\d+\.\d{2} host=\d+\.\d{2}$/);
  });

  it('logs nothing while stats are off', async () => {
    installHost();
    const { unstable_setFlumeStats } = await import('../stats');
    const { Flume } = await import('../Flume');
    unstable_setFlumeStats(false);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await mount(createElement(Flume, { data: items, renderCell }));
    expect(statsLines(log)).toHaveLength(0);
  });

  it('logs no line for a commit whose diff ran before stats were on', async () => {
    installHost();
    const { unstable_setFlumeStats } = await import('../stats');
    const { Flume } = await import('../Flume');
    unstable_setFlumeStats(false);
    // A sibling rendered after the list switches stats on before the list's layout effect runs.
    function StatsOn() {
      useState(() => {
        unstable_setFlumeStats(true);
        return null;
      });
      return null;
    }
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await mount(
      createElement(
        Fragment,
        null,
        createElement(Flume, { data: items, renderCell }),
        createElement(StatsOn),
      ),
    );
    expect(statsLines(log)).toHaveLength(0);
    unstable_setFlumeStats(false);
  });
});

describe('Flume native calls', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('calls setData once when only the extractor functions change', async () => {
    const { data } = installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const list = [item, { id: 'b' }];
    const props = () => ({
      data: list,
      renderItem,
      keyExtractor: (entry: unknown) => (entry as { id: string }).id,
      getItemType: () => 'row',
    });
    const tree = await mount(createElement(Flume, props()));
    await act(async () => {
      tree.update(createElement(Flume, props()));
    });
    expect(data).toHaveLength(1);
  });

  it('keeps the rows when a new render brings the same cell in a new function', async () => {
    const { cells, data } = installHost();
    const { Flume } = await import('../Flume');
    const rows = [item];
    const inline = (selected: string) =>
      Object.assign(() => ({ type: 'view' }) as never, {
        __workletHash: 7,
        __closure: { selected, style: { height: 40 } },
      });
    const list = (selected: string) =>
      createElement(Flume, { data: rows, renderCell: inline(selected) });
    const tree = await mount(list('a'));
    const update = (selected: string) => act(async () => tree.update(list(selected)));
    await update('a');
    expect(cells).toHaveLength(1);
    expect(data).toHaveLength(1);
    await update('b');
    expect(cells).toHaveLength(2);
  });

  it('sends the lengths the app knows with the data, and again only when they change', async () => {
    const { lengths, data } = installHost();
    const { Flume } = await import('../Flume');
    const rows = [item, { ...item, id: 'second' }];
    const list = (tall: number) =>
      createElement(Flume, {
        data: rows,
        renderItem: () => null,
        // Inline, so it is another function in every render.
        getFixedItemSize: (_: unknown, index: number) => (index === 0 ? tall : undefined),
      });
    const tree = await mount(list(40));
    expect(lengths).toEqual([[40, -1]]);
    const update = (tall: number) => act(async () => tree.update(list(tall)));
    await update(40);
    expect(lengths).toHaveLength(1);
    await update(60);
    expect(lengths).toEqual([
      [40, -1],
      [60, -1],
    ]);
    expect(data).toHaveLength(1);
  });

  it('asks an inline getItemLayout for a few rows only while the data stays', async () => {
    const { lengths } = installHost();
    const { Flume } = await import('../Flume');
    const data = Array.from({ length: 100 }, (_, index) => ({ ...item, id: `r${index}` }));
    let asked = 0;
    const list = (tall: number) =>
      createElement(Flume, {
        data,
        renderItem: () => null,
        getItemLayout: (_: unknown, index: number) => {
          asked++;
          return {
            length: index === 0 ? tall : 40,
            offset: index && tall + (index - 1) * 40,
            index,
          };
        },
      });
    const tree = await mount(list(90));
    expect(lengths.at(-1)?.slice(0, 3)).toEqual([90, 40, 40]);
    asked = 0;
    await act(async () => tree.update(list(90)));
    expect(asked).toBeLessThan(20);
    expect(lengths).toHaveLength(1);
    await act(async () => tree.update(list(120)));
    expect(lengths.at(-1)?.slice(0, 3)).toEqual([120, 40, 40]);
  });

  it('takes false for no function, as FlatList does', async () => {
    const { lengths } = installHost();
    const { Flume } = await import('../Flume');
    const props = { getItemLayout: false, getFixedItemSize: false } as object;
    await mount(createElement(Flume, { data: [item], renderItem: () => null, ...props }));
    expect(lengths).toEqual([[]]);
  });

  it('sends the item alone when one row changed, and the whole data when a row came', async () => {
    const { data } = installHost();
    const { Flume } = await import('../Flume');
    const rows = Array.from({ length: 5 }, (_, n) => ({ id: `k${n}`, text: 'a' }));
    const list = (now: typeof rows) =>
      createElement(Flume, { data: now, renderCell, stickyHeaderIndices: [2] });
    const tree = await mount(list(rows));
    const grown = rows.with(4, { id: 'k4', text: 'ab' });
    await act(async () => tree.update(list(grown)));
    expect(data.at(-1)).toMatchObject({
      changedIndices: [4],
      changedKeys: ['k4'],
      changedItems: [{ id: 'k4', text: 'ab' }],
      sticky: [2],
    });
    await act(async () => tree.update(list([...grown, { id: 'k5', text: 'a' }])));
    expect(data.at(-1)?.changedIndices).toEqual([5]);
    expect(data.at(-1)?.changedKeys).toBeUndefined();
    expect(data).toHaveLength(3);
  });

  it('setData carries the normalized sticky indices', async () => {
    const { data } = installHost();
    const { Flume } = await import('../Flume');
    const list = Array.from({ length: 10 }, (_, n) => ({ id: `k${n}` }));
    await mount(
      createElement(Flume, { data: list, renderCell, stickyHeaderIndices: [8, 0, 4, 4, -1] }),
    );
    expect(data.at(-1)?.sticky).toEqual([0, 4, 8]);
  });

  it('gives a row the columns overrideItemLayout sets, and native the same ones with the data', async () => {
    type Id = { id: string };
    const host = installHost();
    const { Flume } = await import('../Flume');
    const renderItem = () => null;
    const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id })) as [Id, Id, Id];
    const list = (wide: string) =>
      createElement(Flume, {
        data: [a, b, c],
        renderItem,
        numColumns: 3,
        columnWrapperStyle: { columnGap: 6 },
        extraData: wide,
        overrideItemLayout: (layout: { span?: number }, item: unknown) => {
          if ((item as Id).id === wide) layout.span = 2;
        },
      });
    const tree = await mount(list('b'));
    expect(host.wide).toEqual([[1, 2]]);
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1)], 96, 0, 300);
    expect(slotViews(tree, 1)[0]?.props.style.width).toBe(96);
    expect(slotViews(tree, 2)[0]?.props.style.width).toBe(198);
    await act(async () => {
      tree.update(list('a'));
    });
    expect(host.wide).toEqual([
      [1, 2],
      [0, 2],
    ]);
    expect(slotViews(tree, 2)[0]?.props.style.width).toBe(96);
  });

  it('a sticky-only change calls setStickyHeaderIndices once', async () => {
    const { data, stickies } = installHost();
    const { Flume } = await import('../Flume');
    const list = [item, { id: 'b' }, { id: 'c' }];
    const tree = await mount(
      createElement(Flume, { data: list, renderCell, stickyHeaderIndices: [0] }),
    );
    await act(async () => {
      tree.update(createElement(Flume, { data: list, renderCell, stickyHeaderIndices: [2] }));
    });
    expect(data).toHaveLength(1);
    expect(stickies).toEqual([{ storeId: data[0]?.storeId, sticky: [2] }]);
    await act(async () => {
      tree.update(createElement(Flume, { data: list, renderCell, stickyHeaderIndices: [2] }));
    });
    expect(data).toHaveLength(1);
    expect(stickies).toHaveLength(1);
  });

  it('skips setData when React items change but keys and types do not', async () => {
    const { data } = installHost();
    const { Flume } = await import('../Flume');
    const { infos, renderItem } = recordingCell();
    const tree = await mount(createElement(Flume, { data: [item], renderItem }));
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    const next = { id: 'a' };
    await act(async () => {
      tree.update(createElement(Flume, { data: [next], renderItem }));
    });
    expect(data).toHaveLength(1);
    expect(infos.at(-1)?.item).toBe(next);
  });
});

describe('Flume types for native', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('sends each type once with an index per key', async () => {
    const { data } = installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = recordingCell();
    const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const getItemType = (_entry: unknown, index: number) => (index === 1 ? 'voice' : 'text');
    await mount(createElement(Flume, { data: list, renderItem, getItemType }));
    expect(data[0]?.typeTable).toEqual(['text', 'voice']);
    expect(data[0]?.typeIds).toEqual([0, 1, 0]);
  });
});

describe('Flume refresh', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('stops the native spinner when onRefresh leaves refreshing false', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const tree = await mount(
      createElement(Flume, { data: [item], renderCell, refreshing: false, onRefresh: () => {} }),
    );
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    await act(async () => {
      native.props.onRefresh();
    });
    expect(Commands.setNativeRefreshing).toHaveBeenCalledWith(expect.anything(), false);
  });

  it('drives refresh from a RefreshControl element', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    const fromElement = vi.fn();
    const fromProp = vi.fn();
    const control = (refreshing: boolean) =>
      createElement(RefreshControlStub, { refreshing, onRefresh: fromElement });
    const tree = await mount(
      createElement(Flume, {
        data: [item],
        renderCell,
        onRefresh: fromProp,
        refreshControl: control(true),
      }),
    );
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    expect(native().props).toMatchObject({ refreshEnabled: true, refreshing: true });
    await act(async () => {
      tree.update(
        createElement(Flume, {
          data: [item],
          renderCell,
          onRefresh: fromProp,
          refreshControl: control(false),
        }),
      );
    });
    expect(native().props.refreshing).toBe(false);
    await act(async () => {
      native().props.onRefresh();
    });
    expect(fromElement).toHaveBeenCalledTimes(1);
    expect(fromProp).not.toHaveBeenCalled();
    expect(Commands.setNativeRefreshing).toHaveBeenCalledWith(expect.anything(), false);
  });

  it('sends nothing when onRefresh sets refreshing', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Commands } = await import('../specs/FlumeViewNativeComponent');
    function Refreshing() {
      const [refreshing, setRefreshing] = useState(false);
      return createElement(Flume, {
        data: [item],
        renderCell,
        refreshing,
        onRefresh: () => setRefreshing(true),
      });
    }
    const tree = await mount(createElement(Refreshing));
    const native = tree.root.find((node) => String(node.type) === 'FlumeView');
    await act(async () => {
      native.props.onRefresh();
    });
    expect(Commands.setNativeRefreshing).not.toHaveBeenCalled();
  });
});

describe('Flume component styles', () => {
  const Header = () => createElement('HeaderNode');
  const Footer = () => createElement('FooterNode');
  const Empty = () => createElement('EmptyNode');
  const entry = (slot: number, kind: number, key: string): Entry => ({
    slot,
    kind,
    key,
    index: -1,
    bound: true,
    minMain: 0,
    placeWidth: 0,
    placeHeight: 0,
  });
  const slotOf = (tree: ReactTestRenderer, kind: number) =>
    tree.root.findAll((node) => String(node.type) === 'FlumeSlotView' && node.props.kind === kind);

  it('wraps the header, footer and empty rows in a View with their style', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const style = { padding: 8 };
    const tree = await mount(
      createElement(Flume, {
        data: [],
        renderItem: () => null,
        ListHeaderComponent: Header,
        ListFooterComponent: Footer,
        ListEmptyComponent: Empty,
        ListHeaderComponentStyle: style,
        ListFooterComponentStyle: style,
        ListEmptyComponentStyle: style,
      }),
    );
    await sendSlots(tree, [entry(1, 1, 'header'), entry(2, 2, 'footer'), entry(3, 3, 'empty')]);
    for (const [kind, component] of [
      [1, Header],
      [2, Footer],
      [3, Empty],
    ] as const) {
      const slots = slotOf(tree, kind);
      expect(slots.length).toBeGreaterThan(0);
      for (const slot of slots) {
        const [wrapper] = slot.children as ReactTestInstance[];
        expect(String(wrapper?.type)).toBe('View');
        expect(wrapper?.props.style).toBe(style);
        expect(wrapper?.findAllByType(component)).toHaveLength(1);
      }
    }
  });

  it('adds no wrapper without a style', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(Flume, {
        data: [],
        renderItem: () => null,
        ListHeaderComponent: Header,
        ListEmptyComponent: Empty,
      }),
    );
    await sendSlots(tree, [entry(1, 1, 'header'), entry(3, 3, 'empty')]);
    for (const [kind, component] of [
      [1, Header],
      [3, Empty],
    ] as const) {
      const slots = slotOf(tree, kind);
      expect(slots.length).toBeGreaterThan(0);
      for (const slot of slots) {
        const [child] = slot.children as ReactTestInstance[];
        expect(child?.type).toBe(component);
      }
    }
  });
});

describe('Flume item separators', () => {
  const a = { id: 'a' };
  const b = { id: 'b' };
  const c = { id: 'c' };
  type SepProps = { leadingItem: unknown; trailingItem: unknown; highlighted: boolean };
  function separatorSpy() {
    const props: SepProps[] = [];
    const Sep = (p: SepProps) => {
      props.push(p);
      return createElement('Sep');
    };
    return { props, Sep };
  }
  function countingCell() {
    const calls = new Map<string, number>();
    const renderItem = (info: CellInfo<unknown>) => {
      const id = (info.item as { id: string }).id;
      calls.set(id, (calls.get(id) ?? 0) + 1);
      return createElement('Row', { id });
    };
    return { calls, renderItem };
  }
  const slotsOfKey = (tree: ReactTestRenderer, key: string, kind = 0) =>
    tree.root.findAll(
      (node) =>
        String(node.type) === 'FlumeSlotView' &&
        node.props.itemKey === key &&
        node.props.kind === kind,
    );
  const nameOf = (node: ReactTestInstance): string =>
    typeof node.type === 'string' ? node.type : (node.type as { name: string }).name;
  // The separator renders inside the slot's SeparatorCell, which holds its highlight state.
  const childTypes = (slot: ReactTestInstance) =>
    (slot.children as ReactTestInstance[]).map((child) => {
      const [inner] = child.children as ReactTestInstance[];
      return nameOf(child) === 'SeparatorCell' && inner !== undefined
        ? nameOf(inner)
        : nameOf(child);
    });
  function expectSeparated(tree: ReactTestRenderer, key: string, separated: boolean) {
    const slots = slotsOfKey(tree, key);
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots)
      expect(childTypes(slot)).toEqual(separated ? ['Row', 'Sep'] : ['Row']);
  }

  it('renders the separator after every row but the last', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { props, Sep } = separatorSpy();
    const { renderItem } = countingCell();
    const tree = await mount(
      createElement(Flume, { data: [a, b, c], renderItem, ItemSeparatorComponent: Sep }),
    );
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1), rowEntry(3, 'c', 2)]);
    expectSeparated(tree, 'a', true);
    expectSeparated(tree, 'b', true);
    expectSeparated(tree, 'c', false);
    expect(props).toContainEqual({ leadingItem: a, trailingItem: b, highlighted: false });
    expect(props).toContainEqual({ leadingItem: b, trailingItem: c, highlighted: false });
  });

  it('draws the React separator on a key that turns from a worklet row into a React row', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Sep } = separatorSpy();
    const { renderItem } = countingCell();
    const typed = (kind: string) => [
      { ...a, kind },
      { ...b, kind: 'w' },
    ];
    const props = (kind: string) => ({
      data: typed(kind),
      getItemType: (item: unknown) => (item as { kind: string }).kind,
      renderCell,
      renderSeparatorCell: () => ({ type: 'view' as const }),
      reactCells: { r: renderItem },
      ItemSeparatorComponent: Sep,
    });
    const tree = await mount(createElement(Flume, props('w')));
    expect(slotsOfKey(tree, 'a')).toHaveLength(0);
    await act(async () => {
      tree.update(createElement(Flume, props('r')));
    });
    await sendSlots(tree, [rowEntry(1, 'a', 0)]);
    expectSeparated(tree, 'a', true);
  });

  it('re-renders only the old last row on an append', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { props, Sep } = separatorSpy();
    const { calls, renderItem } = countingCell();
    const tree = await mount(
      createElement(Flume, { data: [a, b], renderItem, ItemSeparatorComponent: Sep }),
    );
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1)]);
    calls.clear();
    props.length = 0;
    await act(async () => {
      tree.update(
        createElement(Flume, { data: [a, b, c], renderItem, ItemSeparatorComponent: Sep }),
      );
    });
    expect(calls.get('a')).toBeUndefined();
    expect(calls.get('b')).toBeUndefined();
    expect(props.length).toBeGreaterThan(0);
    expect(props.every((p) => p.leadingItem === b && p.trailingItem === c)).toBe(true);
    expectSeparated(tree, 'b', true);
  });

  it('re-renders the new last row when the last row is deleted', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Sep } = separatorSpy();
    const { calls, renderItem } = countingCell();
    const tree = await mount(
      createElement(Flume, { data: [a, b, c], renderItem, ItemSeparatorComponent: Sep }),
    );
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1), rowEntry(3, 'c', 2)]);
    calls.clear();
    await act(async () => {
      tree.update(createElement(Flume, { data: [a, b], renderItem, ItemSeparatorComponent: Sep }));
    });
    expect(calls.get('a')).toBeUndefined();
    expect(calls.get('b')).toBeUndefined();
    expectSeparated(tree, 'b', false);
    // c left the data and still has its slot: it keeps what it showed.
    for (const slot of slotsOfKey(tree, 'c')) expect(childTypes(slot)).toEqual(['Row']);
  });

  it('keeps a leaving row separated as it last committed', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Sep } = separatorSpy();
    const { renderItem } = countingCell();
    const tree = await mount(
      createElement(Flume, { data: [a, b, c], renderItem, ItemSeparatorComponent: Sep }),
    );
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1), rowEntry(3, 'c', 2)]);
    await act(async () => {
      tree.update(createElement(Flume, { data: [a, c], renderItem, ItemSeparatorComponent: Sep }));
    });
    expectSeparated(tree, 'b', true);
  });

  it('keeps a row mounted when ItemSeparatorComponent comes and goes', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Sep } = separatorSpy();
    const mounts = new Map<string, number>();
    const Row = ({ id }: { id: string }) => {
      useEffect(() => {
        mounts.set(id, (mounts.get(id) ?? 0) + 1);
      }, [id]);
      return createElement('Row', { id });
    };
    const renderItem = (info: CellInfo<unknown>) =>
      createElement(Row, { id: (info.item as { id: string }).id });
    const tree = await mount(createElement(Flume, { data: [a, b], renderItem }));
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1)]);
    const mounted = mounts.get('a');
    await act(async () => {
      tree.update(createElement(Flume, { data: [a, b], renderItem, ItemSeparatorComponent: Sep }));
    });
    await act(async () => {
      tree.update(createElement(Flume, { data: [a, b], renderItem }));
    });
    expect(mounts.get('a')).toBe(mounted);
  });

  it('renders a leaving row with the index it last committed', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const x = { id: 'x' };
    const seen: { id: string; index: number }[] = [];
    const renderItem = (info: CellInfo<unknown>) => {
      const id = (info.item as { id: string }).id;
      seen.push({ id, index: info.index });
      return createElement('Row', { id });
    };
    const tree = await mount(createElement(Flume, { data: [a, b, c], renderItem }));
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1), rowEntry(3, 'c', 2)]);
    // Native still lists b at 1 while the data has moved it to 2.
    await act(async () => {
      tree.update(createElement(Flume, { data: [x, a, b, c], renderItem }));
    });
    seen.length = 0;
    await act(async () => {
      tree.update(createElement(Flume, { data: [x, a, c], renderItem }));
    });
    expect(seen.filter((call) => call.id === 'b').map((call) => call.index)).toEqual([]);
  });

  it('draws one separator per grid item and none in the last grid row', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Sep } = separatorSpy();
    const { renderItem } = countingCell();
    const data = Array.from({ length: 10 }, (_, i) => ({ id: `i${i}` }));
    const element = (numColumns: number) =>
      createElement(Flume, { data, renderItem, numColumns, ItemSeparatorComponent: Sep });
    const tree = await mount(element(3));
    await sendSlots(
      tree,
      data.map((item, i) => rowEntry(i + 1, item.id, i)),
      100,
      0,
      300,
    );
    for (let i = 0; i < 10; i++) expectSeparated(tree, `i${i}`, i < 9);
    await act(async () => {
      tree.update(element(2));
    });
    for (let i = 0; i < 10; i++) expectSeparated(tree, `i${i}`, i < 8);
  });

  it('renders the separator before the row when inverted', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Sep } = separatorSpy();
    const { renderItem } = countingCell();
    const tree = await mount(
      createElement(Flume, {
        data: [a, b],
        renderItem,
        inverted: true,
        ItemSeparatorComponent: Sep,
      }),
    );
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1)]);
    for (const slot of slotsOfKey(tree, 'a')) expect(childTypes(slot)).toEqual(['Sep', 'Row']);
    for (const slot of slotsOfKey(tree, 'b')) expect(childTypes(slot)).toEqual(['Row']);
  });

  it('puts the row and its separator side by side when horizontal', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Sep } = separatorSpy();
    const { renderItem } = countingCell();
    const tree = await mount(
      createElement(Flume, {
        data: [a, b],
        renderItem,
        horizontal: true,
        ItemSeparatorComponent: Sep,
      }),
    );
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1)]);
    for (const [key, inside] of [
      ['a', ['Row', 'Sep']],
      ['b', ['Row']],
    ] as const) {
      for (const slot of slotsOfKey(tree, key)) {
        const [wrapper] = slot.children as ReactTestInstance[];
        expect(String(wrapper?.type)).toBe('View');
        expect(wrapper?.props.style).toEqual({ flexDirection: 'row', alignSelf: 'flex-start' });
        expect(childTypes(wrapper as ReactTestInstance)).toEqual(inside);
      }
    }
  });

  it('renders the separator on a sticky copy', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Sep } = separatorSpy();
    const { renderItem } = countingCell();
    const tree = await mount(
      createElement(Flume, { data: [a, b], renderItem, ItemSeparatorComponent: Sep }),
    );
    await sendSlots(tree, [{ ...rowEntry(7, 'a', 0), kind: 4 }]);
    const sticky = slotsOfKey(tree, 'a', 4);
    expect(sticky).toHaveLength(1);
    expect(childTypes(sticky[0] as ReactTestInstance)).toEqual(['Row', 'Sep']);
  });

  it('draws no separator next to the header and footer', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Sep } = separatorSpy();
    const { renderItem } = countingCell();
    const Header = () => createElement('HeaderNode');
    const tree = await mount(
      createElement(Flume, {
        data: [a],
        renderItem,
        ItemSeparatorComponent: Sep,
        ListHeaderComponent: Header,
        ListFooterComponent: Header,
      }),
    );
    await sendSlots(tree, [
      { ...rowEntry(1, 'header', -1), kind: 1 },
      rowEntry(2, 'a', 0),
      { ...rowEntry(3, 'footer', -1), kind: 2 },
    ]);
    expect(tree.root.findAllByType(Sep)).toHaveLength(0);
  });

  it('reads the columns from the data index of the key', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { renderItem } = countingCell();
    const tree = await mount(
      createElement(Flume, {
        data: [a, b, c],
        renderItem,
        numColumns: 2,
        stickyHeaderIndices: [1],
      }),
    );
    // Native's entry for b still carries index 0 from before a data change.
    await sendSlots(tree, [rowEntry(1, 'a', 1), rowEntry(2, 'b', 0)], 150, 0, 300);
    for (const slot of slotsOfKey(tree, 'b'))
      expect(slot.props.style).toEqual({ position: 'absolute', left: 0, right: 0 });
    for (const slot of slotsOfKey(tree, 'a'))
      expect(slot.props.style).toEqual({ position: 'absolute', width: 150 });
  });
});

describe('Flume separators in the info', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  type SepProps = { leadingItem: { id: string }; highlighted: boolean; color?: string };
  function setup() {
    const seen: SepProps[] = [];
    const Sep = (p: SepProps) => {
      seen.push(p);
      return createElement('Sep');
    };
    const infos = new Map<string, CellInfo<{ id: string }>[]>();
    const renderItem = (info: CellInfo<{ id: string }>) => {
      infos.set(info.item.id, [...(infos.get(info.item.id) ?? []), info]);
      return createElement('Row');
    };
    const latest = (id: string) => seen.filter((p) => p.leadingItem.id === id).at(-1);
    const separatorsOf = (id: string) => infos.get(id)?.at(-1)?.separators;
    return { Sep, renderItem, infos, latest, separatorsOf };
  }
  async function mountRows(Sep: unknown, renderItem: unknown, data = rows, extraData?: unknown) {
    const { Flume } = await import('../Flume');
    const element = (list: typeof rows, extra?: unknown) =>
      createElement(Flume, {
        data: list,
        renderItem: renderItem as (info: CellInfo<unknown>) => ReturnType<typeof createElement>,
        ItemSeparatorComponent: Sep as unknown as () => ReturnType<typeof createElement>,
        extraData: extra,
      });
    const tree = await mount(element(data, extraData));
    await sendSlots(
      tree,
      data.map((row, i) => rowEntry(i + 1, row.id, i)),
    );
    return { tree, element };
  }

  it('highlights the separators of the row and the row before it', async () => {
    installHost();
    const { Sep, renderItem, latest, separatorsOf } = setup();
    await mountRows(Sep, renderItem);
    await act(async () => {
      separatorsOf('d')?.highlight();
    });
    expect(latest('c')?.highlighted).toBe(true);
    expect(latest('d')?.highlighted).toBe(true);
    for (const id of ['a', 'b']) expect(latest(id)?.highlighted).toBe(false);
    await act(async () => {
      separatorsOf('d')?.unhighlight();
    });
    expect(latest('c')?.highlighted).toBe(false);
    expect(latest('d')?.highlighted).toBe(false);
  });

  it('merges updateProps into the leading or trailing separator', async () => {
    installHost();
    const { Sep, renderItem, latest, separatorsOf } = setup();
    await mountRows(Sep, renderItem);
    await act(async () => {
      separatorsOf('c')?.updateProps('leading', { color: 'red' });
      separatorsOf('c')?.updateProps('trailing', { color: 'blue' });
    });
    expect(latest('b')?.color).toBe('red');
    expect(latest('c')?.color).toBe('blue');
    expect(latest('a')?.color).toBeUndefined();
  });

  it('routes a separator call by the rows on screen while a newer render suspends', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const { Sep, renderItem, latest, separatorsOf } = setup();
    const never = new Promise<void>(() => {});
    // Suspends the transition from outside the list, so React throws away the list's render too.
    const Gate = ({ open }: { open: boolean }) => {
      if (!open) throw never;
      return null;
    };
    const element = (list: { id: string }[], open: boolean) =>
      createElement(
        Suspense,
        { fallback: null },
        createElement(Flume, {
          data: list,
          renderItem: renderItem as (info: CellInfo<unknown>) => ReturnType<typeof createElement>,
          ItemSeparatorComponent: Sep as unknown as () => ReturnType<typeof createElement>,
        }),
        createElement(Gate, { open }),
      );
    const shown = rows.slice(0, 3);
    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = create(element(shown, true), {
        createNodeMock: () => ({}),
        unstable_isConcurrent: true,
      } as Parameters<typeof create>[1]);
    });
    await sendSlots(
      tree as ReactTestRenderer,
      shown.map((row, i) => rowEntry(i + 1, row.id, i)),
    );
    // React keeps a, b, c on screen and throws the render of a, c, b away.
    await act(async () => {
      startTransition(() => {
        tree?.update(element([{ id: 'a' }, { id: 'c' }, { id: 'b' }], false));
      });
    });
    await act(async () => {
      separatorsOf('c')?.highlight();
    });
    expect(latest('b')?.highlighted).toBe(true);
    expect(latest('a')?.highlighted).toBe(false);
  });
  it('keeps one separators object per row across renders', async () => {
    installHost();
    const { Sep, renderItem, infos } = setup();
    const { tree, element } = await mountRows(Sep, renderItem);
    // Native registered every pre-rendered slot, so each key has one slot from here on.
    await sendSlots(
      tree,
      rows.map((row, i) => rowEntry(i + 1, row.id, i)),
      -1,
      -100,
    );
    infos.clear();
    for (const extra of [1, 2]) {
      await act(async () => {
        tree.update(element(rows, extra));
      });
    }
    const seen = infos.get('b') ?? [];
    expect(seen.length).toBe(2);
    expect(seen[0]?.separators).toBeDefined();
    expect(new Set(seen.map((info) => info.separators)).size).toBe(1);
  });

  it('leaves the new row before unhighlighted when the highlighted row before is deleted', async () => {
    installHost();
    const { Sep, renderItem, latest, separatorsOf } = setup();
    const { tree, element } = await mountRows(Sep, renderItem);
    await act(async () => {
      separatorsOf('d')?.highlight();
    });
    await act(async () => {
      tree.update(element(rows.filter((row) => row.id !== 'c')));
    });
    expect(latest('b')?.highlighted).toBe(false);
    await act(async () => {
      separatorsOf('d')?.unhighlight();
    });
    expect(latest('b')?.highlighted).toBe(false);
    expect(latest('d')?.highlighted).toBe(false);
  });
});

describe('Flume ListItemComponent and CellRendererComponent', () => {
  const a = { id: 'a' };
  const b = { id: 'b' };
  const Sep = () => createElement('Sep');
  const keyed = (tree: ReactTestRenderer, key: string) =>
    tree.root.findAll(
      (node) => String(node.type) === 'FlumeSlotView' && node.props.itemKey === key,
    );

  it('renders ListItemComponent with the info in place of renderItem', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const got: CellInfo<unknown>[] = [];
    const Item = (info: CellInfo<unknown>) => {
      got.push(info);
      return createElement('ItemNode');
    };
    const renderItem = vi.fn(() => createElement('Row'));
    const tree = await mount(
      createElement(Flume, { data: [a, b], renderItem, ListItemComponent: Item }),
    );
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1)]);
    expect(renderItem).not.toHaveBeenCalled();
    expect(
      got.some((info) => info.item === a && info.index === 0 && info.separators !== undefined),
    ).toBe(true);
    expect(tree.root.findAll((node) => String(node.type) === 'ItemNode').length).toBeGreaterThan(0);
    expect(warn.mock.calls.filter(([m]) => String(m).includes('ListItemComponent'))).toHaveLength(
      1,
    );
    warn.mockRestore();
  });

  it('keeps every slot memoized while ListItemComponent stays the same', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    let renders = 0;
    const Item = () => {
      renders++;
      return createElement('ItemNode');
    };
    const data = [a, b];
    const tree = await mount(createElement(Flume, { data, ListItemComponent: Item }));
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1)]);
    const before = renders;
    expect(before).toBeGreaterThan(0);
    await act(async () => {
      tree.update(createElement(Flume, { data, ListItemComponent: Item }));
    });
    expect(renders).toBe(before);
  });

  it('wraps the row and its separator in CellRendererComponent', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const got: Record<string, unknown>[] = [];
    const Cell = (props: {
      cellKey: string;
      index: number;
      item: unknown;
      style?: unknown;
      children?: ReactNode;
    }) => {
      got.push({
        cellKey: props.cellKey,
        index: props.index,
        item: props.item,
        style: props.style,
      });
      return createElement('CellNode', null, props.children);
    };
    const element = (horizontal: boolean) =>
      createElement(Flume, {
        data: [a, b],
        renderItem: () => createElement('Row'),
        ItemSeparatorComponent: Sep,
        CellRendererComponent: Cell,
        horizontal,
      });
    const tree = await mount(element(false));
    await sendSlots(tree, [rowEntry(1, 'a', 0), rowEntry(2, 'b', 1)]);
    expect(got).toContainEqual({ cellKey: 'a', index: 0, item: a, style: undefined });
    for (const slot of keyed(tree, 'a')) {
      const [cell] = slot.children as ReactTestInstance[];
      expect(String(cell?.type)).not.toBe('View');
      const node = cell?.find((n) => String(n.type) === 'CellNode');
      expect(node?.findAll((n) => String(n.type) === 'Row')).toHaveLength(1);
      expect(node?.findAllByType(Sep)).toHaveLength(1);
    }
    got.length = 0;
    await act(async () => {
      tree.update(element(true));
    });
    expect(got).toContainEqual({
      cellKey: 'a',
      index: 0,
      item: a,
      style: { flexDirection: 'row' },
    });
  });

  it('warns once when CellRendererComponent is given with worklet rows', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Cell = (props: { children?: ReactNode }) =>
      createElement('CellNode', null, props.children);
    const tree = await mount(
      createElement(Flume, { data: [a], renderCell, CellRendererComponent: Cell }),
    );
    await act(async () => {
      tree.update(createElement(Flume, { data: [a, b], renderCell, CellRendererComponent: Cell }));
    });
    expect(
      warn.mock.calls.filter(([m]) => String(m).includes('CellRendererComponent')),
    ).toHaveLength(1);
    warn.mockRestore();
  });
});

describe('Flume worklet separators', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  const a = { id: 'a' };
  const b = { id: 'b' };
  const renderSeparatorCell = () => ({ type: 'view' as const, style: { height: 1 } });

  it('sends renderSeparatorCell before the first data, and null clears it', async () => {
    const host = installHost();
    const { Flume } = await import('../Flume');
    const tree = await mount(
      createElement(Flume, { data: [a, b], renderCell, renderSeparatorCell }),
    );
    const separator = host.log.indexOf('separator set');
    expect(separator).toBeGreaterThanOrEqual(0);
    expect(separator).toBeLessThan(host.log.findIndex((line) => line.startsWith('data')));
    await act(async () => {
      tree.update(createElement(Flume, { data: [a, b], renderCell, renderSeparatorCell: null }));
    });
    expect(host.log).toContain('separator null');
  });

  it('warns once when ItemSeparatorComponent has only worklet rows to draw on', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Divider = () => createElement('Divider');
    const tree = await mount(
      createElement(Flume, { data: [a], renderCell, ItemSeparatorComponent: Divider }),
    );
    await act(async () => {
      tree.update(
        createElement(Flume, { data: [a, b], renderCell, ItemSeparatorComponent: Divider }),
      );
    });
    expect(warn.mock.calls.filter(([m]) => String(m).includes('renderSeparatorCell'))).toHaveLength(
      1,
    );
    warn.mockRestore();
  });

  it('does not warn when renderSeparatorCell draws the worklet rows', async () => {
    installHost();
    const { Flume } = await import('../Flume');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Divider = () => createElement('Divider');
    await mount(
      createElement(Flume, {
        data: [a, b],
        renderCell,
        renderSeparatorCell,
        ItemSeparatorComponent: Divider,
      }),
    );
    expect(warn.mock.calls.filter(([m]) => String(m).includes('renderSeparatorCell'))).toHaveLength(
      0,
    );
    warn.mockRestore();
  });
});
