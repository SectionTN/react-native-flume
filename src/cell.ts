import type {
  CellAccessibilityProps,
  CellChild,
  CellImageProps,
  CellNode,
  CellPart,
  CellPressableProps,
  CellStyle,
  CellTextNode,
  CellTextOptions,
  CellTextPiece,
} from './types';

// Each builder is a worklet so a renderCell closure can capture `cell`.
function view(
  style?: CellStyle,
  children?: CellChild[],
  options?: CellAccessibilityProps,
): CellNode {
  'worklet';
  const node: CellNode = { ...options, type: 'view' };
  if (style !== undefined) node.style = style;
  if (children !== undefined) node.children = children;
  return node;
}

// Native takes words only, and React shows a number in a text as its words.
function words<Piece>(piece: Piece | number): Piece | string {
  'worklet';
  return typeof piece === 'number' ? String(piece) : piece;
}

function text(
  content: string | number | readonly CellTextPiece[],
  style?: CellStyle,
  options?: CellTextOptions,
): CellTextNode {
  'worklet';
  const node: CellTextNode = {
    ...options,
    type: 'text',
    text: Array.isArray(content) ? content.map(words) : words(content),
  };
  if (style !== undefined) node.style = style;
  return node;
}

// Parts the styles of a builder's props from what a screen reader and a test get.
function said(props: CellStyle & CellAccessibilityProps, node: CellNode): CellNode {
  'worklet';
  const {
    testID,
    accessible,
    accessibilityLabel,
    accessibilityRole,
    accessibilityHint,
    accessibilityIgnoresInvertColors,
    accessibilityState,
    ...style
  } = props;
  node.style = style;
  if (testID !== undefined) node.testID = testID;
  if (accessible !== undefined) node.accessible = accessible;
  if (accessibilityLabel !== undefined) node.accessibilityLabel = accessibilityLabel;
  if (accessibilityRole !== undefined) node.accessibilityRole = accessibilityRole;
  if (accessibilityHint !== undefined) node.accessibilityHint = accessibilityHint;
  if (accessibilityIgnoresInvertColors !== undefined)
    node.accessibilityIgnoresInvertColors = accessibilityIgnoresInvertColors;
  if (accessibilityState !== undefined) node.accessibilityState = accessibilityState;
  return node;
}

function image(props: CellImageProps): CellNode {
  'worklet';
  const { source, resizeMode, tintColor, ...rest } = props;
  // A size given as undefined is the layout's to find, as in React Native, and not the source's.
  if ('width' in rest && rest.width == null) rest.width = 'auto';
  if ('height' in rest && rest.height == null) rest.height = 'auto';
  const node = said(rest, { type: 'image', source });
  if (resizeMode !== undefined) node.resizeMode = resizeMode;
  if (tintColor !== undefined) node.tintColor = tintColor;
  return node;
}

function pressable(props: CellPressableProps, children?: CellChild[]): CellNode {
  'worklet';
  const {
    id,
    pressedOpacity,
    hitSlop,
    pressRetentionOffset,
    delayPressIn,
    delayLongPress,
    android_ripple,
    ...rest
  } = props;
  const node = said(rest, { type: 'pressable', id });
  if (pressedOpacity !== undefined) node.pressedOpacity = pressedOpacity;
  if (hitSlop !== undefined) node.hitSlop = hitSlop;
  if (pressRetentionOffset !== undefined) node.pressRetentionOffset = pressRetentionOffset;
  if (delayPressIn !== undefined) node.delayPressIn = delayPressIn;
  if (delayLongPress !== undefined) node.delayLongPress = delayLongPress;
  if (android_ripple != null) node.android_ripple = android_ripple;
  if (children !== undefined) node.children = children;
  return node;
}

function native<P extends object = Record<string, unknown>>(
  name: string,
  props?: P,
  style?: CellStyle,
): CellNode {
  'worklet';
  const node: CellNode = { type: 'native', name };
  if (props !== undefined) node.props = props;
  if (style !== undefined) node.style = style;
  return node;
}

// A place for a React component. The children stand in until React has rendered it.
function react(part: CellPart, style?: CellStyle, children?: CellChild[]): CellNode {
  'worklet';
  const node: CellNode = { type: 'react', part: part.part };
  if (style !== undefined) node.style = style;
  if (children !== undefined) node.children = children;
  return node;
}

function spacer(size?: number): CellNode {
  'worklet';
  return size === undefined
    ? { type: 'view', style: { flex: 1 } }
    : { type: 'view', style: { flexBasis: size } };
}

export const cell = Object.freeze({ view, text, image, pressable, native, react, spacer });
