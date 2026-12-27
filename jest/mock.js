const {
  createElement,
  forwardRef,
  Fragment,
  isValidElement,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} = require('react');
const { Image, Pressable, RefreshControl, ScrollView, Text, View } = require('react-native');

// Without what is undefined, as the real builders leave it out.
const given = (props) =>
  Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined));

// What a screen reader and a test get, which the builders take among their other props.
const SAID = [
  'testID',
  'accessible',
  'accessibilityLabel',
  'accessibilityRole',
  'accessibilityHint',
  'accessibilityState',
];
const pick = (props, named) =>
  Object.fromEntries(Object.entries(props).filter(([key]) => SAID.includes(key) === named));
const said = (props) => pick(props, true);
const styled = (props) => pick(props, false);

const cell = Object.freeze({
  view: (style, children, options) => ({
    ...options,
    type: 'view',
    ...given({ style, children }),
  }),
  text: (text, style, options) => ({ ...options, type: 'text', text, ...given({ style }) }),
  image: ({ source, resizeMode, tintColor, ...rest }) => ({
    ...said(rest),
    type: 'image',
    source,
    style: styled(rest),
    ...given({ resizeMode, tintColor }),
  }),
  pressable: ({ id, pressedOpacity, hitSlop, ...rest }, children) => ({
    ...said(rest),
    type: 'pressable',
    id,
    style: styled(rest),
    ...given({ pressedOpacity, hitSlop, children }),
  }),
  native: (name, props, style) => ({ type: 'native', name, ...given({ props, style }) }),
  react: ({ part }, style, children) => ({ type: 'react', part, ...given({ style, children }) }),
  spacer: (size) => ({
    type: 'view',
    style: size === undefined ? { flex: 1 } : { flexBasis: size },
  }),
});

// The components given to cellPart, by the number a cell knows them by.
const components = [];
const cellPart = (component) => {
  if (component == null) {
    throw new Error(`[Flume] cellPart needs a React component and got ${component}`);
  }
  if (!components.includes(component)) components.push(component);
  return { part: components.indexOf(component) };
};

// The words of a text, and the texts inside it that look different. Native takes nothing else in a text.
const pieces = (text, press, partProps) =>
  [text].flat(Number.POSITIVE_INFINITY).map((piece) => {
    if (!piece || typeof piece !== 'object') return piece;
    if (piece.type !== 'text') {
      throw new Error('[Flume] a text can only hold words and other texts');
    }
    return draw(piece, press, partProps);
  });

// A worklet cell's tree as the views native draws for it. A React part gets what its component takes.
function draw(node, press, partProps) {
  const props = { ...said(node), style: node.style };
  const children = (node.children ?? []).map((child, index) =>
    createElement(Fragment, { key: index }, child ? draw(child, press, partProps) : null),
  );
  if (node.type === 'text')
    return createElement(Text, props, ...pieces(node.text, press, partProps));
  if (node.type === 'image') {
    const source = typeof node.source === 'string' ? { uri: node.source } : node.source;
    return createElement(Image, { ...props, source, resizeMode: node.resizeMode });
  }
  if (node.type === 'pressable') {
    const handlers = press(node.id);
    return createElement(
      Pressable,
      { accessibilityRole: 'button', ...props, ...handlers, ...given({ hitSlop: node.hitSlop }) },
      children,
    );
  }
  // Rendered at once, so what stands in for it never shows.
  if (node.type === 'react') {
    return createElement(View, props, createElement(components[node.part], partProps));
  }
  // As a host element of that name, so a test finds it by type and reads its props.
  if (node.type === 'native') return createElement(node.name, { ...node.props, ...given(props) });
  return createElement(View, props, children);
}

const done = () => Promise.resolve();
const nothing = () => {};

const keyOf = (item, index, keyExtractor) =>
  String(keyExtractor?.(item, index) ?? item?.key ?? item?.id ?? index);

