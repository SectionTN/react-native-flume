const {
  createElement,
  forwardRef,
  Fragment,
  isValidElement,
  useImperativeHandle,
} = require('react');
const { Image, Pressable, RefreshControl, ScrollView, Text, View } = require('react-native');

const cell = {
  view: (style, children) => ({ type: 'view', style, children }),
  text: (text, style, options) => ({ ...options, type: 'text', text, style }),
  image: ({ source, resizeMode, tintColor, ...style }) => ({
    type: 'image',
    source,
    resizeMode,
    tintColor,
    style,
  }),
  pressable: ({ id, pressedOpacity, ...style }, children) => ({
    type: 'pressable',
    id,
    style,
    children,
  }),
  spacer: (size) => ({
    type: 'view',
    style: size === undefined ? { flex: 1 } : { flexBasis: size },
  }),
};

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
  const { scrollToEnd, flashScrollIndicators } = methods;
  const responder = { scrollTo: nothing, scrollToEnd, flashScrollIndicators };
  return { ...methods, getScrollResponder: () => responder };
}

const render = (component, props) =>
  component == null || component === false
    ? null
    : isValidElement(component)
      ? component
      : createElement(component, props);

const separators = { highlight: nothing, unhighlight: nothing, updateProps: nothing };

// Renders every row in a ScrollView, so a test finds them all.
const Flume = forwardRef(function Flume(props, ref) {
  useImperativeHandle(ref, handle, []);
  const {
    data: given,
    extraData,
    keyExtractor,
    getItemType,
    renderCell,
    renderSeparatorCell,
    renderItem,
    reactCells,
    ListItemComponent,
    ListHeaderComponent,
    ListFooterComponent,
    ListEmptyComponent,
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
    ...list
  } = props;
  const data = Array.from(given || []);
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
      refreshControl:
        refreshControl ??
        (onRefresh &&
          createElement(RefreshControl, { onRefresh, refreshing: Boolean(refreshing) })),
    },
    render(ListHeaderComponent),
    data.length === 0 ? render(ListEmptyComponent) : data.map(row),
    render(ListFooterComponent),
  );
});

module.exports = {
  cell,
  Flume,
  unstable_logFlumeStats: nothing,
  unstable_setFlumeStats: nothing,
};
