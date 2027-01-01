import {
  type ComponentType,
  createElement,
  Fragment,
  forwardRef,
  isValidElement,
  memo,
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, View } from 'react-native';
import { defaultKey } from './data';
import { isDev } from './dev';
import { Flume } from './Flume';
import { unneededProps } from './foreign';
import {
  flattenSections,
  rowOfFlatIndex,
  rowOfLocation,
  type SectionItemRow,
  type SectionRow,
  type SectionTable,
  sectionCell,
} from './sections';
import { withTag } from './tag';
import type {
  CellInfo,
  CellNode,
  CellPartProps,
  CellRendererProps,
  FlumeInternals,
  FlumeProps,
  FlumeRef,
  PressInfo,
  RowScroll,
  Separators,
  ViewabilityConfig,
  ViewToken,
} from './types';
import { useSameWorklet } from './worklets';

// biome-ignore lint/suspicious/noExplicitAny: React Native's default, so a section's own fields need no type
export type DefaultSectionT = { [key: string]: any };

// biome-ignore lint/suspicious/noExplicitAny: a separator reads the props it wants, as in React Native
type SeparatorComponent = ComponentType<any> | ReactElement | null;

export type SectionBase<ItemT, SectionT = DefaultSectionT> = {
  data: readonly ItemT[];
  // Keeps the rows of a section when sections move. The section's index without it.
  key?: string;
  // These replace the list's own for this section. A method over React Native's fields, so its own types fit.
  renderItem?(
    info: Pick<
      SectionListRenderItemInfo<ItemT, SectionT>,
      'item' | 'index' | 'section' | 'separators'
    >,
  ): ReactElement | null;
  ItemSeparatorComponent?: SeparatorComponent;
  keyExtractor?(item: ItemT, index: number): string;
};

export type SectionListData<ItemT, SectionT = DefaultSectionT> = SectionBase<ItemT, SectionT> &
  SectionT;

// React Native's info with the fields Flume adds. The index and the data are the section's.
export type SectionListRenderItemInfo<ItemT, SectionT = DefaultSectionT> = Omit<
  CellInfo<ItemT>,
  'data'
> & {
  data: readonly ItemT[];
  section: SectionListData<ItemT, SectionT>;
};

export type SectionListRenderItem<ItemT, SectionT = DefaultSectionT> = (
  info: SectionListRenderItemInfo<ItemT, SectionT>,
) => ReactElement | null;

// React Native's: a header or a footer has no index, and the section is its item whatever the type says.
export type SectionViewToken<ItemT, SectionT = DefaultSectionT> = Omit<
  ViewToken<ItemT>,
  'index'
> & { index: number | null; section: SectionListData<ItemT, SectionT> };

type SectionViewableHandler<ItemT, SectionT> = (info: {
  viewableItems: SectionViewToken<ItemT, SectionT>[];
  changed: SectionViewToken<ItemT, SectionT>[];
}) => void;

export type SectionViewabilityConfigCallbackPair<ItemT, SectionT = DefaultSectionT> = {
  viewabilityConfig?: ViewabilityConfig | null;
  onViewableItemsChanged?: SectionViewableHandler<ItemT, SectionT> | null;
};

type SectionField<Name, Value> = Name extends 'data' | keyof SectionBase<unknown>
  ? never
  : NonNullable<Value> extends ((...args: never[]) => unknown) | ReactElement
    ? never
    : Name;

// What a worklet header or footer gets: the section without its items, functions and React elements.
export type SectionHead<SectionT = DefaultSectionT> = {
  [Name in keyof SectionT as SectionField<Name, SectionT[Name]>]: SectionT[Name];
} & { key?: string };

export type SectionListPressInfo<ItemT, SectionT = DefaultSectionT> = {
  item: ItemT;
  // Inside the section.
  index: number;
  section: SectionListData<ItemT, SectionT>;
  // Of the cell.pressable that was pressed, or undefined for the row itself.
  id?: string;
};

export type SectionPressInfo<ItemT, SectionT = DefaultSectionT> = {
  section: SectionListData<ItemT, SectionT>;
  part: 'header' | 'footer';
  id?: string;
};

// What a React part of a worklet row gets. In a section's header or footer there is no item.
export type SectionCellPartProps<ItemT, SectionT = DefaultSectionT> = {
  section: SectionListData<ItemT, SectionT>;
  item?: ItemT;
  index?: number;
  extraData?: unknown;
};