// Tests have no layout, so a list answers as before its first one.
const unread = () => undefined;
const layout = {
  getLayout: unread,
  getFirstVisibleIndex: () => -1,
  computeVisibleIndices: () => ({ startIndex: -1, endIndex: -1 }),
  getAbsoluteLastScrollOffset: () => 0,
  getFirstItemOffset: () => 0,
  getWindowSize: () => ({ width: 0, height: 0 }),
  getChildContainerDimensions: () => ({ width: 0, height: 0 }),
};
const stateOf = ({ data, keyExtractor }) => {
  const keys = (data ?? []).map((item, index) => keyOf(item, index, keyExtractor));
  return {
    data: data ?? [],
    start: -1,
    end: -1,
    scroll: 0,
    scrollLength: 0,
    contentLength: 0,
    distanceFromEnd: 0,
    isAtStart: false,
    isAtEnd: false,
    indexByKey: (key) => (keys.includes(key) ? keys.indexOf(key) : undefined),
    positionAtIndex: unread,
    positionByKey: unread,
    sizeAtIndex: unread,
  };
};

// One for each list, so a spy on one list's ref does not see the calls of another.
function handle() {
  const methods = {
    scrollToIndex: done,
    scrollToOffset: done,
    scrollToEnd: done,
    scrollToItem: done,
    scrollToKey: done,
    cancelScroll: nothing,
    scrollToTop: done,
    scrollIndexIntoView: done,
    scrollItemIntoView: done,
    recordInteraction: nothing,
    flashScrollIndicators: nothing,
    setNativeProps: nothing,
    getNativeScrollRef: () => null,
    getScrollableNode: () => null,
    getAnimatableRef: () => null,
  };
  const { scrollToEnd, flashScrollIndicators, getScrollableNode, getNativeScrollRef } = methods;
  const responder = {
    scrollTo: nothing,
    scrollToEnd,
    flashScrollIndicators,
    getScrollableNode,
    getNativeScrollRef,
  };
  return { ...methods, getScrollResponder: () => responder };
}

const render = (component, props) =>
  component == null || component === false
    ? null
    : isValidElement(component)
      ? component
      : createElement(component, props);

// A list component, in a View when it has a style.
const listComponent = (component, style) => {
  const element = render(component);
  return element === null || style == null ? element : createElement(View, { style }, element);
};

const separators = { highlight: nothing, unhighlight: nothing, updateProps: nothing };

