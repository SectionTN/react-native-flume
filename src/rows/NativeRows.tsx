import {
  type ComponentType,
  createElement,
  Fragment,
  type ReactElement,
  type ReactNode,
  type Ref,
  use,
  useEffect,
  useImperativeHandle,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import { type LayoutChangeEvent, View } from 'react-native';
import { defaultKey } from '../data';
import { cellPart } from '../parts';
import { isDev } from '../store';
import type {
  CellInfo,
  CellNode,
  CellPartProps,
  FlumeInternals,
  FlumeProps,
  FlumeRef,
  PressInfo,
  ViewToken,
} from '../types';
import { type BuiltRow, rowBuilder } from './build';
import { NeedsRender, type ReadContext } from './hooks';

// Draws the rows of renderItem as cells. JS runs the row's components ahead of time, and native gets the tree they make. A row that
// needs React as a whole, or that is not built for what it shows now, is the React row it would be without this.

type Size = { width: number; height: number };
type Context = Parameters<ReadContext>[0];
type Row<T> = { key: string; item: T; index: number; built?: BuiltRow | undefined };
type Entry<T> = { row: Row<T>; round: number; look: number; readsIndex: boolean; why?: string };
type Render = (info: unknown) => ReactNode;
type ListOf = <T>(
  props: FlumeProps<T> & FlumeInternals<T> & { ref?: Ref<FlumeRef<T>> },
) => ReactElement;

const NATIVE = 'native:';
// Rows built while the list renders: about a screen at first, then the ones around the rows in view.
const AT_ONCE = 14;
const AROUND = 4;
// Rows built ahead on each side of the view, in slices that hold the JS thread for this long.
const AHEAD = 300;
const SLICE_MS = 4;
// How far the list scrolls before it builds around where it is.
const MOVED = 100;
// A React row that was on screen turns native this far out of view, where React has let go of its state anyway.
const FAR = 24;
// A row with more parts than this is mostly React and stays a React row.
const MAX_PARTS = 6;
// A component is a part when this many of it have one size.
const SAMPLES = 3;
// The probe's width in dp. A part that takes a good share of it stretches with its row.
const PROBE = 4000;

const partAt = new WeakMap<object, number>();
const PLACES = Array.from({ length: MAX_PARTS }, (_, at) => {
  const Place = () => null;
  partAt.set(Place, at);
  return cellPart(Place);
});

// What a component measures, for every list. Null for one whose size differs or that stretches, whose rows stay with React.
const sizes = new WeakMap<object, Size | null>();

// What a handler written for React Native gets, as native tells only which pressable it was.
const pressEvent = () => ({
  nativeEvent: {},
  preventDefault() {},
  stopPropagation() {},
  persist() {},
});

const differs = (a: Size, b: Size) =>
  Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5;

const sameTree = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) =>
    sameTree((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
};

class Rows<T> {
  readonly entries = new Map<string, Entry<T>>();
  readonly contexts = new Map<Context, unknown>();
  // Components nobody has measured, each with some of its elements.
  readonly unmeasured = new Map<object, ReactElement[]>();
  // The keys of React rows that were on screen, whose state a cell would lose.
  readonly seen = new Set<string>();
  readonly said = new Set<string>();
  // A round for each change of what rows are made of. A look for each change that surely shows, a context or extraData.
  round = 0;
  look = 0;
  reads = 0;
  probes = 0;
  rendering = false;
  // The row in the middle of what was built last.
  center = 0;
  private readonly wanted = new Set<Context>();
  private missing: object | null | undefined;

  private readonly build = rowBuilder(
    (context) => {
      if (!this.contexts.has(context)) {
        if (!this.rendering) {
          this.wanted.add(context);
          throw new NeedsRender();
        }
        this.contexts.set(context, use(context as never));
      }
      return this.contexts.get(context);
    },
    (at, component) => {
      const size = sizes.get(component as object);
      if (size === null) this.missing = null;
      else if (size === undefined && this.missing !== null) this.missing = component as object;
      return { type: 'react', part: PLACES[at]?.part ?? 0, style: size ?? { width: 0, height: 0 } };
    },
  );

  // Reads the contexts the rows asked for so far, and tells whether one has changed.
  readContexts(): boolean {
    let changed = false;
    for (const context of this.wanted) this.contexts.set(context, use(context as never));
    if (this.wanted.size > 0) this.reads++;
    this.wanted.clear();
    for (const [context, before] of this.contexts) {
      const now = use(context as never);
      if (now === before) continue;
      this.contexts.set(context, now);
      changed = true;
    }
    return changed;
  }

  // The row made of what the list has now.
  isFresh(key: string, item: T, index: number): boolean {
    const entry = this.entries.get(key);
    return entry !== undefined && entry.round === this.round && this.shows(entry, item, index);
  }

  // Whether an entry is right for a row to show. A new renderItem alone leaves it, as it usually draws the same.
  shows(entry: Entry<T>, item: T, index: number): boolean {
    const { row, look, readsIndex } = entry;
    return look === this.look && row.item === item && (row.index === index || !readsIndex);
  }

  // Builds a row. False while it waits for a context that only a render can read.
  update(key: string, item: T, index: number, element: (read: () => void) => ReactNode): boolean {
    let readsIndex = false;
    this.missing = undefined;
    let built: ReturnType<typeof this.build>;
    try {
      built = this.build(
        element(() => {
          readsIndex = true;
        }),
      );
    } catch (error) {
      if (error instanceof NeedsRender) return false;
      throw error;
    }
    const entry: Entry<T> = {
      row: { key, item, index },
      round: this.round,
      look: this.look,
      readsIndex,
    };
    if ('why' in built) entry.why = built.why;
    else if (built.row.parts.length > MAX_PARTS) entry.why = 'it has too many React parts';
    else if (this.missing === null) entry.why = 'a part in it has no size of its own';
    else if (this.missing !== undefined) this.sample(built.row);
    else {
      const last = this.entries.get(key)?.row.built;
      // The same tree goes to native once. Its parts and presses can still be new.
      if (last !== undefined && sameTree(last.tree, built.row.tree)) built.row.tree = last.tree;
      entry.row.built = built.row;
    }
    this.entries.set(key, entry);
    return true;
  }

  private sample(row: BuiltRow): void {
    for (const { component, element } of row.parts) {
      if (sizes.has(component as object)) continue;
      const some = this.unmeasured.get(component as object) ?? [];
      if (some.length < SAMPLES) some.push(element);
      this.unmeasured.set(component as object, some);
    }
  }

  // Takes what a component's samples measured. Its rows build again.
  measured(component: object, found: readonly Size[]): void {
    const [first] = found;
    const one = first !== undefined && found.every((size) => !differs(size, first));
    sizes.set(component, one && first.width < PROBE / 4 ? first : null);
    this.unmeasured.delete(component);
    this.probes++;
    this.round++;
  }
}

// Draws some elements of a component out of sight, each in a wide row next to a view that fills what it leaves.
function Probe({
  elements,
  onSizes,
}: {
  elements: ReactElement[];
  onSizes: (sizes: Size[]) => void;
}) {
  const found = useRef<Partial<Size>[]>(elements.map(() => ({})));
  const take = (at: number, side: Partial<Size>) => {
    Object.assign(found.current[at] as Partial<Size>, side);
    const all = found.current;
    if (all.every((size) => size.width !== undefined && size.height !== undefined))
      onSizes(all as Size[]);
  };
  return (
    <View
      style={styles.probes}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {elements.map((element, at) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: the samples never change places
          key={at}
          style={styles.probe}
          onLayout={({ nativeEvent }: LayoutChangeEvent) =>
            take(at, { height: nativeEvent.layout.height })
          }
        >
          {element}
          <View
            style={styles.rest}
            onLayout={({ nativeEvent }: LayoutChangeEvent) =>
              take(at, { width: PROBE - nativeEvent.layout.width })
            }
          />
        </View>
      ))}
    </View>
  );
}