// What counts or names flat rows has no meaning over sections.
type FlatProps =
  | 'data'
  | 'renderItem'
  | 'ListItemComponent'
  | 'renderCell'
  | 'reactCells'
  | 'onPress'
  | 'onLongPress'
  | 'onPressIn'
  | 'onPressOut'
  | 'getItemType'
  | 'getItemLayout'
  | 'getFixedItemSize'
  | 'numColumns'
  | 'masonry'
  | 'optimizeItemArrangement'
  | 'overrideItemLayout'
  | 'columnWrapperStyle'
  | 'stickyHeaderIndices'
  | 'onChangeStickyIndex'
  | 'onStickyHeaderChange'
  | 'onFirstVisibleItemChanged'
  | 'snapToIndices'
  | 'initialScrollIndex'
  | 'initialScrollIndexParams'
  | 'ItemSeparatorComponent'
  | 'onViewableItemsChanged'
  | 'viewabilityConfigCallbackPairs';

export type SectionListProps<ItemT, SectionT = DefaultSectionT> = Omit<
  FlumeProps<ItemT>,
  FlatProps
> & {
  sections: readonly SectionListData<ItemT, SectionT>[];
  renderItem?: ((info: SectionListRenderItemInfo<ItemT, SectionT>) => ReactNode) | null;
  renderSectionHeader?: ((info: { section: SectionListData<ItemT, SectionT> }) => ReactNode) | null;
  renderSectionFooter?: ((info: { section: SectionListData<ItemT, SectionT> }) => ReactNode) | null;
  // Worklets that draw natively, in place of renderItem, renderSectionHeader and renderSectionFooter.
  renderCell?: ((item: ItemT) => CellNode) | null;
  renderSectionHeaderCell?: ((section: SectionHead<SectionT>) => CellNode) | null;
  renderSectionFooterCell?: ((section: SectionHead<SectionT>) => CellNode) | null;
  // A press on an item renderCell drew. React rows handle their own.
  onPress?: ((info: SectionListPressInfo<ItemT, SectionT>) => void) | null;
  onLongPress?: ((info: SectionListPressInfo<ItemT, SectionT>) => void) | null;
  onPressIn?: ((info: SectionListPressInfo<ItemT, SectionT>) => void) | null;
  onPressOut?: ((info: SectionListPressInfo<ItemT, SectionT>) => void) | null;
  // A press on a worklet header or footer.
  onSectionPress?: ((info: SectionPressInfo<ItemT, SectionT>) => void) | null;
  // The section whose header became the pinned one, and its index in sections.
  onStickyHeaderChange?:
    | ((info: { section: SectionListData<ItemT, SectionT>; index: number }) => void)
    | null;
  // Between the items of a section.
  ItemSeparatorComponent?: SeparatorComponent;
  // Before the first item of a section and after its last one.
  SectionSeparatorComponent?: SeparatorComponent;
  // On by default on iOS and off on Android, as in React Native.
  stickySectionHeadersEnabled?: boolean;
  // Counts a header and a footer for every section, whether they are drawn or not, as in React Native.
  initialScrollIndex?: number | null;
  getItemType?:
    | ((
        item: ItemT,
        index: number,
        section: SectionListData<ItemT, SectionT>,
      ) => string | number | null | undefined)
    | null;
  onViewableItemsChanged?: SectionViewableHandler<ItemT, SectionT> | null;
  viewabilityConfigCallbackPairs?:
    | readonly SectionViewabilityConfigCallbackPair<ItemT, SectionT>[]
    | null;
  /** @deprecated Flume lays rows out natively and does not use this. */
  getItemLayout?: (
    data: SectionListData<ItemT, SectionT>[] | null,
    index: number,
  ) => { length: number; offset: number; index: number };
  /** @deprecated Flume lays rows out natively and does not use this. */
  legacyImplementation?: boolean;
};

const REF_METHODS = [
  'scrollToOffset',
  'scrollToEnd',
  'scrollToTop',
  'setNativeProps',
  'recordInteraction',
  'cancelScroll',
  'flashScrollIndicators',
  'getScrollResponder',
  'getNativeScrollRef',
  'getScrollableNode',
  'getAnimatableRef',
  'getAbsoluteLastScrollOffset',
  'getFirstItemOffset',
  'getWindowSize',
  'getChildContainerDimensions',
] as const satisfies readonly (keyof FlumeRef)[];

// Item 0 of a section is its header and the one after its last item its footer, as in React Native.
export type SectionListScrollParams = {
  sectionIndex: number;
  itemIndex: number;
  animated?: boolean | null;
  viewOffset?: number;
  viewPosition?: number;
};

