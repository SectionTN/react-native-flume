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
import {
  FAILED,
  type Fiber,
  type HostNode,
  ROW,
  type RowRoot,
  rowRenderer,
  type TextNode,
} from './renderer';
import { type Built, NeedsViews, sameValue, treeOf } from './tree';

// Draws the rows of renderItem as cells. React runs the rows around the view in a renderer that makes no views, and native gets the
// tree of each. A row a cell cannot show is the React row it would be without this.

type Row<T> = {
  key: string;
  item: T;
  index: number;
  type: string;
  built?: Built;
  // The nodes of a row that was a cell and holds state a new React row would not have.
  nodes?: HostNode;
};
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
// How far from the view a row that React has shown turns native, so nobody sees it change.
const FAR = 24;
// Rows of one type to try before the type is left to React.
const TRIES = 3;
// Prepared rows go to native in one update, unless the view is this close to the last ones it has.
const CLOSE = 30;

const told = new Set<string>();

// Made once, by the first list that asks. Null when the app does not have react-reconciler.
let renderer: ReturnType<typeof rowRenderer> | undefined;
export function canRunRows(): boolean {
  if (renderer === undefined) renderer = rowRenderer();
  if (renderer === null && isDev && !told.has('')) {
    told.add('');
    console.error(
      '[Flume] nativeRows needs the package react-reconciler, in the version for your React: 0.33 for React 19.2. The rows stay React rows without it.',
    );
  }
  return renderer !== null;
}

// What a handler written for React Native gets, as native tells only which row was pressed.
const pressEvent = (target: HostNode) => ({
  currentTarget: target,
  target,
  nativeEvent: {},
  preventDefault() {},
  stopPropagation() {},
  persist() {},
});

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

// The views of a row from its nodes, so the state stays in the renderer that has it.
const Mirror = ({ node }: { node: HostNode }): ReactNode => {
  const drawn = (child: HostNode | TextNode, at: number): ReactNode =>
    'text' in child
      ? child.text
      : createElement(
          child.type,
          {
            ...child.props,
            key: at,
            ref: (view: unknown) => {
              child.view = view;
            },
          },
          ...child.children.map(drawn),
        );
  return node.children.map(drawn);
};

// What every row reads and no row gets as a prop: a development build of React compares props in depth, and data is long.
type Shared = {
  data: unknown;
  extraData: unknown;
  render: Render;
  separator: unknown;
  horizontal: boolean;
};
type RowProps = {
  at: string;
  kind: string;
  item: unknown;
  index: number;
  last: boolean;
  shared: Shared;
};

const Drawn = ({ item, index, last, shared }: RowProps): ReactNode => {
  const { data, extraData, render, separator, horizontal } = shared;
  const row = render({ item, index, target: 'Cell', extraData, data, separators: NO_SEPARATORS });
  if (!separator || last) return row;
  const line = createElement(
    separator as ComponentType<object>,
    { highlighted: false, leadingItem: item } as object,
  );
  return horizontal ? <View style={SIDE}>{[row, line]}</View> : [row, line];
};