// Renders every row in a ScrollView, so a test finds them all.
const Flume = forwardRef(function Flume(props, ref) {
  const latest = useRef(props);
  latest.current = props;
  const [methods] = useState(() => ({
    ...handle(),
    ...layout,
    getState: () => stateOf(latest.current),
  }));
  const responder = methods.getScrollResponder();
  useImperativeHandle(ref, () => methods, [methods]);
  useImperativeHandle(props.scrollViewRef, () => responder, [responder]);
  useImperativeHandle(props.refScrollView, () => responder, [responder]);
  const loaded = useRef(false);
  useEffect(() => {
    // StrictMode runs it twice, and the native list calls once.
    if (!loaded.current) props.onLoad?.({ elapsedTimeInMs: 0 });
    loaded.current = true;
  }, []);
  const {
    data: items,
    extraData,
    keyExtractor,
    getItemType,
    renderCell,
    renderSeparatorCell,
    renderItem,
    reactCells,
    ListItemComponent,
    ListHeaderComponent,
    ListHeaderComponentStyle,
    ListFooterComponent,
    ListFooterComponentStyle,
    ListEmptyComponent,
    ListEmptyComponentStyle,
    ItemSeparatorComponent,
    CellRendererComponent,
    onPress,
    onLongPress,
    onRefresh,
    refreshing,
    refreshControl,
    stickyHeaderIndices: _sticky,
    contentOffset: _offset,
    maintainVisibleContentPosition: _anchoring,
    scrollViewRef: _scrollViewRef,
    refScrollView: _refScrollView,
    onLoad: _onLoad,
    partOf,
    ...list
  } = props;
  const data = Array.from(items || []);
  const row = (item, index) => {
    const type = String(getItemType?.(item, index) ?? 'default');
    const react = reactCells?.[type];
    const key = keyOf(item, index, keyExtractor);
    const trailingItem = data[index + 1];
    const last = index === data.length - 1;
    const info = { item, index, data, type, target: 'Cell', extraData, separators };
    if (!react && renderCell) {
      const press = (id) => ({
        onPress: onPress && (() => onPress({ item, index, id })),
        onLongPress: onLongPress && (() => onLongPress({ item, index, id })),
      });
      const partProps = { ...(partOf ? partOf(item) : { item, index }), extraData };
      const cellTree = draw(renderCell(item, index), press, partProps);
      const separator = last ? null : renderSeparatorCell?.({ leadingItem: item, trailingItem });
      return createElement(
        Fragment,
        { key },
        onPress || onLongPress ? createElement(Pressable, press(undefined), cellTree) : cellTree,
        separator && draw(separator, press, partProps),
      );
    }
    const content = createElement(
      Fragment,
      { key },
      react
        ? react(info)
        : ListItemComponent
          ? render(ListItemComponent, info)
          : (renderItem?.(info) ?? null),
      last
        ? null
        : render(ItemSeparatorComponent, { leadingItem: item, trailingItem, highlighted: false }),
    );
    if (!CellRendererComponent) return content;
    return createElement(CellRendererComponent, { key, cellKey: key, index, item }, content);
  };
  return createElement(
    ScrollView,
    {
      ...list,
      onRefresh,
      // A plain object is the style of the spinner alone.
      refreshControl: isValidElement(refreshControl)
        ? refreshControl
        : onRefresh &&
          createElement(RefreshControl, {
            ...refreshControl,
            onRefresh,
            refreshing: Boolean(refreshing),
          }),
    },
    listComponent(ListHeaderComponent, ListHeaderComponentStyle),
    data.length === 0 ? listComponent(ListEmptyComponent, ListEmptyComponentStyle) : data.map(row),
    listComponent(ListFooterComponent, ListFooterComponentStyle),
  );
});

// What a worklet header or footer gets: the section without its items, functions and React elements.
function sectionHead({ data: _data, ItemSeparatorComponent: _separator, ...section }) {
  const fields = Object.entries(section).filter(
    ([, value]) => typeof value !== 'function' && !isValidElement(value),
  );
  return Object.fromEntries(fields);
}

// The rows of a section list in order: what draws each, and what a cell renderer gets as its item. A row with a cell is a
// native one.
function sectionRows(props) {
  const { sections, renderItem, renderSectionHeader, renderSectionFooter, keyExtractor } = props;
  const { ItemSeparatorComponent, SectionSeparatorComponent, getItemType, inverted } = props;
  const { renderCell, renderSectionHeaderCell, renderSectionFooterCell } = props;
  const rows = [];
  sections.forEach((section, at) => {
    const name = section.key || String(at);
    const edge = (part, drawCell, draw) => {
      if (!drawCell && !draw) return;
      rows.push({
        key: `${name}:${part}`,
        given: section,
        cell: drawCell && (() => drawCell(sectionHead(section))),
        draw: () => draw({ section }),
        section: { section, part },
      });
    };
    edge('header', renderSectionHeaderCell, renderSectionHeader);
    section.data.forEach((item, index) => {
      const keyOf = section.keyExtractor || keyExtractor;
      const key = keyOf ? keyOf(item, index) : (item?.key ?? item?.id ?? index);
      const last = index === section.data.length - 1;
      const between = section.ItemSeparatorComponent || ItemSeparatorComponent;
      const around = {
        section,
        leadingSection: sections[at - 1],
        trailingSection: sections[at + 1],
        highlighted: false,
      };
      const draw = (info) => {
        const type = String((getItemType || nothing)(item, index, section) ?? 'default');
        const given = { ...info, item, index, section, type, data: section.data };
        const parts = [
          index === 0 ? render(SectionSeparatorComponent, { ...around, trailingItem: item }) : null,
          (section.renderItem || renderItem || nothing)(given) ?? null,
          render(last ? SectionSeparatorComponent : between, {
            ...around,
            leadingItem: item,
            trailingItem: section.data[index + 1],
          }),
        ];
        return createElement(Fragment, null, ...(inverted ? parts.reverse() : parts));
      };
      const cell = renderCell && !section.renderItem && (() => renderCell(item));
      rows.push({
        key: `${name}:${key}`,
        given: item,
        cell,
        draw,
        last,
        item: { item, index, section },
      });
    });
    edge('footer', renderSectionFooterCell, renderSectionFooter);
  });
  return rows;
}