export type SectionListRef = Pick<FlumeRef, (typeof REF_METHODS)[number]> & {
  // An item lands under its pinned header. Resolves as scrollToIndex does.
  scrollToLocation(params: SectionListScrollParams): Promise<void>;
};

type Update = (props: Record<string, unknown>) => void;

// The separators on screen by the row they belong to and their side of it.
function createSeparators() {
  const updates = new Map<string, Set<Update>>();
  const send = (id: string, props: object) => {
    for (const update of updates.get(id) ?? []) update({ ...props });
  };
  return {
    // A pinned row has a second copy, so an id can have two separators.
    register(id: string, update: Update) {
      const set = updates.get(id) ?? new Set<Update>();
      updates.set(id, set);
      set.add(update);
      return () => {
        set.delete(update);
        if (set.size === 0 && updates.get(id) === set) updates.delete(id);
      };
    },
    // The separator above the first item is its own. Above any other it is the one of the item before.
    of(row: SectionItemRow<unknown, unknown>): Separators {
      const leading = row.before === undefined ? `${row.key}:leading` : `${row.before}:trailing`;
      const trailing = `${row.key}:trailing`;
      const highlight = (highlighted: boolean) => {
        send(leading, { highlighted });
        send(trailing, { highlighted });
      };
      return {
        highlight: () => highlight(true),
        unhighlight: () => highlight(false),
        updateProps: (select, props) => send(select === 'leading' ? leading : trailing, props),
      };
    },
  };
}
type SeparatorRegistry = ReturnType<typeof createSeparators>;

type SeparatorProps = {
  component: ComponentType<Record<string, unknown>>;
  id: string;
  registry: SeparatorRegistry;
  given: Record<string, unknown>;
};

// Holds what highlight and updateProps sent, so they render the separator alone.
function SeparatorView({ component, id, registry, given }: SeparatorProps): ReactElement {
  const [sent, setSent] = useState<Record<string, unknown>>({});
  useLayoutEffect(
    () => registry.register(id, (update) => setSent((current) => ({ ...current, ...update }))),
    [registry, id],
  );
  return createElement(component, { highlighted: false, ...given, ...sent });
}
const Separator = memo(SeparatorView, (a, b) => {
  const same = a.component === b.component && a.id === b.id && a.registry === b.registry;
  return same && Object.keys(a.given).every((name) => a.given[name] === b.given[name]);
});

// What a condition left out, as in open && renderHeader, is absent for React Native.
const present = <T,>(value: T | null | undefined | false): T | undefined => value || undefined;

const isComponent = (separator: SeparatorComponent | undefined) =>
  Boolean(separator) && !isValidElement(separator);

const BESIDE = { flexDirection: 'row', alignSelf: 'flex-start' } as const;

// renderItem runs in a component of its own, as in React Native, so it can use hooks.
function SectionItem<Info>({ render, info }: { render: (info: Info) => ReactNode; info: Info }) {
  return render(info);
}

const rowKey = (row: { key: string }) => row.key;
const nativeItem = (row: SectionRow<unknown, unknown>) =>
  row.kind === 'item' ? row.item : row.native;