// Rendered again for the reasons a React row of the list is: its item, its place, or a new look. New data alone is none.
const RenderedRow = memo((props: RowProps & { look: number }) =>
  createElement(
    ROW,
    { at: props.at, kind: props.kind },
    <Boundary>
      <Drawn {...props} />
    </Boundary>,
  ),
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
      // By key: the rows as native has them, and the ones a cell cannot show.
      rows: Map<string, Row<T>>;
      refused: Set<string>;
      // By type: how many rows a cell could not show, while it has shown none.
      misses: Map<string, number>;
      // The places of rows the view showed as React rows, which stay so while they are near it.
      shown: Map<string, number>;
      // The table lacks what the renderer has.
      behind: boolean;
      from: number;
      to: number;
      // The from and to of the rows native has.
      sent: [number, number];
      table: readonly Row<T>[];
      made: readonly unknown[];
      shared: Shared;
      // Counts the looks: renderItem, extraData, separators and direction.
      look: number;
      stop: ReturnType<typeof setTimeout> | undefined;
      stopped: boolean;
    }>(undefined);
    if (held.current === undefined) {
      const changed = new Set<HostNode>();
      const state = {
        root: (renderer as NonNullable<typeof renderer>)((rows) => {
          for (const row of rows) changed.add(row);
          // A row whose own state changed.
          if (!state.rendering) again();
        }),
        changed,
        rendering: false,
        extends: false,
        rows: new Map<string, Row<T>>(),
        refused: new Set<string>(),
        misses: new Map<string, number>(),
        shown: new Map<string, number>(),
        behind: false,
        from: 0,
        to: AT_ONCE,
        sent: [0, 0] as [number, number],
        table: plain,
        made: [] as readonly unknown[],
        shared: {} as Shared,
        look: 0,
        stop: undefined as ReturnType<typeof setTimeout> | undefined,
        stopped: false,
      };
      held.current = state;
    }
    const state = held.current;

    // Renders the rows from..to now, and takes the trees of the ones that changed.
    const draw = (from: number, to: number) => {
      state.from = Math.max(0, from);
      state.to = Math.min(plain.length, to);
      const elements: ReactNode[] = [];
      for (let index = state.from; index < state.to; index++) {
        const { key, item, type } = plain[index] as Row<T>;
        if ((state.misses.get(type) ?? 0) >= TRIES) continue;
        if (state.shown.has(key) || state.refused.has(key)) continue;
        elements.push(
          <RenderedRow
            key={key}
            at={key}
            kind={type}
            item={item}
            index={index}
            last={index === data.length - 1}
            shared={state.shared}
            look={state.look}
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
      take();
    };

    const take = () => {
      for (const node of state.changed) {
        const key = node.props.at as string;
        if (!state.root.rows.has(node)) continue;
        const before = state.rows.get(key);
        const row = { key, item: undefined as T, index: -1, type: '' };
        try {
          const built = treeOf(node);
          if (before?.built !== undefined && sameValue(before.built.tree, built.tree)) {
            // Only its handlers are new, which a press finds through the nodes.
            before.built.presses = built.presses;
            continue;
          }
          state.rows.set(key, { ...row, built });
          state.misses.set(node.props.kind as string, Number.NEGATIVE_INFINITY);
        } catch (error) {
          if (!(error instanceof NeedsViews)) throw error;
          tell(error.why);
          if (before !== undefined && !error.failed) state.rows.set(key, { ...row, nodes: node });
          else {
            state.rows.delete(key);
            state.refused.add(key);
            const type = node.props.kind as string;
            state.misses.set(type, (state.misses.get(type) ?? 0) + 1);
          }
        }
        state.behind = true;
      }
      state.changed.clear();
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
    if (isNew) {
      if (state.made[0] !== plain) prune(state, plain);
      // The rows React no longer runs have the old look.
      if (
        made.length !== state.made.length ||
        made.some((value, at) => at > 0 && value !== state.made[at])
      ) {
        for (const { key, index } of state.rows.values()) {
          if (index < state.from || index >= state.to) state.rows.delete(key);
        }
      }
      if (state.made.length === 0 || [1, 2, 3, 4].some((at) => made[at] !== state.made[at]))
        state.look++;
      state.made = made;
      state.shared.data = data;
      state.shared.extraData = extraData;
      state.shared.render = renderItem as unknown as Render;
      state.shared.separator = ItemSeparatorComponent;
      state.shared.horizontal = props.horizontal === true;
      draw(state.from, Math.max(state.to, state.from + AT_ONCE));
      state.behind = true;
    } else if (state.changed.size > 0) take();

    if (state.behind) {
      state.behind = false;
      const table = plain.slice();
      let differs = state.table.length !== table.length;
      state.sent = [state.from, state.to];
      for (let index = state.from; index < state.to; index++) {
        const row = plain[index] as Row<T>;
        const own = state.rows.get(row.key);
        if (own === undefined) continue;
        if (own.item !== row.item || own.index !== index || own.type === '') {
          const { built, nodes } = own;
          const type = built === undefined ? row.type : NATIVE + row.type;
          state.rows.set(row.key, { ...row, type, built, nodes });
        }
      }
      // A cell that React no longer runs keeps what it showed last.
      for (const own of state.rows.values()) {
        if (plain[own.index]?.key === own.key && !state.shown.has(own.key)) table[own.index] = own;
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
      // Native tells the first row in view once it has one.
      if (view === undefined || view.end < 0) return;
      const { start: first, end: last } = view;
      const { plain, draw } = latest.current;
      for (const [key, at] of state.shown) {
        if (at < first - FAR || at > last + FAR) state.shown.delete(key);
      }
      for (let index = first; index <= last && index < plain.length; index++) {
        const row = state.table[index];
        if (
          row !== undefined &&
          row.type === (plain[index] as Row<T>).type &&
          row.nodes === undefined
        ) {
          state.shown.set(row.key, index);
        }
      }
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
      draw(low < from ? from : next(low, from), high > to ? to : next(high, to));
      state.behind = true;
      const [sentFrom, sentTo] = state.sent;
      const done = state.from === from && state.to === to;
      const needed =
        (state.from < sentFrom && first - sentFrom < CLOSE) ||
        (state.to > sentTo && sentTo - last < CLOSE);
      if (done || near || needed) again();
      timer.current = setTimeout(() => extend.current(), 0);
    };
    // biome-ignore lint/correctness/useExhaustiveDependencies: new data can have more rows around the view
    useEffect(() => {
      timer.current = setTimeout(() => extend.current(), 0);
      return () => clearTimeout(timer.current);
    }, [plain]);
    // StrictMode and a hidden Activity clean up a list that stays, so the rows stop a moment later, and start again when it returns.
    useEffect(() => {
      clearTimeout(state.stop);
      if (state.stopped) {
        state.stopped = false;
        again();
      }
      return () => {
        clearTimeout(timer.current);
        state.stop = setTimeout(() => {
          state.stopped = true;
          state.made = [];
          state.root.unmount();
        }, 0);
      };
    }, [state]);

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
        if (info.item.nodes !== undefined) return <Mirror node={info.item.nodes} />;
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
  state: {
    rows: Map<string, Row<T>>;
    refused: Set<string>;
    shown: Map<string, number>;
    from: number;
    to: number;
  },
  plain: readonly Row<T>[],
) {
  const places = new Map(plain.map((row) => [row.key, row.index]));
  for (const [key, row] of state.rows) {
    const index = places.get(key);
    const runs = index !== undefined && index >= state.from && index < state.to;
    // React draws the ones it runs again. Another cell has only the item it was drawn for.
    if (index === undefined || (!runs && plain[index]?.item !== row.item)) state.rows.delete(key);
    else if (!runs && index !== row.index) state.rows.set(key, { ...row, index });
  }
  for (const key of state.refused) if (!places.has(key)) state.refused.delete(key);
  for (const key of state.shown.keys()) {
    const at = places.get(key);
    if (at === undefined) state.shown.delete(key);
    else state.shown.set(key, at);
  }
}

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
