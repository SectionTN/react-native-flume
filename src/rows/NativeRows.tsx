import {
  Component,
  type ComponentType,
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  use,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  version,
} from 'react';
import { Dimensions } from 'react-native';
import { hasOwnKey } from '../data';
import { isDev } from '../dev';
import { sizeOf } from '../measure';
import { openingOf, openingWindow, opensAtRow, stacksFromBottom } from '../opening';
import { ascendingIndices, gapsOf, isMasonry, listPadding, resolvePadding } from '../props';
import type { SeparatorLinks, SeparatorOf } from '../separators';
import { gridRowsOf, spansOf } from '../spans';
import type {
  CellImageNews,
  CellInfo,
  CellLayoutNews,
  CellNode,
  CellTextLinesNews,
  FlumeInternals,
  FlumeProps,
  FlumeRef,
  PressInfo,
  PressPoint,
  SeparatorProps,
  ViewToken,
} from '../types';
import { tellLayout, tellLines } from './layouts';
import {
  type AnyContext,
  drawnFrom,
  type Lines,
  Mirror,
  NATIVE,
  Prepared,
  type Render,
  type Row,
  rowsOf,
  type Shown,
} from './prepared';
import { type Fiber, rowRenderer } from './renderer';
import { pressEvent, Touches, tellImage } from './touches';
import { presserOf } from './tree';

// Draws the rows of renderItem as cells. React runs the rows around the view in a renderer that makes no views, and native gets the
// tree of each. A row a cell cannot show is the React row it would be without this.

type ListOf = <T>(
  props: FlumeProps<T> & FlumeInternals<T> & { ref?: Ref<FlumeRef<T>> },
) => ReactElement;

// Made once, by the first list that asks. Null for a React the rows cannot run on.
let renderer: ReturnType<typeof rowRenderer> | undefined;
export function canRunRows(): boolean {
  if (renderer === undefined) {
    renderer = rowRenderer();
    if (renderer === null && isDev) {
      console.error(
        `[Flume] nativeRows does not know React ${version} yet. The rows stay React rows.`,
      );
    }
  }
  return renderer !== null;
}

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

// pressNext is on the end of a touch whose press comes right after it.
type Touched<T> = PressInfo<T> & { at?: PressPoint; pressNext?: boolean };
type AnyHandler = ((...args: unknown[]) => unknown) | null | undefined;
type Viewable = { viewableItems: ViewToken[]; changed: ViewToken[] };

const itemOf = (row: unknown) => (row as Row<unknown>).item;
const withItems = (tokens: ViewToken[]) =>
  tokens.map((token) => ({ ...token, item: itemOf(token.item) }));
const withItem = (handler: AnyHandler) =>
  handler && ((info: { item: unknown }) => handler({ ...info, item: itemOf(info.item) }));
const viewable = (handler: AnyHandler) =>
  handler &&
  ((info: Viewable) =>
    handler({
      ...info,
      viewableItems: withItems(info.viewableItems),
      changed: withItems(info.changed),
    }));

// The app's callback, given the app's item where the list has a row. The same callback gives the same function.
const useWrapped = <F, W>(handler: F, wrap: (handler: NonNullable<F>) => W) =>
  // biome-ignore lint/correctness/useExhaustiveDependencies: every wrap is the same on each render
  useMemo(() => (handler == null ? handler : wrap(handler)), [handler]);