export function nativeRows(List: ListOf) {
  return function NativeRows<T>(
    props: FlumeProps<T> & { listRef?: Ref<FlumeRef<T>> },
  ): ReactElement {
    const { listRef, nativeRows: _on, ...list } = props;
    const { renderItem, extraData, getItemType, ItemSeparatorComponent, horizontal } = props;
    const keyOf = (props.keyExtractor ?? defaultKey) as (item: T, index: number) => string;
    const data = (props.data ?? []) as readonly T[];
    const handle = useRef<FlumeRef<Row<T>>>(null);
    const held = useRef<Rows<T>>(undefined);
    held.current ??= new Rows<T>();
    const rows = held.current;
    const [version, again] = useReducer((n: number) => n + 1, 0);

    const elementOf =
      (item: T, index: number) =>
      (read: () => void): ReactNode => {
        const info = {
          item,
          get index() {
            read();
            return index;
          },
          target: 'Cell',
          extraData,
          data,
          separators: NO_SEPARATORS,
        };
        // As a component, since a renderItem may use hooks.
        const element = createElement(Item, { render: renderItem as unknown as Render, info });
        if (!ItemSeparatorComponent || index === data.length - 1) return element;
        const Separator = ItemSeparatorComponent as ComponentType<object>;
        const separator = createElement(Separator, {
          highlighted: false,
          leadingItem: item,
        } as object);
        return horizontal
          ? createElement(View, { style: styles.side }, element, separator)
          : createElement(Fragment, null, element, separator);
      };

    // What every row is made of. A change of any of it starts a new round.
    const made = useRef<{ from: readonly unknown[]; extraData: unknown }>({ from: [], extraData });
    const from = [renderItem, ItemSeparatorComponent, horizontal];
    const looksNew = rows.readContexts() || made.current.extraData !== extraData;
    if (looksNew) rows.look++;
    if (looksNew || from.some((value, at) => value !== made.current.from[at])) {
      made.current = { from, extraData };
      rows.round++;
    }

    const state = handle.current?.getState();
    const first = Math.max(0, state?.start ?? 0);
    const last = Math.max(first, state?.end ?? 0);
    rows.rendering = true;
    try {
      const end = Math.min(data.length, Math.max(first + AT_ONCE, last + AROUND + 1));
      for (let index = Math.max(0, first - AROUND); index < end; index++) {
        const item = data[index] as T;
        const key = keyOf(item, index);
        if (!rows.isFresh(key, item, index)) rows.update(key, item, index, elementOf(item, index));
      }
    } finally {
      rows.rendering = false;
    }

    // biome-ignore lint/correctness/useExhaustiveDependencies: the rows live in a ref that version stands for
    const table = useMemo(
      () =>
        data.map((item, index): Row<T> => {
          const key = keyOf(item, index);
          const entry = rows.entries.get(key);
          if (entry === undefined || !rows.shows(entry, item, index)) return { key, item, index };
          const near = index >= first - FAR && index <= last + FAR;
          if (near && rows.seen.has(key)) return { key, item, index };
          return entry.row.index === index ? entry.row : { ...entry.row, index };
        }),
      [data, version, rows.round],
    );

    // Marks the React rows the list shows, and goes on building when it has come far enough.
    const watch = () => {
      const now = handle.current?.getState();
      if (now === undefined) return;
      let turns = false;
      // Before its first layout the list says it shows nothing.
      const shown = now.end < 0 ? AT_ONCE : now.end + AROUND;
      for (let index = Math.max(0, now.start - AROUND); index <= shown; index++) {
        const row = latest.current.table[index];
        if (row !== undefined && row.built === undefined) rows.seen.add(row.key);
      }
      for (const key of rows.seen) {
        const index = rows.entries.get(key)?.row.index ?? -1;
        if (index >= now.start - FAR && index <= now.end + FAR) continue;
        rows.seen.delete(key);
        turns = true;
      }
      const middle = Math.round((now.start + now.end) / 2);
      if (turns || Math.abs(middle - rows.center) > MOVED) again();
    };

    // The other rows around the view, a slice at a time, so a press or an update never waits for them.
    const latest = useRef({ data, keyOf, elementOf, table });
    latest.current = { data, keyOf, elementOf, table };
    const center = Math.round((first + last) / 2 / MOVED) * MOVED;
    // biome-ignore lint/correctness/useExhaustiveDependencies: each of these starts the work over
    useEffect(() => {
      rows.center = center;
      let step = 0;
      let fresh = 0;
      let timer: ReturnType<typeof setTimeout>;
      const slice = () => {
        const now = latest.current;
        const until = performance.now() + SLICE_MS;
        while (step < 2 * AHEAD && performance.now() < until) {
          // Outwards from the view: 0, 1, -1, 2, -2.
          const index = center + (step % 2 === 0 ? -step / 2 : (step + 1) / 2);
          step++;
          const item = now.data[index];
          if (index < 0 || index >= now.data.length) continue;
          const key = now.keyOf(item as T, index);
          if (rows.isFresh(key, item as T, index)) continue;
          if (!rows.update(key, item as T, index, now.elementOf(item as T, index))) return again();
          fresh++;
        }
        if (step >= 2 * AHEAD) {
          if (fresh > 0) again();
        } else timer = setTimeout(slice, 0);
      };
      timer = setTimeout(slice, 0);
      return () => clearTimeout(timer);
    }, [data, rows.round, rows.reads, center]);

    useEffect(() => {
      watch();
      const keys = new Set(table.map((row) => row.key));
      for (const key of rows.entries.keys()) if (!keys.has(key)) rows.entries.delete(key);
      if (!isDev) return;
      for (const { why } of rows.entries.values()) {
        if (why === undefined || rows.said.has(why)) continue;
        rows.said.add(why);
        console.log(`[Flume] nativeRows: rows stay with React, ${why}`);
      }
    });

    const partOver = useMemo(() => {
      const drawn = new Map<unknown, ComponentType<CellPartProps<Row<T>>>>();
      return (place: ComponentType<never>) => {
        let Part = drawn.get(place);
        if (Part === undefined) {
          const at = partAt.get(place) as number;
          Part = ({ item: row }) => row.built?.parts[at]?.element ?? null;
          drawn.set(place, Part);
        }
        return Part;
      };
    }, []);

    useImperativeHandle(listRef, () => {
      const inner = handle.current as FlumeRef<Row<T>>;
      const own = {
        getState: () => ({ ...inner.getState(), data }),
        scrollToItem: ({ item, ...rest }: { item: T }) => {
          const index = data.indexOf(item);
          return index < 0 ? Promise.resolve() : inner.scrollToIndex({ index, ...rest });
        },
      };
      return new Proxy(inner, {
        get: (target, name) => Reflect.get(name in own ? own : target, name),
      }) as unknown as FlumeRef<T>;
    }, [data]);

    const press = (long: boolean) => {
      const given = (long ? props.onLongPress : props.onPress) as
        | ((info: PressInfo<T>) => void)
        | undefined;
      return ({ item: row, id }: PressInfo<Row<T>>) => {
        const own = id === undefined ? undefined : row.built?.presses[Number(id)];
        const handler = long ? own?.onLongPress : own?.onPress;
        if (handler !== undefined) (handler as (event: unknown) => void)(pressEvent());
        else if (id === undefined) given?.({ item: row.item, index: row.index, id: undefined });
      };
    };
    type Viewable = { viewableItems: ViewToken[]; changed: ViewToken[] };
    const viewable = (handler: (info: Viewable) => void) => (info: Viewable) => {
      const own = (tokens: ViewToken[]) =>
        tokens.map((token) => ({ ...token, item: (token.item as Row<T>).item }));
      handler({ ...info, viewableItems: own(info.viewableItems), changed: own(info.changed) });
    };

    const [unmeasured] = rows.unmeasured;
    const inner = {
      ...list,
      ref: handle,
      data: table,
      ItemSeparatorComponent: undefined,
      keyExtractor: rowKey,
      getItemType: (row: Row<T>) =>
        `${row.built === undefined ? '' : NATIVE}${getItemType?.(row.item, row.index) ?? 'default'}`,
      renderItem: (info: CellInfo<Row<T>>) => {
        const { item, index } = info.item;
        const element = renderItem?.({ ...info, item, index, data } as unknown as CellInfo<T>);
        if (!ItemSeparatorComponent || index === data.length - 1) return element;
        const Separator = ItemSeparatorComponent as ComponentType<object>;
        const separator = createElement(Separator, {
          highlighted: false,
          leadingItem: item,
        } as object);
        return horizontal ? (
          <View style={styles.side}>
            {element}
            {separator}
          </View>
        ) : (
          <>
            {element}
            {separator}
          </>
        );
      },
      renderCell: treeCell,
      onPress: press(false),
      onLongPress: press(true),
      onViewableItemsChanged:
        props.onViewableItemsChanged && viewable(props.onViewableItemsChanged as never),
      onFirstVisibleItemChanged: (info: { item: Row<T> }) => {
        const given = props.onFirstVisibleItemChanged as ((info: unknown) => void) | undefined;
        given?.({ ...info, item: info.item.item });
        watch();
      },
      nativeItem: treeOf,
      nativePrefix: NATIVE,
      partOver,
      pressesById: true,
      itemsAreTrees: props.renderSeparatorCell == null,
    } as unknown as FlumeProps<Row<T>> & FlumeInternals<Row<T>>;
    return (
      <>
        {createElement(List as ComponentType<typeof inner>, inner)}
        {unmeasured !== undefined && (
          <Probe
            key={rows.probes}
            elements={unmeasured[1]}
            onSizes={(found) => {
              rows.measured(unmeasured[0], found);
              again();
            }}
          />
        )}
      </>
    );
  };
}

const Item = ({ render, info }: { render: Render; info: unknown }): ReactNode => render(info);
Item.displayName = 'renderItem';

const NO_SEPARATORS = { highlight() {}, unhighlight() {}, updateProps() {} };

const rowKey = (row: Row<unknown>) => row.key;
const treeOf = (row: Row<unknown>) => row.built?.tree;

const treeCell = (tree: CellNode) => {
  'worklet';
  return tree;
};

const styles = {
  probes: { position: 'absolute', opacity: 0, left: 0, top: 0 },
  probe: { width: PROBE, flexDirection: 'row', alignItems: 'flex-start' },
  rest: { flex: 1 },
  side: { flexDirection: 'row' },
} as const;