function SectionListInner<ItemT, SectionT>(
  props: SectionListProps<ItemT, SectionT>,
  ref: Ref<SectionListRef>,
): ReactElement {
  type Section = SectionListData<ItemT, SectionT>;
  type Row = SectionRow<ItemT, Section>;
  const {
    sections,
    renderItem: givenRenderItem,
    renderSectionHeader: givenHeader,
    renderSectionFooter: givenFooter,
    renderCell: givenCell,
    renderSectionHeaderCell: givenHeaderCell,
    renderSectionFooterCell: givenFooterCell,
    onPress: givenPress,
    onLongPress: givenLongPress,
    onPressIn: givenPressIn,
    onPressOut: givenPressOut,
    onSectionPress: givenSectionPress,
    onStickyHeaderChange,
    ItemSeparatorComponent: givenItemSeparator,
    SectionSeparatorComponent: givenSectionSeparator,
    stickySectionHeadersEnabled,
    keyExtractor: givenKeyExtractor,
    getItemType: givenItemType,
    initialScrollIndex,
    ListEmptyComponent,
    CellRendererComponent: givenCellRenderer,
    onViewableItemsChanged,
    viewabilityConfigCallbackPairs,
    getItemLayout,
    legacyImplementation: _legacyImplementation,
    ...list
  } = props;
  const { horizontal, inverted } = list;
  const renderItem = present(givenRenderItem);
  const renderCell = useSameWorklet(present(givenCell));
  const headerCell = useSameWorklet(present(givenHeaderCell));
  const footerCell = useSameWorklet(present(givenFooterCell));
  const renderSectionHeader = headerCell === undefined ? present(givenHeader) : undefined;
  const renderSectionFooter = footerCell === undefined ? present(givenFooter) : undefined;
  const ItemSeparatorComponent = present(givenItemSeparator);
  const SectionSeparatorComponent = present(givenSectionSeparator);
  const CellRendererComponent = present(givenCellRenderer);
  const keyExtractor = present(givenKeyExtractor);
  const getItemType = present(givenItemType);
  const header = renderSectionHeader !== undefined || headerCell !== undefined;
  const footer = renderSectionFooter !== undefined || footerCell !== undefined;
  const nativeEdges = headerCell !== undefined || footerCell !== undefined;
  const around =
    isComponent(ItemSeparatorComponent) ||
    isComponent(SectionSeparatorComponent) ||
    sections.some((section) => isComponent(section.ItemSeparatorComponent));

  const last = useRef<SectionTable<ItemT, Section> | undefined>(undefined);
  const table = useMemo(
    () =>
      flattenSections<ItemT, Section>(
        sections,
        { header, footer, around, nativeEdges, keyExtractor },
        last.current,
      ),
    [sections, header, footer, around, nativeEdges, keyExtractor],
  );
  const pins = (stickySectionHeadersEnabled ?? Platform.OS === 'ios') && header;
  // In the commit, so never from a render React throws away, and before the list sends a scroll again for new rows.
  useInsertionEffect(() => {
    last.current = table;
  }, [table]);

  const undrawn =
    renderItem === undefined &&
    renderCell === undefined &&
    sections.some((section) => section.data.length > 0 && !section.renderItem);
  useEffect(() => {
    if (!isDev) return;
    if (undrawn) console.error('[Flume] SectionList has items but no renderItem');
  }, [undrawn]);
  const notes = [
    renderCell !== undefined &&
      renderItem !== undefined &&
      'renderItem is ignored when renderCell is given',
    headerCell !== undefined &&
      Boolean(givenHeader) &&
      'renderSectionHeader is ignored when renderSectionHeaderCell is given',
    footerCell !== undefined &&
      Boolean(givenFooter) &&
      'renderSectionFooter is ignored when renderSectionFooterCell is given',
    renderCell !== undefined &&
      ((ItemSeparatorComponent ?? SectionSeparatorComponent) !== undefined ||
        sections.some((section) => section.ItemSeparatorComponent && !section.renderItem)) &&
      list.renderSeparatorCell == null &&
      list.separator == null &&
      'separator components draw on React rows only, give renderSeparatorCell or separator for the items renderCell draws',
  ]
    .filter(Boolean)
    .join('\n');
  useEffect(() => {
    if (!isDev || notes === '') return;
    for (const note of notes.split('\n')) console.warn(`[Flume] ${note}`);
  }, [notes]);
  useEffect(() => {
    if (!isDev || unneededProps({ getItemLayout }, ['getItemLayout']).length === 0) return;
    console.info('[Flume] You can remove getItemLayout, SectionList does not need it');
  }, [getItemLayout]);

  const [registry] = useState(createSeparators);
  const renderRow = useCallback(
    (info: CellInfo<Row>): ReactNode => {
      const row = info.item;
      const { section } = row;
      if (row.kind !== 'item') {
        const render = row.kind === 'header' ? renderSectionHeader : renderSectionFooter;
        return render?.({ section }) ?? null;
      }
      const { item, index } = row;
      const render = present(section.renderItem) ?? renderItem;
      const element =
        render === undefined
          ? null
          : createElement(SectionItem<SectionListRenderItemInfo<ItemT, SectionT>>, {
              render,
              info: {
                item,
                index,
                section,
                separators: registry.of(row),
                target: info.target,
                extraData: info.extraData,
                data: section.data,
                type: info.type.slice(ITEM.length) || 'default',
              },
            });
      const separator = (
        component: SeparatorComponent | undefined,
        side: 'leading' | 'trailing',
      ) => {
        if (!component || isValidElement(component)) return component || null;
        const { leadingItem, trailingItem, leadingSection, trailingSection } = row.around ?? {};
        return createElement(Separator, {
          component: component as SeparatorProps['component'],
          id: `${row.key}:${side}`,
          registry,
          given: {
            section,
            leadingSection,
            trailingSection,
            leadingItem: side === 'leading' ? leadingItem : item,
            trailingItem: side === 'leading' ? item : trailingItem,
          },
        });
      };
      const own = section.ItemSeparatorComponent || ItemSeparatorComponent;
      const above = row.first ? separator(SectionSeparatorComponent, 'leading') : null;
      const below = separator(row.last ? SectionSeparatorComponent : own, 'trailing');
      // Keyed, so the item keeps its state when a separator comes or goes.
      const parts = [
        above === null ? null : createElement(Fragment, { key: 'leading' }, above),
        createElement(Fragment, { key: 'item' }, element),
        below === null ? null : createElement(Fragment, { key: 'trailing' }, below),
      ];
      if (inverted === true) parts.reverse();
      const beside =
        horizontal === true && (Boolean(own) || SectionSeparatorComponent !== undefined);
      return beside ? createElement(View, { style: BESIDE }, parts) : parts;
    },
    [
      renderItem,
      renderSectionHeader,
      renderSectionFooter,
      ItemSeparatorComponent,
      SectionSeparatorComponent,
      horizontal,
      inverted,
      registry,
    ],
  );
  const itemsAreNative = renderCell !== undefined;
  const nativeHeader = headerCell !== undefined;
  const nativeFooter = footerCell !== undefined;
  const rowType = useCallback(
    (row: Row): string => {
      if (row.kind !== 'item') {
        return (row.kind === 'header' ? nativeHeader : nativeFooter) ? NATIVE + row.kind : row.kind;
      }
      const native = itemsAreNative && !row.section.renderItem;
      return `${native ? NATIVE : ''}${ITEM}${getItemType?.(row.item, row.index, row.section) ?? ''}`;
    },
    [getItemType, itemsAreNative, nativeHeader, nativeFooter],
  );
  const cell = useMemo(
    () =>
      itemsAreNative || nativeEdges ? sectionCell(renderCell, headerCell, footerCell) : undefined,
    [itemsAreNative, nativeEdges, renderCell, headerCell, footerCell],
  );
  const mixed = cell !== undefined;
  // React Native gives the wrapper the item, or the section for a header and a footer.
  const cellRenderer = useMemo(() => {
    if (CellRendererComponent === undefined) return undefined;
    const Cell = CellRendererComponent as ComponentType<CellRendererProps<unknown>>;
    return (cell: CellRendererProps<Row>) =>
      createElement(Cell, {
        ...cell,
        item: cell.item.kind === 'item' ? cell.item.item : cell.item.section,
      });
  }, [CellRendererComponent]);

  const handle = useRef<FlumeRef<Row>>(null);
  useImperativeHandle(ref, () => {
    const methods: Partial<Record<keyof SectionListRef, unknown>> = {
      scrollToLocation: (params: SectionListScrollParams) => {
        const { sectionIndex, itemIndex, animated, viewOffset, viewPosition } = params;
        let key: string | undefined;
        const to: RowScroll = {
          at: (fresh) => {
            const rows = last.current?.rows ?? [];
            const kept = fresh ? -1 : rows.findIndex((row) => row.key === key);
            const index =
              kept >= 0
                ? kept
                : ((last.current && rowOfLocation(last.current, sectionIndex, itemIndex)) ??
                  rows.length);
            key = rows[index]?.key;
            return index;
          },
          belowHeader: itemIndex > 0,
          animated: animated ?? true,
          viewOffset,
          viewPosition,
          place: `section ${sectionIndex}, item ${itemIndex}`,
        };
        return handle.current?.scrollToIndex(to as never) ?? Promise.resolve();
      },
    };
    for (const name of REF_METHODS) {
      methods[name] = (...args: unknown[]) =>
        (handle.current?.[name] as ((...given: unknown[]) => unknown) | undefined)?.(...args);
    }
    return withTag(methods as SectionListRef, () => handle.current?.getNativeScrollRef());
  }, []);

  const tokens = (viewable: ViewToken<Row>[]): SectionViewToken<ItemT, SectionT>[] =>
    viewable.map(({ item: row, isViewable, timestamp }) => {
      const { section } = row;
      const seen = { section, isViewable, timestamp };
      if (row.kind !== 'item') {
        return { ...seen, item: section as never, index: null, key: row.key };
      }
      const keyOf = section.keyExtractor || keyExtractor || defaultKey;
      const { item, index } = row;
      return { ...seen, item, index, key: keyOf(item, index) };
    });
  const watched = (handler: SectionViewableHandler<ItemT, SectionT> | null | undefined) =>
    handler
      ? ({
          viewableItems,
          changed,
        }: {
          viewableItems: ViewToken<Row>[];
          changed: ViewToken<Row>[];
        }) => handler({ viewableItems: tokens(viewableItems), changed: tokens(changed) })
      : undefined;
  const pressed = (
    onItem: ((info: SectionListPressInfo<ItemT, SectionT>) => void) | undefined,
    onSection: ((info: SectionPressInfo<ItemT, SectionT>) => void) | undefined,
  ) =>
    onItem === undefined && onSection === undefined
      ? undefined
      : ({ item: row, id }: PressInfo<Row>) => {
          const { section } = row;
          if (row.kind === 'item') onItem?.({ item: row.item, index: row.index, section, id });
          else onSection?.({ section, part: row.kind, id });
        };
  const opensAt =
    initialScrollIndex == null || initialScrollIndex <= 0
      ? initialScrollIndex
      : (rowOfFlatIndex(table, initialScrollIndex) ?? table.rows.length);

  const internals: FlumeInternals<Row> = {
    stableKeys: table.stable,
    indexFree: true,
    nativeItem: mixed ? nativeItem : undefined,
    nativePrefix: mixed ? NATIVE : undefined,
    // Native lines run between the items of a section, as ItemSeparatorComponent does.
    separatorBreaks: table.breaks,
    partOver,
  };
  return createElement(Flume<Row>, {
    ...(list as Omit<FlumeProps<Row>, 'data'>),
    ...internals,
    ref: handle,
    data: table.rows,
    renderItem: renderRow,
    renderCell: cell,
    onPress: pressed(present(givenPress), present(givenSectionPress)),
    onLongPress: pressed(present(givenLongPress), undefined),
    onPressIn: pressed(present(givenPressIn), undefined),
    onPressOut: pressed(present(givenPressOut), undefined),
    onStickyHeaderChange: onStickyHeaderChange
      ? ({ item: { section } }: { item: Row }) =>
          onStickyHeaderChange({ section, index: sections.indexOf(section) })
      : undefined,
    keyExtractor: rowKey,
    getItemType: rowType,
    stickyHeaderIndices: pins ? table.headers : undefined,
    initialScrollIndex: opensAt,
    // Sections that are all empty show nothing, as in React Native.
    ListEmptyComponent: sections.length === 0 ? ListEmptyComponent : undefined,
    CellRendererComponent: cellRenderer,
    onViewableItemsChanged: watched(onViewableItemsChanged),
    viewabilityConfigCallbackPairs: (viewabilityConfigCallbackPairs || [])
      .filter(Boolean)
      .map((pair) => ({
        viewabilityConfig: pair.viewabilityConfig,
        onViewableItemsChanged: watched(pair.onViewableItemsChanged),
      })),
  });
}