export function nativeRows(List: ListOf) {
  function Rows<T>(
    props: FlumeProps<T> & { listRef?: Ref<FlumeRef<T>>; contexts: readonly AnyContext[] },
  ): ReactElement {
    const { listRef, contexts, nativeRows: _on, ...rest } = props;
    const { renderItem, extraData, getItemType, keyExtractor } = props;
    const data = (props.data ?? NO_DATA) as readonly T[];
    const values = contexts.map((context) => use(context));
    const handle = useRef<FlumeRef<Row<T>>>(null);
    const [shown, show] = useState<Shown<T> | null>(null);
    const [prepared] = useState(
      () => new Prepared<T>(renderer as NonNullable<typeof renderer>, contexts, show),
    );
    // biome-ignore lint/correctness/useExhaustiveDependencies: the rows before say only which ones are the same
    const plain = useMemo(
      () => rowsOf(data, keyExtractor, getItemType, shown?.from.plain ?? NO_DATA),
      [data, keyExtractor, getItemType],
    );
    const stable = useMemo(
      () => keyExtractor != null || Array.from(data).every(hasOwnKey),
      [data, keyExtractor],
    );
    const { horizontal = false, inverted = false, numColumns = 1 } = props;
    const given = (isMasonry(props) ? null : (props.ItemSeparatorComponent ?? null)) as unknown;
    const separator = given as SeparatorOf | null;
    const lines = useMemo<Lines | null>(
      () =>
        separator === null
          ? null
          : { separator, inverted: inverted === true, horizontal: horizontal === true },
      [separator, inverted, horizontal],
    );
    const { stickyHeaderIndices, overrideItemLayout } = props;
    const columns = horizontal ? 1 : numColumns;
    const lined = lines !== null;
    const lastLine = useMemo(() => {
      if (!lined) return 0;
      const spans = spansOf(data, overrideItemLayout, columns, extraData);
      return gridRowsOf(
        data.length,
        columns,
        ascendingIndices(stickyHeaderIndices ?? undefined),
        spans,
      ).last;
    }, [lined, data, columns, stickyHeaderIndices, overrideItemLayout, extraData]);
    const render = renderItem as unknown as Render;
    const inputs = { plain, render, extraData, values, lines, lastLine };
    const ready = shown !== null && drawnFrom(shown, inputs);

    const varies = isMasonry(props) || (columns > 1 && overrideItemLayout != null);
    const fromBottom = stacksFromBottom(
      props.maintainVisibleContentPosition,
      inverted === true,
      horizontal === true,
      columns,
    );
    // The list opens somewhere once, with its first data.
    const filled = useRef(false);
    // The rows run once the list is there. What they give comes in a second render, and React Native shows the two as one.
    useLayoutEffect(() => {
      prepared.start();
      return () => prepared.stop();
    }, [prepared]);
    useLayoutEffect(() => {
      Object.assign(prepared.shared, { data, extraData, render: renderItem });
      prepared.sizeAt = (index) => {
        // A row can take more columns, and native has only the places of the data it shows.
        if (columns > 1 && overrideItemLayout) return undefined;
        // Rows in one column are all as wide.
        const layout = handle.current?.getLayout(columns === 1 ? 0 : index);
        if (layout === undefined) return undefined;
        return horizontal ? [Number.NaN, layout.height] : [layout.width, Number.NaN];
      };
      prepared.room = () => {
        const size = sizeOf(handle.current?.getNativeScrollRef());
        // The rows of a list without a height size it, and all of them count then.
        const opening = filled.current ? NO_OPENING : openingOf(props, data.length);
        if (varies || !opensAtRow(opening) || !size || !(size.width > 0 && size.height > 0))
          return undefined;
        const screen = Dimensions.get('window');
        const { top, left, bottom, right } = resolvePadding(listPadding(props), size.width);
        const { crossGap, laneInsetStart, laneInsetEnd } = gapsOf(props, !!horizontal, columns);
        const line = size.width - left - right - laneInsetStart - laneInsetEnd;
        const width = Math.max(0, line - crossGap * (columns - 1)) / columns;
        return {
          opening,
          rowsOf: (rows) => openingWindow(opening, data.length, fromBottom, -1, columns, rows),
          size: horizontal
            ? [Number.NaN, Math.max(0, size.height - top - bottom)]
            : [width, Number.NaN],
          length: horizontal ? screen.width : screen.height,
          columns,
          horizontal: horizontal === true,
          inverted: inverted === true,
        };
      };
      prepared.follow(inputs);
      if (data.length > 0) filled.current = true;
    });
    // The scrolls an effect of the app asks for before the list has the rows it was given. Null when it has them.
    const early = useRef<(() => void)[] | null>(null);
    useLayoutEffect(() => {
      const asked = early.current ?? [];
      early.current = ready ? null : asked;
      if (ready) for (const scroll of asked) scroll();
    });

    // The other rows around the view, a step at a time while idle, and again when the list has come far enough.
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const [opened, setOpened] = useState(false);
    const extend = useCallback(() => {
      clearTimeout(timer.current);
      const view = handle.current?.getState();
      if (view === undefined) return;
      if (prepared.step(view)) timer.current = setTimeout(extend, 0);
      if (view.end >= 0) setOpened(true);
    }, [prepared]);
    // biome-ignore lint/correctness/useExhaustiveDependencies: new data can have more rows around the view
    useEffect(() => {
      timer.current = setTimeout(extend, 0);
      return () => clearTimeout(timer.current);
    }, [plain, extend]);
    useImperativeHandle(listRef, () => {
      const inner = handle.current as FlumeRef<Row<T>>;
      const indexOf = (item: T) => Array.prototype.indexOf.call(data, item);
      const own = {
        getState: () => ({ ...inner.getState(), data }),
        scrollToItem: ({ item, ...how }: { item: T }) => {
          const index = indexOf(item);
          return index < 0 ? Promise.resolve() : inner.scrollToIndex({ index, ...how });
        },
        scrollItemIntoView: ({ item, ...how }: { item: T }) => {
          const row = prepared.rowAt(indexOf(item));
          return row === undefined
            ? Promise.resolve()
            : inner.scrollItemIntoView({ item: row, ...how });
        },
      };
      return new Proxy(inner, {
        get: (target, name) => {
          const call = Reflect.get(name in own ? own : target, name);
          const waiting = early.current;
          if (waiting === null || typeof call !== 'function' || !/^scroll/.test(String(name)))
            return call;
          return (...args: unknown[]) =>
            new Promise<void>((done) => waiting.push(() => done(call(...args))));
        },
      }) as unknown as FlumeRef<T>;
    }, [data, prepared]);

    const [touches] = useState(() => new Touches());
    // The pressable the last finger went down on, and the end of its touch once that waits for its press.
    const finger = useRef<{ id?: string; end?: { at?: PressPoint } }>({});
    const touched = ({ item: { key }, id, at }: Touched<Row<T>>) => {
      const node = id === undefined ? undefined : prepared.nodeOf(key, id);
      if (node === undefined || id === undefined) return;
      prepared.hold(key);
      finger.current = { id };
      touches.in(node, id, prepared.followed(key, id), at);
    };
    // A press can end after a finger is on another row, which has to stay as it is.
    const letGo = (id: string) => {
      if (id !== finger.current.id) return false;
      finger.current = {};
      return prepared.letGo();
    };
    const released = ({ id, at, pressNext }: Touched<Row<T>>) => {
      if (id === undefined) return;
      // React Native calls both handlers at once, before it renders what the first one changed.
      if (pressNext) {
        if (id === finger.current.id) finger.current.end = { at };
        else touches.out(id, at);
        return;
      }
      if (id === finger.current.id) prepared.learn();
      touches.out(id, at);
      letGo(id);
    };
    const press = (long: boolean) => {
      const given = (long ? props.onLongPress : props.onPress) as AnyHandler;
      return ({ item: row, id, at }: Touched<Row<T>>) => {
        if (id === undefined) {
          given?.({ item: row.item, index: row.index, id });
          return;
        }
        const end = id === finger.current.id ? finger.current.end : undefined;
        const node = prepared.nodeOf(row.key, id);
        if (node === undefined) {
          if (end !== undefined) letGo(id);
          return;
        }
        if (id === finger.current.id) prepared.learn();
        const event = pressEvent(node.instance, at);
        if (long) {
          (presserOf(node)?.onLongPress as AnyHandler)?.(event);
          // No press can follow, so what the handler asks of the view need not wait. The finger is off the cell once React has the row.
          if (letGo(id)) touches.out(id, at);
        } else if (!touches.press(id, at)) {
          if (end !== undefined) touches.out(id, end.at);
          (node.props.onClick as AnyHandler)?.(event);
        }
        if (end !== undefined) letGo(id);
      };
    };
    const drawn = useCallback(
      (info: CellInfo<Row<T>>) => {
        const { item, index, nodes } = info.item;
        if (nodes !== undefined) return <Mirror node={nodes} />;
        return renderItem?.({ ...info, item, index, data: prepared.shared.data } as CellInfo<T>);
      },
      [renderItem, prepared],
    );
    const takeLinks = useCallback(
      (links: SeparatorLinks) => {
        prepared.shared.links = links;
      },
      [prepared],
    );
    const { onFirstVisibleItemChanged } = props;
    const heard = ({ key, id, ...news }: CellImageNews) => {
      const node = prepared.nodeOf(key, id);
      if (node !== undefined) tellImage(node, news);
    };
    const read = ({ key, id, lines }: CellTextLinesNews) => {
      const node = prepared.nodeOf(key, id);
      if (node !== undefined) tellLines(node, lines, 'screen');
    };
    const placed = ({ key, id, x, y, width, height }: CellLayoutNews) => {
      const node = prepared.nodeOf(key, id);
      if (node !== undefined) tellLayout(node, [x, y, width, height], 'screen');
    };

    const inner = {
      ...rest,
      ref: handle,
      data: ready ? shown.table : NO_DATA,
      ListEmptyComponent: ready ? props.ListEmptyComponent : undefined,
      keyExtractor: rowKey,
      getItemType: rowType,
      stableKeys: stable && (props as FlumeInternals<T>).stableKeys !== false,
      renderItem: drawn,
      renderCell: treeCell,
      onPress: press(false),
      onLongPress: press(true),
      onPressIn: touched,
      onPressOut: released,
      onViewableItemsChanged: viewable(props.onViewableItemsChanged as AnyHandler),
      viewabilityConfigCallbackPairs: useWrapped(props.viewabilityConfigCallbackPairs, (pairs) =>
        pairs.map((pair) => ({
          ...pair,
          onViewableItemsChanged: viewable(pair.onViewableItemsChanged as AnyHandler),
        })),
      ),
      onStickyHeaderChange: withItem(props.onStickyHeaderChange as AnyHandler),
      overrideItemLayout: useWrapped(
        props.overrideItemLayout,
        (override) =>
          (layout: object, row: Row<T>, index: number, columns: number, extra: unknown) =>
            override(layout, row.item, index, columns, extra),
      ),
      getFixedItemSize: useWrapped(
        props.getFixedItemSize,
        (size) => (row: Row<T>, index: number) => size(row.item, index, row.kind),
      ),
      getItemLayout: useWrapped(
        props.getItemLayout,
        (layout) => (_rows: unknown, index: number) => layout(prepared.shared.data as T[], index),
      ),
      onFirstVisibleItemChanged: (info: { item: unknown }) => {
        withItem(onFirstVisibleItemChanged as AnyHandler)?.(info);
        extend();
      },
      nativeItem: rowTree,
      nativePrefix: NATIVE,
      pressesById: true,
      onCellImage: heard,
      onCellLayout: placed,
      onCellTextLines: read,
      giveLinks: takeLinks,
      openingRows: prepared.opened,
      // React would render the rows past the screen, which are cells a moment later.
      drawDistance: opened || prepared.opened === undefined ? props.drawDistance : 0,
      ItemSeparatorComponent: useWrapped(separator, ofItems),
      itemsAreTrees: props.renderSeparatorCell == null,
    } as unknown as FlumeProps<Row<T>> & FlumeInternals<Row<T>>;
    const list = createElement(List as ComponentType<typeof inner>, inner);
    const last = useRef<ReactElement>(undefined);
    useLayoutEffect(() => {
      if (ready) last.current = list;
    });
    // Until its rows are ready, a list keeps what it shows, and one that mounts has no rows.
    return ready ? list : (last.current ?? list);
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

const NO_DATA: readonly never[] = [];
const NO_OPENING = { kind: 'none' } as const;

// The app's separator for the rows React draws, given the app's items.
const ofItems = (separator: SeparatorOf): SeparatorOf => {
  if (isValidElement(separator)) return separator;
  const Given = separator as ComponentType<SeparatorProps<unknown>>;
  return ({ leadingItem, trailingItem, ...sent }) => (
    <Given
      {...sent}
      leadingItem={itemOf(leadingItem)}
      trailingItem={trailingItem === undefined ? undefined : itemOf(trailingItem)}
    />
  );
};

const rowKey = (row: Row<unknown>) => row.key;
const rowType = (row: Row<unknown>) => row.type;
const rowTree = (row: Row<unknown>) => row.built?.tree;

const treeCell = (tree: CellNode) => {
  'worklet';
  return tree;
};
