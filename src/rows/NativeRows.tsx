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
// needs React as a whole, or that is not built yet, is the React row it would be without this.

type Size = { width: number; height: number };
type Context = Parameters<ReadContext>[0];
type Row<T> = { key: string; item: T; index: number; built?: BuiltRow | undefined };
type Entry<T> = { row: Row<T>; round: number; why?: string };
type ListOf = <T>(
  props: FlumeProps<T> & FlumeInternals<T> & { ref?: Ref<FlumeRef<T>> },
) => ReactElement;

const NATIVE = 'native:';
// Built while the list renders: about a screen of rows, and the ones around the rows in view when all of them change.
const AT_ONCE = 14;
const AROUND = 4;
// How long one slice of the others may hold the JS thread, and how many go to native together.
const SLICE_MS = 4;
const BATCH = 60;
// A row with more parts than this is mostly React and stays a React row.
const MAX_PARTS = 6;

type PartOf = { at: number };
const partAt = new WeakMap<object, PartOf>();
const PLACES = Array.from({ length: MAX_PARTS }, (_, at) => {
  const Place = () => null;
  partAt.set(Place, { at });
  return cellPart(Place);
});

// What a handler written for React Native gets, as native tells only which pressable it was.
const pressEvent = () => ({
  nativeEvent: {},
  preventDefault() {},
  stopPropagation() {},
  persist() {},
});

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

// The size a component had last, in any list, so the next list that shows it is native from its first row.
const lastSizes = new WeakMap<object, Size>();

class Rows<T> {
  readonly entries = new Map<string, Entry<T>>();
  readonly contexts = new Map<Context, unknown>();
  private readonly sizes = new Map<unknown, Size>();
  readonly own = new Map<string, Size>();
  private readonly wanted = new Set<Context>();
  // Components whose size nobody knows, with an element of each to measure.
  readonly unknown = new Map<unknown, ReactElement>();
  readonly said = new Set<string>();
  round = 0;
  // Counts the renders that read a context for a row that waited for it, after which the idle work goes on.
  reads = 0;
  rendering = false;
  private unsized: unknown;
  private key = '';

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
      const size = this.own.get(`${this.key} ${at}`) ?? this.sizeOf(component);
      if (size === undefined) this.unsized = component;
      return { type: 'react', part: PLACES[at]?.part ?? 0, style: size ?? { width: 0, height: 0 } };
    },
  );

  get measured(): number {
    return this.sizes.size;
  }

  sizeOf(component: unknown): Size | undefined {
    const known = this.sizes.get(component);
    if (known !== undefined || typeof component === 'string') return known;
    return lastSizes.get(component as object);
  }

  setSize(component: unknown, size: Size): void {
    this.sizes.set(component, size);
    if (typeof component !== 'string') lastSizes.set(component as object, size);
  }

  // Reads the contexts the rows asked for so far. Everything builds again when one has changed.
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

  // The row as it is now, built again when anything it was made of changed. False while a context waits for a render.
  update(key: string, item: T, index: number, element: () => ReactNode): boolean {
    const before = this.entries.get(key);
    this.key = key;
    this.unsized = undefined;
    let built: ReturnType<typeof this.build>;
    try {
      built = this.build(element());
    } catch (error) {
      if (error instanceof NeedsRender) return false;
      throw error;
    }
    if ('why' in built) {
      this.entries.set(key, { row: { key, item, index }, round: this.round, why: built.why });
      return true;
    }
    const { row } = built;
    if (row.parts.length > MAX_PARTS) {
      this.entries.set(key, {
        row: { key, item, index },
        round: this.round,
        why: 'it has too many React parts',
      });
      return true;
    }
    if (this.unsized !== undefined) {
      for (const part of row.parts) {
        if (this.sizeOf(part.component) === undefined)
          this.unknown.set(part.component, part.element);
      }
      this.entries.set(key, { row: { key, item, index }, round: this.round });
      return true;
    }
    const last = before?.row.built;
    // The same tree goes to native once. Its parts and presses can still be new.
    if (last !== undefined && sameTree(last.tree, row.tree)) row.tree = last.tree;
    this.entries.set(key, { row: { key, item, index, built: row }, round: this.round });
    return true;
  }
}

function Measure({ element, onSize }: { element: ReactElement; onSize: (size: Size) => void }) {
  return (
    <View
      style={styles.measure}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={({ nativeEvent: { layout } }: LayoutChangeEvent) => onSize(layout)}
    >
      {element}
    </View>
  );
}

