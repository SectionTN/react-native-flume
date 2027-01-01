import type { ViewStyle } from 'react-native';

// Mirrors SlotKinds on the native side, number for number.
export const SlotKind = { row: 0, header: 1, footer: 2, empty: 3, sticky: 4 } as const;
// A React part of a worklet row has this kind and the number cellPart gave it on top.
export const PART_KIND = 5;

export type SlotEntry = {
  slot: number;
  kind: number;
  key: string;
  index: number;
  bound: boolean;
  minMain: number;
  // The place of a React part in its row, 0 for the other kinds.
  placeWidth: number;
  placeHeight: number;
};

export type SlotLayout = {
  horizontal: boolean;
  numColumns: number;
  padding: { top: number; left: number; bottom: number; right: number };
  // A grid's lane insets from columnWrapperStyle, which native also gives its full-span data rows.
  lanes: { insetStart: number; insetEnd: number; gap: number };
  cellWidth: number;
};

// A slot sits absolute in the host across the padded cross axis, or as wide as the grid columns it takes;
// null while that width is unknown. The holder places it along the main axis; the empty row gets a minimum length.
// In the flow it spans the same cross axis, and its length or height counts in the size of the list.
export function slotStyle(
  entry: Pick<SlotEntry, 'kind' | 'minMain'>,
  columns: number,
  layout: SlotLayout,
  inFlow = false,
): ViewStyle | null {
  const { padding } = layout;
  const min = entry.minMain > 0 ? entry.minMain : undefined;
  if (layout.horizontal) {
    const style: ViewStyle = inFlow
      ? { marginTop: padding.top, marginBottom: padding.bottom }
      : { position: 'absolute', top: padding.top, bottom: padding.bottom };
    return min === undefined ? style : { ...style, minWidth: min };
  }
  if (inFlow) {
    const style: ViewStyle = { marginLeft: padding.left, marginRight: padding.right };
    // Yoga itself gives the empty row the length the others leave.
    if (entry.kind === SlotKind.empty) return { ...style, flexGrow: 1 };
    return min === undefined ? style : { ...style, minHeight: min };
  }
  if (layout.numColumns <= 1 || columns >= layout.numColumns) {
    const data =
      layout.numColumns > 1 && (entry.kind === SlotKind.row || entry.kind === SlotKind.sticky);
    const style: ViewStyle = {
      position: 'absolute',
      left: padding.left + (data ? layout.lanes.insetStart : 0),
      right: padding.right + (data ? layout.lanes.insetEnd : 0),
    };
    return min === undefined ? style : { ...style, minHeight: min };
  }
  if (layout.cellWidth < 0) return null;
  return {
    position: 'absolute',
    width: layout.cellWidth * columns + layout.lanes.gap * (columns - 1),
  };
}

// The slots that size a list without a height, one for each row it shows. Null while a row has none, unless partial.
export function slotsInFlow(
  entries: readonly SlotEntry[],
  index: ReadonlyMap<string, number>,
  shown: { header: boolean; footer: boolean; empty: boolean },
  partial = false,
): ReadonlySet<number> | null {
  const slots = new Map<string, number>();
  for (const { kind, key, slot } of entries) {
    const counts =
      kind === SlotKind.row
        ? index.has(key)
        : kind === SlotKind.header
          ? shown.header
          : kind === SlotKind.footer
            ? shown.footer
            : kind === SlotKind.empty && shown.empty && index.size === 0;
    const row = `${kind}:${key}`;
    if (counts && !slots.has(row)) slots.set(row, slot);
  }
  const rows = index.size === 0 ? Number(shown.empty) : index.size;
  const missing = slots.size < rows + Number(shown.header) + Number(shown.footer);
  return missing && !partial ? null : new Set(slots.values());
}

export const INITIAL_SLOTS = 10;
// The most rows a list without a height renders up front: native's pool keeps this many slots no cell shows.
export const FLOW_ROWS = 20;
const MAX_TURNED = 30;

// Native's slots plus the pre-rendered ones it has not registered yet; ids below zero come from JS.
export type SlotTable = {
  native: readonly SlotEntry[];
  pending: readonly SlotEntry[];
  jsSeen: number;
  cellWidth: number;
  width: number;
};

export type SlotSnapshot = {
  slots: readonly SlotEntry[];
  jsSeen: number;
  cellWidth: number;
  width: number;
};

// A grid column from the list width native reported, so a numColumns change renders at the new width at once.
// Native's column wins when it differs by under a point in total (Android rounds the padding to whole pixels).
export function gridCellWidth(
  table: { width: number; cellWidth: number },
  numColumns: number,
  padding: { left: number; right: number },
  lanes: { insetStart: number; insetEnd: number; gap: number } = {
    insetStart: 0,
    insetEnd: 0,
    gap: 0,
  },
): number {
  if (table.width < 0) return -1;
  const row = table.width - padding.left - padding.right - lanes.insetStart - lanes.insetEnd;
  const computed = Math.max(0, row - lanes.gap * (numColumns - 1)) / numColumns;
  return Math.abs(table.cellWidth - computed) * numColumns < 1
    ? Math.max(0, table.cellWidth)
    : computed;
}