// biome-ignore lint/suspicious/noExplicitAny: a row of any list's items and sections
type AnyRow = SectionRow<any, any>;
// By component, so a part keeps its state from one render of the list to the next.
const partOverRow = new WeakMap<object, ComponentType<CellPartProps<AnyRow>>>();

// biome-ignore lint/suspicious/noExplicitAny: each part is typed by the rows it is in
function partOver(Part: ComponentType<any>): ComponentType<CellPartProps<AnyRow>> {
  let over = partOverRow.get(Part);
  if (over === undefined) {
    over = ({ item: row, extraData }) =>
      row.kind === 'item'
        ? createElement(Part, {
            item: row.item,
            index: row.index,
            section: row.section,
            extraData,
          })
        : createElement(Part, { section: row.section, extraData });
    partOverRow.set(Part, over);
  }
  return over;
}

// Before the type of an item, so none can be the one of the headers or the footers.
const ITEM = 'item:';
// Before the type of a row a worklet draws.
const NATIVE = 'native:';

// biome-ignore lint/suspicious/noExplicitAny: React Native's default, for sections typed any
type SectionListComponent = <ItemT = any, SectionT = DefaultSectionT>(
  props: SectionListProps<ItemT, SectionT> & { ref?: Ref<SectionListRef> },
) => ReactElement;

export const SectionList = forwardRef(SectionListInner) as SectionListComponent;
// So code that holds React Native's class in a ref, useRef<SectionList>(null), needs no other change.
export type SectionList<_ItemT = unknown, _SectionT = unknown> = SectionListRef;