export function nativeRows(List: ListOf) {
  return function NativeRows<T>(
    props: FlumeProps<T> & { listRef?: Ref<FlumeRef<T>> },
  ): ReactElement {
    const { listRef, nativeRows: _on, ...list } = props as typeof props & { nativeRows?: boolean };
    const { renderItem, extraData, keyExtractor, getItemType, ItemSeparatorComponent, horizontal } =
      props;
    const data = (props.data ?? []) as readonly T[];
    const handle = useRef<FlumeRef<Row<T>>>(null);
    const rows = useRef<Rows<T>>(undefined);
    rows.current ??= new Rows<T>();
    const built = rows.current;
    const [version, again] = useReducer((n: number) => n + 1, 0);

    const keyOf = (item: T, index: number) =>
      String(
        keyExtractor?.(item, index) ??
          (item as { key?: unknown } | undefined)?.key ??
          (item as { id?: unknown } | undefined)?.id ??
          index,
      );
    const elementOf = (item: T, index: number) => (): ReactNode => {
      const info = {
        item,
        index,
        target: 'Cell',
        extraData,
        data,
        separators: NO_SEPARATORS,
      } as unknown as CellInfo<T>;
      // As a component, since a renderItem may use hooks.
      const element = createElement(Item, { render: renderItem as Render, info });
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
    const made = useRef<readonly unknown[]>([]);
    const from = [renderItem, extraData, ItemSeparatorComponent, horizontal];
    const changed = built.readContexts() || from.some((value, i) => value !== made.current[i]);
    if (changed) {
      made.current = from;
      built.round++;
    }

    const isStale = (key: string, item: T, index: number) => {
      const entry = built.entries.get(key);
      return (
        entry === undefined ||
        entry.round !== built.round ||
        entry.row.item !== item ||
        entry.row.index !== index
      );
    };

    const state = handle.current?.getState();
    const start = Math.max(0, (state?.start ?? 0) - AROUND);
    const end = Math.max(start + AT_ONCE, (state?.end ?? 0) + AROUND);
    built.rendering = true;
    try {
      for (let i = start; i < Math.min(end, data.length); i++) {
        const item = data[i] as T;
        const key = keyOf(item, i);
        if (isStale(key, item, i)) built.update(key, item, i, elementOf(item, i));
      }
    } finally {
      built.rendering = false;
    }

    const shown = useRef(new Map<string, boolean>());
    const kept = useRef<number[]>([]);
    // biome-ignore lint/correctness/useExhaustiveDependencies: the rows live in a ref that version stands for
    const table = useMemo(() => {
      void version;
      kept.current = [];
      return data.map((item, index): Row<T> => {
        const key = keyOf(item, index);
        const row = built.entries.get(key)?.row;
        // A React row in view keeps its state, so it turns native only out of view.
        const keeps =
          row?.built !== undefined &&
          shown.current.get(key) === false &&
          index >= start &&
          index < end;
        if (keeps) kept.current.push(index);
        if (row === undefined || keeps) return { key, item, index };
        return row.item === item && row.index === index ? row : { ...row, item, index };
      });
    }, [data, version, built.round]);
    useEffect(() => {
      shown.current = new Map(table.map((row) => [row.key, row.built !== undefined]));
    }, [table]);

    // The React rows that were in view turn native once the list has scrolled past them.
    const passed = (info: { item: Row<T>; index: number } | null) => {
      (props.onFirstVisibleItemChanged as ((info: unknown) => void) | undefined)?.(
        info && { ...info, item: info.item.item },
      );
      const [from, to] = [
        (handle.current?.getState().start ?? 0) - AROUND,
        (handle.current?.getState().end ?? 0) + AROUND,
      ];
      if (kept.current.length > 0 && kept.current.every((index) => index < from || index > to))
        again();
    };

    // The other rows, a slice at a time, so a press or an update never waits for all of them.
    const next = useRef({ data, keyOf, elementOf, isStale });
    next.current = { data, keyOf, elementOf, isStale };
    // biome-ignore lint/correctness/useExhaustiveDependencies: a new round or new data starts over
    useEffect(() => {
      let at = 0;
      let fresh = 0;
      let timer: ReturnType<typeof setTimeout>;
      const slice = () => {
        const now = next.current;
        const until = performance.now() + SLICE_MS;
        while (at < now.data.length && performance.now() < until) {
          const item = now.data[at] as T;
          const key = now.keyOf(item, at);
          if (now.isStale(key, item, at)) {
            if (!built.update(key, item, at, now.elementOf(item, at))) return again();
            fresh++;
          }
          at++;
        }
        const done = at >= now.data.length;
        if (fresh >= BATCH || (done && fresh > 0)) {
          fresh = 0;
          again();
        }
        if (!done) timer = setTimeout(slice, 0);
      };
      timer = setTimeout(slice, 0);
      return () => clearTimeout(timer);
    }, [data, built.round, built.measured, built.reads]);

    if (isDev) {
      for (const { why } of built.entries.values()) {
        if (why === undefined || built.said.has(why)) continue;
        built.said.add(why);
        console.log(`[Flume] nativeRows: rows stay with React, ${why}`);
      }
    }

    const partOver = useMemo(() => {
      const drawn = new Map<unknown, ComponentType<CellPartProps<Row<T>>>>();
      return (place: ComponentType<never>) => {
        let Part = drawn.get(place);
        if (Part === undefined) {
          const { at } = partAt.get(place) as PartOf;
          Part = ({ item: row }) => {
            const part = row.built?.parts[at];
            if (part === undefined) return null;
            const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
              const name = `${row.key} ${at}`;
              const known = built.own.get(name) ?? built.sizeOf(part.component);
              const moved = (a: number, b: number) => Math.abs(a - b) > 0.5;
              if (
                known !== undefined &&
                !moved(known.width, layout.width) &&
                !moved(known.height, layout.height)
              )
                return;
              built.own.set(name, { width: layout.width, height: layout.height });
              const entry = built.entries.get(row.key);
              if (entry !== undefined) entry.round = -1;
              again();
            };
            return (
              <View style={styles.part} pointerEvents="box-none" onLayout={onLayout}>
                {part.element}
              </View>
            );
          };
          drawn.set(place, Part);
        }
        return Part;
      };
    }, [built]);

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
    const viewable =
      (
        handler:
          | ((info: { viewableItems: ViewToken[]; changed: ViewToken[] }) => void)
          | null
          | undefined,
      ) =>
      (info: { viewableItems: ViewToken[]; changed: ViewToken[] }) => {
        const own = (tokens: ViewToken[]) =>
          tokens.map((token) => ({ ...token, item: (token.item as Row<T>).item }));
        handler?.({ ...info, viewableItems: own(info.viewableItems), changed: own(info.changed) });
      };

    const [unknown] = built.unknown;
    const inner = {
      ...list,
      ref: handle,
      data: table,
      extraData: undefined,
      ItemSeparatorComponent: undefined,
      keyExtractor: (row: Row<T>) => row.key,
      getItemType: (row: Row<T>) =>
        `${row.built === undefined ? '' : NATIVE}${getItemType?.(row.item, row.index) ?? 'default'}`,
      renderItem: (info: CellInfo<Row<T>>) =>
        renderItem?.({
          ...info,
          item: info.item.item,
          index: info.item.index,
          extraData,
          data,
        } as unknown as CellInfo<T>),
      renderCell: treeCell,
      onPress: press(false),
      onLongPress: press(true),
      onViewableItemsChanged:
        props.onViewableItemsChanged && viewable(props.onViewableItemsChanged as never),
      onFirstVisibleItemChanged: passed,
      nativeItem: treeOf,
      nativePrefix: NATIVE,
      partOver,
      pressesById: true,
    } as unknown as FlumeProps<Row<T>> & FlumeInternals<Row<T>>;
    return (
      <>
        {createElement(List as ComponentType<typeof inner>, inner)}
        {unknown !== undefined && (
          <Measure
            key={built.measured}
            element={unknown[1]}
            onSize={({ width, height }) => {
              built.setSize(unknown[0], { width, height });
              built.unknown.delete(unknown[0]);
              for (const entry of built.entries.values()) {
                if (entry.row.built === undefined && entry.why === undefined) entry.round = -1;
              }
              again();
            }}
          />
        )}
      </>
    );
  };
}

type Render = (info: unknown) => ReactNode;

const Item = ({ render, info }: { render: Render; info: unknown }): ReactNode => render(info);
Item.displayName = 'renderItem';

const NO_SEPARATORS = { highlight() {}, unhighlight() {}, updateProps() {} };

const treeOf = (row: Row<unknown>) => row.built?.tree;

const treeCell = (tree: CellNode) => {
  'worklet';
  return tree;
};

const styles = {
  measure: { position: 'absolute', opacity: 0, left: 0, top: 0 },
  part: { position: 'absolute', left: 0, top: 0 },
  side: { flexDirection: 'row' },
} as const;