const SectionList = forwardRef(function SectionList(props, ref) {
  const {
    sections,
    renderSectionHeader: _header,
    renderSectionFooter: _footer,
    SectionSeparatorComponent: _edge,
    ItemSeparatorComponent: _between,
    stickySectionHeadersEnabled: _pins,
    getItemType: _type,
    getItemLayout: _layout,
    legacyImplementation: _legacy,
    initialScrollIndex: _index,
    onViewableItemsChanged: _viewable,
    viewabilityConfigCallbackPairs: _pairs,
    renderCell: _cell,
    renderSectionHeaderCell: _headerCell,
    renderSectionFooterCell: _footerCell,
    onPress,
    onLongPress,
    onSectionPress,
    renderSeparatorCell,
    ListEmptyComponent,
    CellRendererComponent,
    ...list
  } = props;
  const [methods] = useState(() => {
    const { scrollToIndex, scrollToItem, scrollToKey, ...others } = handle();
    const { scrollIndexIntoView, scrollItemIntoView, ...rest } = others;
    const { getAbsoluteLastScrollOffset, getFirstItemOffset, getWindowSize } = layout;
    const { getChildContainerDimensions } = layout;
    const read = { getAbsoluteLastScrollOffset, getFirstItemOffset, getWindowSize };
    return { ...rest, ...read, getChildContainerDimensions, scrollToLocation: done };
  });
  useImperativeHandle(ref, () => methods, [methods]);
  const Cell = CellRendererComponent;
  return createElement(Flume, {
    ...list,
    data: sectionRows(props),
    keyExtractor: (row) => row.key,
    getItemType: (row) => (row.cell ? 'cell' : 'react'),
    renderCell: (row) => row.cell(),
    // A part of a header or a footer gets the section alone.
    partOf: (row) => row.item ?? { section: row.section.section },
    reactCells: { react: (info) => info.item.draw(info) },
    // Between the items of a section. The next item is missing when React draws it, as in the native list.
    renderSeparatorCell:
      renderSeparatorCell &&
      (({ leadingItem: row, trailingItem: next }) =>
        row.item && !row.last
          ? renderSeparatorCell({
              leadingItem: row.given,
              trailingItem: next.cell ? next.given : undefined,
            })
          : null),
    onPress:
      (onPress || onSectionPress) &&
      (({ item: row, id }) =>
        row.item ? onPress?.({ ...row.item, id }) : onSectionPress?.({ ...row.section, id })),
    onLongPress:
      onLongPress && (({ item: row, id }) => row.item && onLongPress({ ...row.item, id })),
    ListEmptyComponent: sections.length === 0 ? ListEmptyComponent : undefined,
    CellRendererComponent:
      Cell && ((cell) => createElement(Cell, { ...cell, item: cell.item.given })),
  });
});

module.exports = {
  cell,
  cellPart,
  Flume,
  SectionList,
  unstable_logFlumeStats: nothing,
  unstable_setFlumeStats: nothing,
};
