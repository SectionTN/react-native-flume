const {
  createElement,
  forwardRef,
  Fragment,
  isValidElement,
  useImperativeHandle,
  useState,
} = require('react');
const { Image, Pressable, RefreshControl, ScrollView, Text, View } = require('react-native');

// Without what is undefined, as the real builders leave it out.
const given = (props) =>
  Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined));

const cell = Object.freeze({
  view: (style, children) => ({ type: 'view', ...given({ style, children }) }),
  text: (text, style, options) => ({
    type: 'text',
    text,
    ...given({ style, allowFontScaling: options?.allowFontScaling }),
  }),
  image: ({ source, resizeMode, tintColor, ...style }) => ({
    type: 'image',
    source,
    style,
    ...given({ resizeMode, tintColor }),
  }),
  pressable: ({ id, pressedOpacity, ...style }, children) => ({
    type: 'pressable',
    id,
    style,
    ...given({ pressedOpacity, children }),
  }),
  spacer: (size) => ({
    type: 'view',
    style: size === undefined ? { flex: 1 } : { flexBasis: size },
  }),
});

// A worklet cell's tree as the views native draws for it.
function draw(node, press) {
  const { testID, accessibilityLabel, accessible, style } = node;
  const props = { testID, accessibilityLabel, accessible, style };
  const children = (node.children ?? []).map((child, index) =>
    createElement(Fragment, { key: index }, draw(child, press)),
  );
  if (node.type === 'text') return createElement(Text, props, node.text);
  if (node.type === 'image') {
    const source = typeof node.source === 'string' ? { uri: node.source } : node.source;
    return createElement(Image, { ...props, source, resizeMode: node.resizeMode });
  }
  if (node.type === 'pressable') {
    const handlers = press(node.id);
    return createElement(
      Pressable,
      { ...props, ...handlers, accessibilityRole: 'button' },
      children,
    );
  }
  return createElement(View, props, children);
}

const done = () => Promise.resolve();
const nothing = () => {};

// One for each list, so a spy on one list's ref does not see the calls of another.
function handle() {
  const methods = {
    scrollToIndex: done,
    scrollToOffset: done,
    scrollToEnd: done,
    scrollToItem: done,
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
  const [methods] = useState(handle);
  const responder = methods.getScrollResponder();
  useImperativeHandle(ref, () => methods, [methods]);
  useImperativeHandle(props.scrollViewRef, () => responder, [responder]);
  useImperativeHandle(props.refScrollView, () => responder, [responder]);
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
    ...list
  } = props;
  const data = Array.from(items || []);
  const row = (item, index) => {
    const type = String(getItemType?.(item, index) ?? 'default');
    const react = reactCells?.[type];
    const key = String(keyExtractor?.(item, index) ?? item?.key ?? item?.id ?? index);
    const trailingItem = data[index + 1];
    const last = index === data.length - 1;
    const info = { item, index, data, type, target: 'Cell', extraData, separators };
    if (!react && renderCell) {
      const press = (id) => ({
        onPress: onPress && (() => onPress({ item, index, id })),
        onLongPress: onLongPress && (() => onLongPress({ item, index, id })),
      });
      const cellTree = draw(renderCell(item, index), press);
      const separator = last ? null : renderSeparatorCell?.({ leadingItem: item, trailingItem });
      return createElement(
        Fragment,
        { key },
        onPress || onLongPress ? createElement(Pressable, press(undefined), cellTree) : cellTree,
        separator && draw(separator, press),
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

module.exports = {
  cell,
  Flume,
  unstable_logFlumeStats: nothing,
  unstable_setFlumeStats: nothing,
};
