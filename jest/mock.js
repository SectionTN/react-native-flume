const { createElement, forwardRef, Fragment, useImperativeHandle } = require('react');
const { FlatList, Image, Pressable, Text, View } = require('react-native');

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
  const { testID, accessibilityLabel, accessible, ...style } = node.style ?? {};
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
    const { onPress, onLongPress } = press(node.id);
    return createElement(Pressable, { ...props, onPress, onLongPress }, children);
  }
  return createElement(View, props, children);
}

const done = () => Promise.resolve();
const nothing = () => {};

const HANDLE = {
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
  getScrollResponder: () => HANDLE,
  getNativeScrollRef: () => null,
  getScrollableNode: () => null,
  getAnimatableRef: () => null,
};

// Renders every row with FlatList, so a test finds them all.
const Flume = forwardRef(function Flume(props, ref) {
  useImperativeHandle(ref, () => HANDLE, []);
  const {
    renderCell,
    renderSeparatorCell,
    renderItem,
    reactCells,
    getItemType,
    ListItemComponent,
    onPress,
    onLongPress,
    columnWrapperStyle,
    // FlatList would leave out the rows before the opening one.
    initialScrollIndex: _index,
    contentOffset: _offset,
    maintainVisibleContentPosition: _anchoring,
    ...list
  } = props;
  const data = Array.from(props.data ?? []);
  const row = (info) => {
    const { item, index } = info;
    const type = getItemType?.(item, index) ?? 'default';
    const render = reactCells?.[type] ?? (renderCell ? undefined : renderItem);
    const full = { ...info, data, type: String(type), target: 'Cell', extraData: props.extraData };
    if (!renderCell && ListItemComponent) return createElement(ListItemComponent, full);
    if (render) return render(full);
    if (!renderCell) return null;
    const press = (id) => ({
      onPress: onPress && (() => onPress({ item, index, id })),
      onLongPress: onLongPress && (() => onLongPress({ item, index, id })),
    });
    const drawn = draw(renderCell(item, index), press);
    const separator =
      index < data.length - 1 &&
      renderSeparatorCell?.({ leadingItem: item, trailingItem: data[index + 1] });
    const content =
      onPress || onLongPress ? createElement(Pressable, press(undefined), drawn) : drawn;
    return separator ? createElement(View, null, content, draw(separator, press)) : content;
  };
  return createElement(FlatList, {
    ...list,
    data,
    renderItem: row,
    initialNumToRender: Math.max(1, data.length),
    refreshing: props.onRefresh ? Boolean(props.refreshing) : props.refreshing,
    columnWrapperStyle: props.numColumns > 1 ? columnWrapperStyle : undefined,
  });
});

module.exports = {
  cell,
  Flume,
  unstable_logFlumeStats: nothing,
  unstable_setFlumeStats: nothing,
};