// A pending slot stays until native has registered it (jsSeen reaches its id); one native has not bound yet keeps
// the index it was rendered with.
export function applySnapshot(table: SlotTable, event: SlotSnapshot): SlotTable {
  const indices = new Map<number, number>();
  for (const entry of [...table.native, ...table.pending]) indices.set(entry.slot, entry.index);
  const native = event.slots.map((entry) => {
    const index = entry.index < 0 ? indices.get(entry.slot) : undefined;
    return index === undefined || index < 0 ? entry : { ...entry, index };
  });
  return {
    native,
    pending: table.pending.filter((entry) => entry.slot < event.jsSeen),
    jsSeen: event.jsSeen,
    cellWidth: event.cellWidth,
    width: event.width,
  };
}

export type PrerenderArgs = {
  table: SlotTable;
  keys: readonly string[];
  header: boolean;
  footer: boolean;
  start: number;
  // How many rows from start, INITIAL_SLOTS when absent.
  count?: number;
  nextId: number;
  // The rows that were cells and are React rows now, which show in place of the cells at once.
  turned?: readonly number[];
  // The rows on the screen while the list changes to other cells, which all of them need.
  inView?: readonly number[];
  // Whether a key renders as a React cell; every key does when absent.
  react?: (key: string) => boolean;
  // Every row, and the empty row with no data, for a short list that its rows size.
  fill?: boolean;
  empty?: boolean;
  // The header shows wherever the list opens.
  pinsHeader?: boolean;
  // The data was empty since native told what it shows.
  gone?: boolean;
  // The rows new data needs to fill the screen, when they are shorter than the ones before.
  more?: { start: number; count: number };
};

// Whether a list without a height renders every row up front: a short one, or one that its rows size and that grows by
// a few. Native's pool drops the rows past FLOW_ROWS that no cell shows.
export function fillsColumn(table: SlotTable, keys: readonly string[], grows: boolean): boolean {
  if (keys.length <= FLOW_ROWS) return true;
  if (!grows) return false;
  const held = new Set<string>();
  for (const { kind, key } of [...table.native, ...table.pending])
    if (kind === SlotKind.row) held.add(key);
  return keys.reduce((missing, key) => missing + Number(!held.has(key)), 0) <= FLOW_ROWS;
}

// The places of the rows native shows, which new data can take over.
export function placesShown(table: SlotTable, count: number): number[] {
  return table.native.flatMap(({ kind, bound, index }) =>
    kind === SlotKind.row && bound && index >= 0 && index < count ? [index] : [],
  );
}

// The first row on the screen. A pinned one shows at the edge too, wherever its place is.
export function firstShown(
  places: readonly number[],
  pinned: readonly number[],
): number | undefined {
  const order = [...places].sort((a, b) => a - b);
  return (
    order.find((place, i) => !pinned.includes(place) || order[i + 1] === place + 1) ?? order[0]
  );
}

// The cells native is about to show that have no slot: the keys now at the indices of the rows native binds, else
// INITIAL_SLOTS rows from start; the header and footer once those rows reach them.
export function prerender(args: PrerenderArgs): SlotEntry[] {
  const {
    table,
    keys,
    header,
    footer,
    start,
    nextId,
    react,
    fill = false,
    turned = [],
    inView = [],
  } = args;
  const count = args.count ?? INITIAL_SLOTS;
  const rows = new Set<string>();
  let hasHeader = false;
  let hasFooter = false;
  let hasEmpty = false;
  for (const entry of [...table.native, ...table.pending]) {
    if (entry.kind === SlotKind.row) rows.add(entry.key);
    else if (entry.kind === SlotKind.header) hasHeader = true;
    else if (entry.kind === SlotKind.footer) hasFooter = true;
    else if (entry.kind === SlotKind.empty) hasEmpty = true;
  }
  const shown = new Set(args.gone ? [] : placesShown(table, keys.length));
  if ((shown.size > 0 || inView.length > 0) && args.more !== undefined) {
    const { start: from, count: rows } = args.more;
    for (let index = from; index < Math.min(keys.length, from + rows); index++) shown.add(index);
  }
  if (fill) {
    for (let index = 0; index < keys.length; index++) shown.add(index);
  } else if (shown.size === 0 && inView.length === 0) {
    const from = Math.max(0, Math.min(start, keys.length - count));
    for (let index = from; index < Math.min(keys.length, from + count); index++) shown.add(index);
  }
  for (const index of inView) shown.add(index);
  // More of them than fit on a screen come from new data, which shows as any other does.
  if (turned.length <= MAX_TURNED) for (const index of turned) shown.add(index);
  const window = [...shown].sort((a, b) => a - b);
  const out: SlotEntry[] = [];
  const add = (kind: number, key: string, index: number) =>
    out.push({
      slot: nextId - out.length,
      kind,
      key,
      index,
      bound: true,
      minMain: 0,
      placeWidth: 0,
      placeHeight: 0,
    });
  if (header && !hasHeader && (args.pinsHeader || keys.length === 0 || window[0] === 0))
    add(SlotKind.header, 'header', -1);
  for (const index of window) {
    const key = keys[index];
    if (key === undefined || rows.has(key) || react?.(key) === false) continue;
    rows.add(key);
    add(SlotKind.row, key, index);
  }
  if (fill && args.empty === true && !hasEmpty && keys.length === 0) {
    add(SlotKind.empty, 'empty', -1);
  }
  if (footer && !hasFooter && (keys.length === 0 || window.at(-1) === keys.length - 1)) {
    add(SlotKind.footer, 'footer', -1);
  }
  return out;
}
