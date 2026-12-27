import {
  Component,
  type ComponentType,
  type Context,
  createElement,
  memo,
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
import { View } from 'react-native';
import { defaultKey } from '../data';
import { isDev } from '../store';
import type {
  CellInfo,
  CellNode,
  FlumeInternals,
  FlumeProps,
  FlumeRef,
  PressInfo,
  ViewToken,
} from '../types';
import { FAILED, type Fiber, type HostNode, ROW, type RowRoot, rowRenderer } from './renderer';
import { type Built, NeedsViews, treeOf } from './tree';

// Draws the rows of renderItem as cells. React runs the rows around the view in a renderer that makes no views, and native gets the
// tree of each. A row a cell cannot show is the React row it would be without this.

type Row<T> = { key: string; item: T; index: number; type: string; built?: Built };
type AnyContext = Context<unknown>;
type Render = (info: unknown) => ReactNode;
type ListOf = <T>(
  props: FlumeProps<T> & FlumeInternals<T> & { ref?: Ref<FlumeRef<T>> },
) => ReactElement;

const NATIVE = 'native:';
// Rows on each side of the view that React keeps rendered, as many as FlatList's ten screens hold.
const AHEAD = 100;
// Rows rendered before the first frame, and with each later step while idle.
const AT_ONCE = 14;
const STEP = 20;
// How far the list scrolls before the rendered rows move with it.
const MOVED = 25;

const createRoot = rowRenderer();
export const canRunRows = createRoot !== null;

// What a handler written for React Native gets, as native tells only which row was pressed.
const pressEvent = (target: HostNode) => ({
  currentTarget: target,
  target,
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

// The contexts provided above this component. They do not reach another renderer, so the list hands them over.
class Above extends Component<{ children: (contexts: readonly AnyContext[]) => ReactNode }> {
  private contexts: AnyContext[] | undefined;

  override render(): ReactNode {
    if (this.contexts === undefined) {
      const found = new Set<AnyContext>();
      const self = (this as unknown as { _reactInternals?: Fiber })._reactInternals;
      for (let at = self?.return ?? null; at !== null; at = at.return) {
        const type = at.type as { $$typeof?: symbol } | null;
        if (type?.$$typeof === Symbol.for('react.context'))
          found.add(type as unknown as AnyContext);
      }
      this.contexts = [...found];
    }
    return this.props.children(this.contexts);
  }
}

// A row whose component throws has no nodes, and shows its error where the list draws it with React.
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? createElement(FAILED) : this.props.children;
  }
}

type RowProps = {
  at: string;
  item: unknown;
  index: number;
  last: boolean;
  data: unknown;
  extraData: unknown;
  render: Render;
  separator: unknown;
  horizontal: boolean;
};

const Drawn = ({
  item,
  index,
  last,
  data,
  extraData,
  render,
  separator,
  horizontal,
}: RowProps): ReactNode => {
  const row = render({ item, index, target: 'Cell', extraData, data, separators: NO_SEPARATORS });
  if (!separator || last) return row;
  const line = createElement(
    separator as ComponentType<object>,
    {
      highlighted: false,
      leadingItem: item,
    } as object,
  );
  return horizontal ? <View style={SIDE}>{[row, line]}</View> : [row, line];
};

// Rendered again for the reasons a React row of the list is. New data alone is none.
const RenderedRow = memo(
  (props: RowProps) =>
    createElement(
      ROW,
      { at: props.at },
      <Boundary>
        <Drawn {...props} />
      </Boundary>,
    ),
  (a, b) =>
    a.item === b.item &&
    a.index === b.index &&
    a.last === b.last &&
    a.extraData === b.extraData &&
    a.render === b.render &&
    a.separator === b.separator &&
    a.horizontal === b.horizontal,
);

export function nativeRows(List: ListOf) {
  function Rows<T>(
    props: FlumeProps<T> & { listRef?: Ref<FlumeRef<T>>; contexts: readonly AnyContext[] },
  ): ReactElement {
    const { listRef, contexts, nativeRows: _on, ...list } = props;
    const { renderItem, extraData, getItemType, keyExtractor, ItemSeparatorComponent } = props;
    const data = (props.data ?? NO_DATA) as readonly T[];
    const values = contexts.map((context) => use(context));
    const handle = useRef<FlumeRef<Row<T>>>(null);
    const [, again] = useReducer((n: number) => n + 1, 0);

    // The rows as React rows, whose keys and types only new data changes.
    // biome-ignore lint/correctness/useExhaustiveDependencies: a new function for the same data gives the same keys
    const plain = useMemo(
      () =>
        data.map(
          (item, index): Row<T> => ({
            key: String((keyExtractor ?? defaultKey)(item, index)),
            item,
            index,
            type: String(getItemType?.(item, index) ?? 'default'),
          }),
        ),
      [data],
    );

    const held = useRef<{
      root: RowRoot;
      changed: Set<HostNode>;
      rendering: boolean;
      // On its way to the rows it should have around the view.
      extends: boolean;
      // By key: the row as native has it, and the rows a cell cannot show with the item they had.
      rows: Map<string, Row<T>>;
      refused: Map<string, unknown>;
      from: number;
      to: number;
      table: readonly Row<T>[];
      made: readonly unknown[];
    }>(undefined);
    if (held.current === undefined) {
      const changed = new Set<HostNode>();
      const state = {
        root: (createRoot as NonNullable<typeof createRoot>)((rows) => {
          for (const row of rows) changed.add(row);
          // A row whose own state changed.
          if (!state.rendering) again();
        }),
        changed,
        rendering: false,
        extends: false,
        rows: new Map<string, Row<T>>(),
        refused: new Map<string, unknown>(),
        from: 0,
        to: AT_ONCE,
        table: plain,
        made: [] as readonly unknown[],
      };
      held.current = state;
    }
    const state = held.current;

    // Renders the rows from..to now, and takes the trees of the ones that changed. True when native has to hear of it.
    const draw = (from: number, to: number): boolean => {
      state.from = Math.max(0, from);
      state.to = Math.min(plain.length, to);
      const elements: ReactNode[] = [];
      for (let index = state.from; index < state.to; index++) {
        const { key, item } = plain[index] as Row<T>;
        if (state.refused.has(key) && state.refused.get(key) === item) continue;
        elements.push(
          <RenderedRow
            key={key}
            at={key}
            item={item}
            index={index}
            last={index === data.length - 1}
            data={data}
            extraData={extraData}
            render={renderItem as unknown as Render}
            separator={ItemSeparatorComponent}
            horizontal={props.horizontal === true}
          />,
        );
      }
      state.rendering = true;
      try {
        state.root.render(
          contexts.reduceRight<ReactNode>(
            (inside, context, at) => createElement(context, { value: values[at] }, inside),
            elements,
          ),
        );
      } finally {
        state.rendering = false;
      }
      return take();
    };

    const take = (): boolean => {
      let changed = false;
      for (const node of state.changed) {
        const key = node.props.at as string;
        if (!state.root.rows.has(node)) continue;
        const before = state.rows.get(key)?.built;
        try {
          const built = treeOf(node);
          if (before !== undefined && sameTree(before.tree, built.tree)) {
            // Only its handlers are new, which a press finds through the nodes.
            before.presses = built.presses;
            continue;
          }
          state.rows.set(key, { key, item: undefined as T, index: -1, type: '', built });
        } catch (error) {
          if (!(error instanceof NeedsViews)) throw error;
          tell(error.why);
          state.rows.delete(key);
          state.refused.set(key, undefined);
        }
        changed = true;
      }
      state.changed.clear();
      return changed;
    };

    // The rows in view and around it follow the list's inputs in the same render, so no row ever shows an old one.
    const made = [
      plain,
      renderItem,
      extraData,
      ItemSeparatorComponent,
      props.horizontal,
      ...values,
    ];
    const isNew =
      made.length !== state.made.length || made.some((value, at) => value !== state.made[at]);
    let changed = false;
    if (isNew) {
      if (state.made[0] !== plain) prune(state, plain);
      if (state.made[1] !== renderItem || state.made[2] !== extraData) state.refused.clear();
      state.made = made;
      changed = draw(state.from, Math.max(state.to, state.from + AT_ONCE));
    } else if (state.changed.size > 0) changed = take();

    if (isNew || changed) {
      const table = plain.slice();
      let differs = state.table.length !== table.length;
      for (let index = state.from; index < state.to; index++) {
        const row = plain[index] as Row<T>;
        const own = state.rows.get(row.key);
        if (own?.built === undefined) continue;
        if (own.item !== row.item || own.index !== index || own.type === '') {
          state.rows.set(row.key, { ...row, type: NATIVE + row.type, built: own.built });
        }
        table[index] = state.rows.get(row.key) as Row<T>;
      }
      for (let index = 0; !differs && index < table.length; index++)
        differs = table[index] !== state.table[index];
      if (differs) state.table = table;
    }
    const table = state.table;

    // The other rows around the view, a step at a time while idle, and again when the list has come far enough.
    const latest = useRef({ draw, plain });
    latest.current = { draw, plain };
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const extend = useRef(() => {});
    extend.current = () => {
      clearTimeout(timer.current);
      const view = handle.current?.getState();
      const first = Math.max(0, view?.start ?? 0);
      const last = Math.max(first, view?.end ?? 0);
      const from = Math.max(0, first - AHEAD);
      const to = Math.min(plain.length, last + AHEAD);
      const there = from === state.from && to === state.to;
      const close = Math.abs(from - state.from) < MOVED && Math.abs(to - state.to) < MOVED;
      if (there || (close && !state.extends)) {
        state.extends = false;
        return;
      }
      state.extends = true;
      // A step on each side, towards the rows it should have. The ones too far behind go with it.
      const next = (now: number, wanted: number) =>
        now < wanted ? Math.min(wanted, now + STEP) : Math.max(wanted, now - STEP);
      const near = first > state.to || last < state.from;
      const [low, high] = near ? [first, last + 1] : [state.from, state.to];
      const changedNow = latest.current.draw(
        low < from ? from : next(low, from),
        high > to ? to : next(high, to),
      );
      if (changedNow || near) again();
      timer.current = setTimeout(() => extend.current(), 0);
    };
    // biome-ignore lint/correctness/useExhaustiveDependencies: new data can have more rows around the view
    useEffect(() => {
      timer.current = setTimeout(() => extend.current(), 0);
      return () => clearTimeout(timer.current);
    }, [plain]);
    useEffect(
      () => () => {
        clearTimeout(timer.current);
        state.root.unmount();
      },
      [state],
    );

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
        if (id === undefined) return given?.({ item: row.item, index: row.index, id });
        const node = state.rows.get(row.key)?.built?.presses[Number(id)];
        if (node === undefined) return;
        const event = pressEvent(node);
        if (!long) return (node.props.onClick as (event: unknown) => void)(event);
        for (let at = node.fiber.return; at !== null; at = at.return) {
          const handler = typeof at.type === 'string' ? undefined : at.memoizedProps?.onLongPress;
          if (typeof handler === 'function') return handler(event);
        }
      };
    };
    type Viewable = { viewableItems: ViewToken[]; changed: ViewToken[] };
    const viewable = (handler: (info: Viewable) => void) => (info: Viewable) => {
      const own = (tokens: ViewToken[]) =>
        tokens.map((token) => ({ ...token, item: (token.item as Row<T>).item }));
      handler({ ...info, viewableItems: own(info.viewableItems), changed: own(info.changed) });
    };

    const inner = {
      ...list,
      ref: handle,
      data: table,
      ItemSeparatorComponent: undefined,
      keyExtractor: rowKey,
      getItemType: rowType,
      renderItem: (info: CellInfo<Row<T>>) => {
        const { item, index } = info.item;
        const row = renderItem?.({ ...info, item, index, data } as unknown as CellInfo<T>);
        if (!ItemSeparatorComponent || index === data.length - 1) return row;
        const line = createElement(
          ItemSeparatorComponent as ComponentType<object>,
          { leadingItem: item } as object,
        );
        return <View style={props.horizontal ? SIDE : undefined}>{[row, line]}</View>;
      },
      renderCell: treeCell,
      onPress: press(false),
      onLongPress: press(true),
      onViewableItemsChanged:
        props.onViewableItemsChanged && viewable(props.onViewableItemsChanged as never),
      onFirstVisibleItemChanged: (info: { item: Row<T> }) => {
        const given = props.onFirstVisibleItemChanged as ((info: unknown) => void) | undefined;
        given?.({ ...info, item: info.item.item });
        extend.current();
      },
      nativeItem: rowTree,
      nativePrefix: NATIVE,
      pressesById: true,
      itemsAreTrees: props.renderSeparatorCell == null,
    } as unknown as FlumeProps<Row<T>> & FlumeInternals<Row<T>>;
    return createElement(List as ComponentType<typeof inner>, inner);
  }

  return function NativeRows(props: Record<string, unknown>): ReactElement {
    return (
      <Above>
        {(contexts) =>
          createElement(Rows as ComponentType<object>, { ...props, contexts } as object)
        }
      </Above>
    );
  };
}

// Forgets the rows the data no longer has.
function prune<T>(
  state: { rows: Map<string, Row<T>>; refused: Map<string, unknown> },
  plain: readonly Row<T>[],
) {
  const keys = new Set(plain.map((row) => row.key));
  for (const key of state.rows.keys()) if (!keys.has(key)) state.rows.delete(key);
  state.refused.clear();
}

const told = new Set<string>();
function tell(why: string): void {
  if (!isDev || told.has(why)) return;
  told.add(why);
  console.log(`[Flume] nativeRows: a row stays with React, ${why}`);
}

const NO_DATA: readonly never[] = [];
const NO_SEPARATORS = { highlight() {}, unhighlight() {}, updateProps() {} };
const SIDE = { flexDirection: 'row' } as const;

const rowKey = (row: Row<unknown>) => row.key;
const rowType = (row: Row<unknown>) => row.type;
const rowTree = (row: Row<unknown>) => row.built?.tree;

const treeCell = (tree: CellNode) => {
  'worklet';
  return tree;
};
