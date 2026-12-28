import {
  createWorkletRuntime,
  getUISchedulerHolder,
  runOnRuntimeSync,
  type SerializableRef,
} from 'react-native-worklets';
import { isDev } from './dev';
import NativeFlume from './specs/NativeFlume';
import type { CellNode } from './types';

// Expo Modules numbers every app after the first in a process, so a reloaded one has a number.
export function expoApp(): string | undefined {
  const { expo } = globalThis as { expo?: { __expo_app_identifier__?: string } };
  return expo?.__expo_app_identifier__;
}

// The host object the native side installs as globalThis.__flume on the React runtime.
export type RowLayouts = [layouts: (string | number)[], texts: (string | readonly number[])[]];

export type FlumeHost = {
  install(): void;
  setScheduler(holder: object): void;
  createStore(): number;
  releaseStore(storeId: number): void;
  // Returns the versions of the data that readLayout and readRow can still answer for, this one's first.
  setData(
    storeId: number,
    keys: string[],
    typeTable: string[],
    typeIds: Int32Array,
    changedIndices: number[],
    changedItems: unknown[],
    stableKeys: boolean,
    // Native applies the change once it has registered the pre-rendered cells of the same commit.
    deferred: boolean,
    // The sticky header indices of this data, applied with it.
    sticky: number[],
    // Its rows with no separator after them, on top of the last row.
    separatorBreaks: number[],
    // Its rows that take more than one column, each index followed by its columns.
    wide: number[],
    // A length for each row in dp, -1 for one to measure, or empty.
    lengths: readonly number[],
  ): readonly number[];
  // The same rows in the same order, with new items for these ones. The rest is as in setData.
  changeItems(
    storeId: number,
    indices: number[],
    keys: string[],
    items: unknown[],
    deferred: boolean,
    sticky: number[],
    separatorBreaks: number[],
    wide: number[],
    lengths: readonly number[],
  ): readonly number[];
  // Null when the items are the trees of their rows already.
  setCell(
    storeId: number,
    renderCell: SerializableRef<(item: never, index: number) => CellNode> | null,
  ): void;
  // Null clears it. A change rebinds every worklet row.
  setSeparatorCell(
    storeId: number,
    separatorCell: SerializableRef<(info: never) => CellNode | null> | null,
  ): void;
  // A type that starts with the prefix is native whatever the default, and an empty prefix names none.
  setCellKinds(
    storeId: number,
    reactByDefault: boolean,
    reactTypes: string[],
    nativePrefix: string,
  ): void;
  // Sticky indices, separator breaks and wide rows for the data native holds, applied with any pending data or alone.
  setStickyHeaderIndices(
    storeId: number,
    sticky: number[],
    separatorBreaks: number[],
    wide: number[],
    // Native applies the change with the spansToken of the same commit.
    deferred: boolean,
    lengths: readonly number[],
  ): void;
  // Where the list is, in LayoutReading's order, then the version of the data that is about. Null before the first layout,
  // and -1 for no row in view.
  readLayout(storeId: number): readonly number[] | null;
  // The version of the data the rows are from, then the row's x, y, width and height from where the first one starts, which
  // are left out for no such row. Null before the first layout.
  readRow(storeId: number, index: number): readonly number[] | null;
  // The number, address, width and height of images that ship with the app, for the cells that name one by its number.
  addImages(images: readonly (readonly [number, string, number, number])[]): void;
  setReporter(reporter: (level: number, message: string) => void): void;
  // For each tree, the id, x, y, width and height of its nodes with a layoutId, one after the other, then the id and the lines of its
  // texts with a linesId. The sizes are the width and height of each in turn, NaN for its own. Null when native cannot measure.
  layoutRows(
    trees: readonly CellNode[],
    sizes: readonly number[],
    fontScale: number,
    rightToLeft: boolean,
    swapsSides: boolean,
  ): RowLayouts[] | null;
  // The width and height of each tree in turn, NaN for one that is no cell. Null when native cannot measure.
  measureRows(
    trees: readonly CellNode[],
    separators: readonly (CellNode | null)[] | null,
    horizontal: boolean,
    inverted: boolean,
    width: number,
    height: number,
    fontScale: number,
    rightToLeft: boolean,
  ): number[] | null;
};

const state: { host?: FlumeHost; runtime?: ReturnType<typeof createWorkletRuntime> } = {};

export function getHost(): FlumeHost {
  if (state.host !== undefined) return state.host;
  // The read requires the module under inline requires, and the require installs `__flume`.
  void NativeFlume;
  const host = (globalThis as { __flume?: FlumeHost }).__flume;
  if (host === undefined) {
    throw new Error('react-native-flume: the native host is not installed');
  }
  host.setScheduler(getUISchedulerHolder());
  // Native warnings and renderCell errors surface in LogBox during development only.
  if (isDev) {
    host.setReporter((level, message) => {
      const hint = message.includes("'require' doesn't exist")
        ? '. Call require outside the worklet and use what it returns inside.'
        : '';
      (level >= 2 ? console.error : console.warn)(`[Flume] ${message}${hint}`);
    });
  }
  // The worklet captures the host object by reference, so install() runs on the flume runtime under its lock.
  state.runtime = createWorkletRuntime({ name: 'flume', enableEventLoop: false });
  runOnRuntimeSync(state.runtime, () => {
    'worklet';
    host.install();
  });
  // Each property read on the host object builds a new native function, so every method is read once.
  state.host = {
    install: host.install,
    setScheduler: host.setScheduler,
    createStore: host.createStore,
    releaseStore: host.releaseStore,
    setData: host.setData,
    changeItems: host.changeItems,
    setCell: host.setCell,
    setSeparatorCell: host.setSeparatorCell,
    setCellKinds: host.setCellKinds,
    setStickyHeaderIndices: host.setStickyHeaderIndices,
    setReporter: host.setReporter,
    measureRows: host.measureRows,
    layoutRows: host.layoutRows,
    readLayout: host.readLayout,
    readRow: host.readRow,
    addImages: host.addImages,
  };
  return state.host;
}
