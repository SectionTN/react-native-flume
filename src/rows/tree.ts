import {
  Platform,
  Pressable,
  processColor,
  StyleSheet,
  Text,
  TouchableHighlight,
  TouchableOpacity,
  TouchableWithoutFeedback,
} from 'react-native';
import { SIDE_BY_SIDE } from '../separators';
import type { CellChild, CellImageSource, CellNode, CellStyle, CellTextPiece } from '../types';
import { configOf, hasCaller, isBackdrop, isExpo, nameOf, reaches } from './expo';
import { FAILED, type HostNode, isResting, LINE, type TextNode } from './renderer';

// The cell tree of a row's nodes, as React Native's own components give them to a renderer.

type Props = Record<string, unknown>;

// Thrown for what a cell cannot show or do exactly, with the reason. The row stays a React row.
export class NeedsViews {
  constructor(
    readonly why: string,
    readonly failed = false,
  ) {}
}

const STYLE_KEYS = new Set(
  (
    'flex flexDirection flexWrap justifyContent alignItems alignSelf alignContent flexGrow flexShrink flexBasis ' +
    'width height minWidth minHeight maxWidth maxHeight aspectRatio margin marginTop marginBottom marginLeft ' +
    'marginRight marginStart marginEnd marginHorizontal marginVertical padding paddingTop paddingBottom paddingLeft ' +
    'paddingRight paddingStart paddingEnd paddingHorizontal paddingVertical gap rowGap columnGap position top left ' +
    'right bottom start end display direction backgroundColor opacity borderRadius borderTopLeftRadius ' +
    'borderTopRightRadius borderBottomLeftRadius borderBottomRightRadius borderWidth borderColor borderTopWidth ' +
    'borderRightWidth borderBottomWidth borderLeftWidth borderTopColor borderRightColor borderBottomColor ' +
    'borderLeftColor shadowColor ' +
    'shadowOpacity shadowRadius shadowOffset elevation overflow transform transformOrigin'
  ).split(' '),
);
const TEXT_KEYS = new Set(
  (
    'color fontSize fontWeight fontFamily fontStyle lineHeight letterSpacing textAlign textDecorationLine ' +
    'textAlignVertical verticalAlign'
  ).split(' '),
);
// Where a text sits in its parent and how large it is, which its pressable takes over.
const PLACE_KEYS =
  /^(flex|flexGrow|flexShrink|flexBasis|alignSelf|position|top|left|right|bottom|start|end|display|aspectRatio|(max|min)?(width|height)|(max|min)(Width|Height)|margin.*)$/;
// Styles a cell takes as an object or a list.
const OBJECT_KEYS = new Set(['shadowOffset', 'transform', 'transformOrigin']);
// Styles a cell has only as numbers.
const NUMBER_KEYS = /^(aspectRatio|border.*Radius)$/;
// What a parent does with its child. The root of a cell has no parent that would, and takes a maximum for its size.
const IN_PARENT =
  /^(margin.*|flex|flexGrow|flexShrink|flexBasis|alignSelf|position|top|left|right|bottom|start|end|display|max(Width|Height))$/;
// What a cell reads of a color by itself. React Native knows more ways to write one.
const PLAIN_COLOR = /^(#[0-9a-f]+|[a-z]+)$/i;
// Styles whose loss nobody sees.
const SMALL_KEYS = new Set(['borderCurve', 'textTransform', 'cursor', 'userSelect']);

// Props that a cell shows in its own way, or that change nothing a person sees or hears. Handlers of touches come through onClick.
const QUIET =
  /^(children|style|key|ref|collapsable|collapsableChildren|nativeID|focusable|accessible|suppressHighlighting|isHighlighted|isPressable|disabled|selectionColor|onClick|onFocus|onBlur|onKey(Down|Up).*|on(Start|Move)ShouldSetResponder.*|onResponder.*|onMouse(Enter|Leave)|onPointer(Enter|Leave))$/;
const TEXT_PROPS = ['numberOfLines', 'ellipsizeMode', 'allowFontScaling', 'maxFontSizeMultiplier'];
// A Text inside another has no layout and no lines of its own.
const OUTER_TEXT_PROPS = [...TEXT_PROPS, 'onLayout', 'onTextLayout'];

// Every other prop that React Native's views act on. A design system passes more than these down, such as its theme, and nothing comes of them.
const NATIVE_PROPS =
  /^(on[A-Z].*|aria-.*|border.*|experimental_accessibilityOrder|accessibility(Label|Hint|Role|State|Value|Actions)|role|id|tabIndex|hitSlop|opacity|transform|removeClippedSubviews|needsOffscreenAlphaCompositing|dynamicTypeRamp|maxFontSizeMultiplier|selectable|adjustsFontSizeToFit|minimumFontScale|dataDetectorType)$/;
const IOS_PROPS =
  /^(accessibility(Language|ViewIsModal|ElementsHidden|IgnoresInvertColors|ShowsLargeContentViewer|LargeContentTitle|RespondsToUserInteraction)|shouldRasterizeIOS|lineBreakStrategyIOS)$/;
const ANDROID_PROPS =
  /^(accessibility(LabelledBy|Collection|CollectionItem|LiveRegion)|importantForAccessibility|screenReaderFocusable|hasTVPreferredFocus|nextFocus.*|native(Background|Foreground)Android|renderToHardwareTextureAndroid|rotation|scale[XY]|translate[XY]|textBreakStrategy|android_hyphenationFrequency)$/;
const isNative = (key: string) =>
  NATIVE_PROPS.test(key) || (Platform.OS === 'ios' ? IOS_PROPS : ANDROID_PROPS).test(key);
// Hebrew, Arabic and the other scripts that run from the right.
const FROM_RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u200f]|[\ud802\ud803\ud83a\ud83b]/;

// A node asks for its own style a few times in a row.
let lastStyle: unknown;
let lastFlat: Props = {};
function flatten(style: unknown): Props {
  if (style !== lastStyle || style === undefined) {
    lastStyle = style;
    lastFlat = (Array.isArray(style) ? StyleSheet.flatten(style as never) : style) as Props;
    lastFlat ??= {};
  }
  return lastFlat;
}

// Values of styles that a cell takes only in part.
const ODD_VALUES = new Map([
  ['gap', /%/],
  ['rowGap', /%/],
  ['columnGap', /%/],
  ['position', /static/],
  ['display', /contents/],
]);

// What a cell does with a key of a style. The same few keys come with every view, so each is looked at once.
type StyleSort =
  | 'taken'
  | 'color'
  | 'object'
  | 'number'
  | 'partly'
  | 'overflow'
  | 'line'
  | 'none'
  | 'unknown';
const viewStyles = new Map<string, StyleSort>();
const textStyles = new Map<string, StyleSort>();
function styleSortOf(key: string, text: boolean): StyleSort {
  const sorts = text ? textStyles : viewStyles;
  const known = sorts.get(key);
  if (known !== undefined) return known;
  let sort: StyleSort = 'taken';
  // Every Text of React Native hides what overflows, as a cell's does. treeOf looks at zIndex and writingDirection, where it knows
  // the text and the other children.
  if (SMALL_KEYS.has(key) || key === 'zIndex') sort = 'none';
  else if (text && (key === 'overflow' || key === 'writingDirection')) sort = 'none';
  else if (key === 'borderStyle') sort = 'line';
  else if (!STYLE_KEYS.has(key) && !(text && TEXT_KEYS.has(key))) sort = 'unknown';
  else if (key === 'overflow') sort = 'overflow';
  else if (/color$/i.test(key)) sort = 'color';
  else if (OBJECT_KEYS.has(key)) sort = 'object';
  else if (NUMBER_KEYS.test(key)) sort = 'number';
  else if (ODD_VALUES.has(key)) sort = 'partly';
  sorts.set(key, sort);
  return sort;
}

// Undefined for what React Native reads no color in.
function colorIn(value: unknown): string | undefined {
  if (typeof value === 'string' && PLAIN_COLOR.test(value)) return value;
  const color = processColor(value as string);
  return typeof color === 'number' ? colorOf(color) : undefined;
}

export function styleOf(style: unknown, text: boolean): CellStyle {
  const known: Props = {};
  const flat = flatten(style);
  for (const key in flat) {
    const value = flat[key];
    if (value === undefined || value === null) continue;
    const sort = styleSortOf(key, text);
    if (sort === 'none' || (sort === 'line' && value === 'solid')) continue;
    if (sort === 'line' || sort === 'unknown') throw new NeedsViews(`the style ${key}`);
    if (sort !== 'object' && typeof value === 'object') {
      throw new NeedsViews(`a value of the style ${key}`);
    }
    if (sort === 'taken' || sort === 'object') known[key] = value;
    else if (sort === 'color') {
      const color = colorIn(value);
      if (color !== undefined) known[key] = color;
    } else if (sort === 'overflow') {
      // React Native clips for both.
      if (value !== 'visible') known[key] = 'hidden';
    } else {
      const odd =
        sort === 'number' ? typeof value === 'string' : ODD_VALUES.get(key)?.test(`${value}`);
      if (odd) throw new NeedsViews(`a value of the style ${key}`);
      known[key] = value;
    }
  }
  return known as CellStyle;
}

// React Native's components pass every prop they know, most of them empty: undefined, false, or an object of undefined values.
const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === false ||
  value === 'none' ||
  (typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(isEmpty));

const SAID = [
  'testID',
  'accessibilityLabel',
  'accessibilityRole',
  'accessibilityHint',
  'accessibilityIgnoresInvertColors',
];

// What a prop is to a cell. The same few names come with every view, so each is looked at once.
type Sort = 'quiet' | 'said' | 'state' | 'touch' | 'native';
const sorts = new Map<string, Sort>([
  ['accessibilityState', 'state'],
  // treeOf leaves out the presses it takes away.
  ['pointerEvents', 'quiet'],
]);
function sortOf(key: string): Sort {
  const known = sorts.get(key);
  if (known !== undefined) return known;
  let sort: Sort = 'quiet';
  if (SAID.includes(key)) sort = 'said';
  else if (QUIET.test(key)) sort = /Responder/.test(key) ? 'touch' : 'quiet';
  else if (isNative(key)) sort = 'native';
  sorts.set(key, sort);
  return sort;
}

// Gives a cell what it says about any node, and stops at a prop it has no word for.
function say(cell: Props, props: Props, kind: string, known: readonly string[]): void {
  for (const key in props) {
    const value = props[key];
    // Most of them are.
    if (value === undefined || value === null || value === false) continue;
    const sort = sortOf(key);
    if (sort === 'quiet') continue;
    // A screen reader skips what is in it. Each platform reads its own prop, and the other values say what a cell does anyway.
    if (key === 'accessibilityElementsHidden' && sort === 'native') {
      cell.accessibilityElementsHidden = true;
      continue;
    }
    if (key === 'importantForAccessibility' && sort === 'native') {
      if (value === 'no-hide-descendants') cell.accessibilityElementsHidden = true;
      else if (value === 'no') cell.accessible = false;
      continue;
    }
    if (sort === 'state') {
      // React Native's components name every state, most of them undefined. An unchecked one is false.
      const states = Object.entries(value as Props).filter(([, state]) => state != null);
      if (states.length > 0) cell[key] = Object.fromEntries(states);
      continue;
    }
    // A label or a role can be the word none.
    if (sort === 'said') {
      cell[key] = value;
      continue;
    }
    if (isEmpty(value)) continue;
    // A handler of touches that no Pressable gave it, such as a PanResponder's.
    if (sort === 'touch' ? typeof props.onClick !== 'function' : !known.includes(key))
      throw new NeedsViews(`${key} on ${kind}`);
  }
}

const isHidden = (node: HostNode | TextNode) => node.hidden === true;
const shown = (node: HostNode) =>
  node.children.some(isHidden) ? node.children.filter((child) => !isHidden(child)) : node.children;

const cased = (words: string, how: unknown) =>
  how === 'uppercase' ? words.toUpperCase() : how === 'lowercase' ? words.toLowerCase() : words;

// Each platform has its own idea of capitalize.
function caseOf(style: Props, around?: unknown): unknown {
  if (style.textTransform === 'capitalize') throw new NeedsViews('textTransform capitalize');
  return style.textTransform ?? around;
}

// What a pressed text inside another says of its press, undefined for one that takes none.
type Linked = (text: HostNode) => Props | undefined;
const NO_LINKS: Linked = () => undefined;

// The words of a Text, and the texts inside it that look different or take a press. One that has a name of its own needs React.
function piecesOf(node: HostNode, how: unknown, linked: Linked): CellTextPiece[] {
  return shown(node).flatMap((child): CellTextPiece[] => {
    if ('text' in child) return [cased(child.text, how)];
    if (child.type !== 'RCTVirtualText' && child.type !== 'RCTText') {
      throw new NeedsViews('a view inside Text');
    }
    const said: Props = {};
    say(said, child.props, 'Text inside Text', TEXT_PROPS);
    const link = linked(child);
    // React Native calls every pressed text a link, and so does a cell.
    if (link !== undefined && said.accessibilityRole === 'link') delete said.accessibilityRole;
    if (Object.keys(said).length > 0) {
      throw new NeedsViews('a Text with its own name inside Text');
    }
    const pieces = piecesOf(child, caseOf(flatten(child.props.style), how), linked);
    checkDirection(child.props.style, pieces);
    const style = styleOf(child.props.style, true);
    const most = child.props.maxFontSizeMultiplier as number | null | undefined;
    const limit = most != null ? { maxFontSizeMultiplier: most } : undefined;
    if (link === undefined && limit === undefined && Object.keys(style).length === 0) return pieces;
    return [{ type: 'text', text: pieces, style, ...limit, ...link }];
  });
}

const lettersOf = (text: CellTextPiece | CellTextPiece[]): string => {
  if (Array.isArray(text)) return text.map(lettersOf).join('');
  return typeof text === 'object' && text !== null
    ? lettersOf(text.text as CellTextPiece | CellTextPiece[])
    : String(text ?? '');
};

// The words of a Text as its cell shows them.
export const wordsOf = (node: HostNode): string =>
  lettersOf(piecesOf(node, caseOf(flatten(node.props.style)), NO_LINKS));

// The letters that run from the left, and any letter that has a direction.
const DIRECTED = /[A-Za-z\u00aa-\u02b8\u0370-\u058f\u0590-\u1fff\u2c00-\ud83f\uf900-\uffdc]/;

// React Native reads it on iOS only, where a text runs as its first letter does without it.
function checkDirection(style: unknown, pieces: CellTextPiece[]): void {
  const { writingDirection = 'auto' } = flatten(style);
  if (Platform.OS !== 'ios' || writingDirection === 'auto') return;
  const first = DIRECTED.exec(lettersOf(pieces))?.[0];
  const own = first !== undefined && FROM_RIGHT.test(first) ? 'rtl' : 'ltr';
  if (writingDirection !== own) throw new NeedsViews('the style writingDirection');
}

// A pressable that has to hear of every touch: its own state draws how it looks while pressed, or only its handlers want to know.
export type Followed = { type: 'state' | 'handlers'; props: Props };
// The sort is of the component that takes the presses, none for one with a Pressability of its own.
type Press = { props: Props; sort?: Presser; pressedOpacity: number; followed?: Followed };

// React Native's components that take the touches of the view they draw, whether they do something with them or not, and how it shows.
// Made when the first row asks, as an app that has none need not load them.
type Presser = 'press' | 'touch' | 'fade' | 'highlight';
let pressers: Map<unknown, Presser> | undefined;
const makePressers = () =>
  new Map<unknown, Presser>([
    [(Pressable as { type?: unknown }).type ?? Pressable, 'press'],
    [Pressable, 'press'],
    [Text, 'press'],
    [TouchableWithoutFeedback, 'touch'],
    [TouchableOpacity, 'fade'],
    [TouchableHighlight, 'highlight'],
  ]);
const presserSortOf = (type: unknown): Presser | undefined => {
  pressers ??= makePressers();
  return pressers.get(type);
};
const hasPress = (props: Props) =>
  props.onPress || props.onLongPress || props.onPressIn || props.onPressOut;

// The props of the component that takes the presses of a view. The ones around it can have handlers of the same names.
export function presserOf(node: HostNode): Props | undefined {
  if (typeof node.props.onClick !== 'function') return undefined;
  for (let at = node.fiber.return; at !== null && typeof at.type !== 'string'; at = at.return) {
    const props = at.memoizedProps ?? {};
    if (hasPress(props) || presserSortOf(at.type) !== undefined) return props;
  }
  return undefined;
}

const isDisabled = (props: Props, touchable: boolean) =>
  (touchable
    ? (props.disabled ??
      props['aria-disabled'] ??
      (props.accessibilityState as Props | undefined)?.disabled)
    : props.disabled) === true;

// What the components between a view and the next one above it want from it: presses, and a look while it is pressed.
function pressOf(node: HostNode): Press | undefined {
  const clicks = typeof node.props.onClick === 'function';
  let found: Props | undefined;
  let sort: Presser | undefined;
  let above = 0;
  for (let at = node.fiber.return; at !== null && typeof at.type !== 'string'; at = at.return) {
    const props = at.memoizedProps ?? {};
    const type = at.type as { displayName?: unknown } | null;
    const name = type?.displayName;
    if (typeof name === 'string' && name.startsWith('Animated') && !isResting(at)) {
      throw new NeedsViews('an animated view');
    }
    if (props.accessible === false) throw new NeedsViews('accessible={false}');
    const own = presserSortOf(type);
    if (own === 'highlight') throw new NeedsViews('TouchableHighlight');
    if (!clicks) continue;
    if (found === undefined && (own !== undefined || hasPress(props))) {
      found = props;
      sort = own;
    } else if (found !== undefined && ++above === 1 && own === 'fade') sort = own;
  }
  // The class of a TouchableOpacity is inside of the component that an app has.
  const touchable = sort === 'fade';
  if (found?.onPressMove) throw new NeedsViews('onPressMove');
  // A component with a Pressability of its own. Its view has the handlers that know what to do.
  if (clicks && sort === undefined) {
    const props = found ?? {};
    return { props, pressedOpacity: 1, followed: { type: 'state', props } };
  }
  if (found === undefined || isDisabled(found, touchable)) return undefined;
  const state: Followed = { type: 'state', props: found };
  if (typeof found.children === 'function')
    return { props: found, sort, pressedOpacity: 1, followed: state };
  const listens = found.onPressIn || found.onPressOut;
  const heard: Followed | undefined = listens ? { type: 'handlers', props: found } : undefined;
  if (typeof found.style !== 'function') {
    // It fades to an opacity of its own, whatever it has at rest.
    const { opacity: rest = 1 } = flatten(found.style);
    const down = (found.activeOpacity as number | undefined) ?? 0.2;
    const faded = !touchable || !rest ? 1 : down / (rest as number);
    return { props: found, sort, pressedOpacity: faded, followed: heard };
  }
  const styled = found.style as (state: object) => unknown;
  const { opacity: rest = 1, ...others } = flatten(styled({ pressed: false, hovered: false }));
  const { opacity: down = 1, ...pressed } = flatten(styled({ pressed: true, hovered: false }));
  if (!sameValue(others, pressed))
    return { props: found, sort, pressedOpacity: 1, followed: state };
  const pressedOpacity = rest === 0 ? 1 : (down as number) / (rest as number);
  return { props: found, sort, pressedOpacity, followed: heard };
}

// What decides when a touch of it is a press. Its own Pressability counts the times of one that follows its touches.
function timesOf({ props, sort, followed }: Press, isText: boolean): Props {
  const { pressRetentionOffset, delayPressOut, delayLongPress } = props;
  const times: Props = {};
  if (pressRetentionOffset != null) times.pressRetentionOffset = pressRetentionOffset;
  // A Pressable stays pressed for at least 130 ms, and the older ones do not.
  if (followed?.type === 'state' || sort !== 'press') times.minPressDuration = 0;
  if (followed?.type === 'state' || isText) return times;
  const delayPressIn = sort === 'press' ? props.unstable_pressDelay : props.delayPressIn;
  if (delayPressIn != null) times.delayPressIn = delayPressIn;
  if (sort !== 'press' && delayPressOut != null) times.delayPressOut = delayPressOut;
  if (delayLongPress != null) times.delayLongPress = delayLongPress;
  return times;
}

const isSeen = (color: unknown) => {
  const processed = color == null ? 0 : processColor(color as string);
  return typeof processed !== 'number' || processed >>> 24 !== 0;
};

// Whether a view draws what is in it on its own layer, as React Native decides it for most views. For another one zIndex reaches
// the views around it.
function ordersItsOwn(props: Props): boolean {
  const { zIndex, opacity, transform, overflow, elevation, shadowColor } = flatten(props.style);
  return (
    props.collapsable === false ||
    props.accessible === true ||
    props.accessibilityElementsHidden === true ||
    (props.importantForAccessibility ?? 'auto') !== 'auto' ||
    typeof props.onClick === 'function' ||
    Boolean(props.nativeID) ||
    props.pointerEvents === 'none' ||
    props.pointerEvents === 'box-only' ||
    zIndex != null ||
    (opacity != null && opacity !== 1) ||
    (Array.isArray(transform) && transform.length > 0) ||
    overflow === 'hidden' ||
    overflow === 'scroll' ||
    isSeen(shadowColor) ||
    (Platform.OS === 'android' && Boolean(elevation))
  );
}

// Whether React Native makes a view for one with these props. Another one only gives a place to what is in it.
function hasItsOwnView(props: Props): boolean {
  const style = flatten(props.style);
  return (
    ordersItsOwn(props) ||
    Boolean(props.testID) ||
    isSeen(style.backgroundColor) ||
    Object.keys(style).some((key) => /^border.*Width$/.test(key) && style[key] != null) ||
    props.nativeBackgroundAndroid != null ||
    props.nativeForegroundAndroid != null ||
    (Platform.OS === 'android' && props.focusable === true)
  );
}

// The pointerEvents of a node in a pressable. Native counts the place of a press from the innermost view that takes touches, as
// React Native does.
function touchesOf({ type, props }: HostNode): unknown {
  // UIKit passes over a view that nobody sees.
  if (Platform.OS === 'ios' && Number(flatten(props.style).opacity ?? 1) < 0.01) return 'none';
  if (props.pointerEvents != null && props.pointerEvents !== 'auto') return props.pointerEvents;
  return type === 'RCTView' && !hasItsOwnView(props) ? 'box-none' : undefined;
}

const VIEW_PROPS = ['hitSlop', 'onLayout'];
const PRESSED_PROPS = [...VIEW_PROPS, 'nativeBackgroundAndroid', 'nativeForegroundAndroid'];

type NativeRipple = {
  type: string;
  attribute?: string;
  color?: number | object | null;
  borderless?: boolean;
  rippleRadius?: number | null;
  alpha?: number | null;
};

// The ripple React Native gives a view, as a pressable of a cell takes it.
function rippleOf(props: Props): Props | undefined {
  const under = props.nativeBackgroundAndroid as NativeRipple | null | undefined;
  const over = props.nativeForegroundAndroid as NativeRipple | null | undefined;
  const given = over ?? under;
  if (given == null || Platform.OS === 'ios') return undefined;
  const { type, attribute = '', color, rippleRadius, alpha } = given;
  const themed = type === 'ThemeAttrAndroid';
  if (themed && !attribute.startsWith('selectableItemBackground')) {
    throw new NeedsViews(`the background ${attribute}`);
  }
  if (typeof color === 'object' && color !== null)
    throw new NeedsViews('a system color of a ripple');
  const ripple: Props = {
    borderless: themed ? attribute.endsWith('Borderless') : given.borderless === true,
    foreground: over != null,
  };
  // A processed color is a number with the alpha first.
  if (color != null) ripple.color = colorOf(color);
  if (rippleRadius != null) ripple.radius = rippleRadius;
  if (alpha != null) ripple.alpha = alpha;
  return ripple;
}

function colorOf(processed: number): string {
  const hex = (processed >>> 0).toString(16).padStart(8, '0');
  return `#${hex.slice(2)}${hex.slice(0, 2)}`;
}

// Whether two plain values hold the same.
export const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) =>
    sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
};

export type Built = {
  // The row's own, null once React no longer runs the row.
  node: HostNode | null;
  tree: CellNode;
  // The nodes native has something to tell of, by their id: a press, the load of an image or a layout.
  heard: ReadonlyMap<string, HostNode>;
  followed: ReadonlyMap<string, Followed>;
  // Something in the row listens to its layout.
  measures: boolean;
};

export function treeOf(row: HostNode): Built {
  const heard = new Map<string, HostNode>();
  let measures = false;
  // The views with a label that React Native keeps.
  const named = new Set<Props>();
  const followed = new Map<string, Followed>();
  // The highest zIndex drawn so far among the views that are ordered together. A cell draws them as they come, which is the order
  // that zIndex asks for when it never goes down.
  let top = Number.NEGATIVE_INFINITY;
  const childrenOf = (node: HostNode): CellChild[] => {
    const around = top;
    // The views in one that orders its own are not among the ones next to it.
    const apart = ordersItsOwn(node.props);
    if (apart) top = Number.NEGATIVE_INFINITY;
    const cells = shown(node).map(inOrder);
    if (apart) top = around;
    return cells;
  };

  const inOrder = (child: HostNode | TextNode): CellChild => {
    const layer = 'text' in child ? 0 : Number(flatten(child.props.style).zIndex ?? 0);
    if (layer < top) throw new NeedsViews('zIndex');
    top = layer;
    const cell = nodeOf(child);
    const touches = pressables > 0 && !('text' in child) ? touchesOf(child) : undefined;
    return touches === undefined
      ? cell
      : ({ ...(cell as CellNode), pointerEvents: touches } as CellNode);
  };

  // How many views around the current one keep touches from what is inside them, and how many take presses.
  let shields = 0;
  let pressables = 0;
  // What native has to know of a press of a node, undefined for one that takes none.
  const pressIn = (node: HostNode): { cell: Props; press: Press } | undefined => {
    const press = pressOf(node);
    if (shields > 0 || node.props.pointerEvents === 'none') return undefined;
    if (press === undefined) return undefined;
    const id = String(node.id);
    heard.set(id, node);
    if (press.followed) followed.set(id, press.followed);
    const cell: Props = { id, ...timesOf(press, node.type === 'RCTText') };
    // Without it, a finger that stays down still gives a press when it lets go. Pressability tells the two apart by itself.
    const counts = press.followed?.type === 'state';
    const { onPress, onLongPress, android_disableSound, touchSoundDisabled } = press.props;
    if (typeof onLongPress !== 'function' || counts) cell.longPress = false;
    // Pressability plays the click of a press that it makes by itself, and only for an onPress.
    const plays = typeof onPress === 'function' && !android_disableSound && !touchSoundDisabled;
    if (Platform.OS === 'android' && (!plays || counts)) cell.silent = true;
    return { cell, press };
  };

  const pressable = (node: HostNode): Props | undefined => {
    const found = pressIn(node);
    if (found === undefined) return undefined;
    const { press } = found;
    const cell = {
      type: 'pressable',
      ...found.cell,
      pressedOpacity: press.pressedOpacity,
    } as Props;
    const { hitSlop } = press.props;
    if (hitSlop != null) cell.hitSlop = hitSlop;
    const ripple = rippleOf(node.props);
    if (ripple !== undefined) cell.android_ripple = ripple;
    return cell;
  };

  // A pressed Text turns grey on iOS.
  const linkOf: Linked = (text) => {
    const cell = pressIn(text)?.cell;
    if (cell !== undefined && text.props.suppressHighlighting === true)
      cell.suppressHighlighting = true;
    return cell;
  };

  const listen = (cell: Props, node: HostNode): void => {
    if (typeof node.props.onLayout !== 'function') return;
    cell.layoutId = String(node.id);
    heard.set(String(node.id), node);
    measures = true;
  };

  function nodeOf(node: HostNode | TextNode): CellChild {
    if ('text' in node) throw new NeedsViews('a text outside of Text');
    const { type, props } = node;
    if (node.sought === true) throw new NeedsViews('something that attaches to a native view');
    if (type === 'RCTView') {
      const press = pressable(node);
      const { pointerEvents } = props;
      if (press !== undefined && pointerEvents === 'box-none') {
        throw new NeedsViews('pointerEvents on a pressable');
      }
      const style = styleOf(props.style, false);
      const shield = pointerEvents === 'none' || pointerEvents === 'box-only' ? 1 : 0;
      shields += shield;
      if (press !== undefined) pressables++;
      const children = childrenOf(node);
      if (press !== undefined) pressables--;
      shields -= shield;
      // A disabled one has a ripple too, which never plays.
      const known = typeof props.onClick === 'function' ? PRESSED_PROPS : VIEW_PROPS;
      const cell: Props = press ?? { type: 'view' };
      if (press !== undefined && pointerEvents === 'box-only') cell.pointerEvents = pointerEvents;
      say(cell, props, 'View', known);
      if (press !== undefined) cell.accessibilityRole ??= 'none';
      listen(cell, node);
      cell.style = style;
      // A pressable is one element for a screen reader by itself. A disabled one and a group of views have to say it.
      if (press === undefined && props.accessible === true) cell.accessible = true;
      if (cell.accessibilityLabel !== undefined && hasItsOwnView(props)) named.add(cell);
      cell.children = children;
      return cell as CellNode;
    }
    if (type === 'RCTText') {
      const { numberOfLines, ellipsizeMode, allowFontScaling, maxFontSizeMultiplier } = props;
      if (numberOfLines && ellipsizeMode !== undefined && ellipsizeMode !== 'tail') {
        throw new NeedsViews('ellipsizeMode on Text');
      }
      const pieces = piecesOf(node, caseOf(flatten(props.style)), linkOf);
      checkDirection(props.style, pieces);
      const plain = pieces.every((piece) => typeof piece === 'string');
      const text: Props = { type: 'text', text: plain ? pieces.join('') : pieces };
      if (allowFontScaling === false) text.allowFontScaling = false;
      if (maxFontSizeMultiplier != null) text.maxFontSizeMultiplier = maxFontSizeMultiplier;
      const style = styleOf(props.style, true) as Props;
      if (numberOfLines) style.numberOfLines = numberOfLines;
      // On iOS its press is a link over the whole text, which draws the highlight.
      const link = Platform.OS === 'ios' ? linkOf(node) : undefined;
      if (link !== undefined) Object.assign(text, link);
      const press = Platform.OS === 'ios' ? undefined : pressable(node);
      say(press ?? text, props, 'Text', OUTER_TEXT_PROPS);
      if (press !== undefined) press.accessibilityRole ??= 'none';
      listen(press ?? text, node);
      if (typeof props.onTextLayout === 'function') {
        text.linesId = String(node.id);
        heard.set(String(node.id), node);
        measures = true;
      }
      text.style = style;
      if (press === undefined) return text as CellNode;
      // Its pressable sits where the text did.
      const place: Props = {};
      for (const key of Object.keys(style)) {
        if (!PLACE_KEYS.test(key)) continue;
        place[key] = style[key];
        delete style[key];
      }
      press.style = place;
      // It fills the pressable, which has its size.
      Object.assign(style, { flexGrow: 1, flexShrink: 1 });
      press.children = [text];
      return press as CellNode;
    }
    pressOf(node);
    if (type === 'RCTImageView') {
      const image = imageOf(props);
      listen(image as Props, node);
      // Its id tells native that the app listens to it.
      if (hearsLoads(props)) {
        image.id = String(node.id);
        heard.set(image.id, node);
      }
      return image;
    }
    if (shields > 0 && /Switch|Input|Slider|Button|Picker/.test(type)) {
      throw new NeedsViews(`pointerEvents around ${type}`);
    }
    if (node.children.length === 0 || !isBackdrop(type)) {
      const native = nativeOf(node);
      listen(native as Props, node);
      return native;
    }
    // It only draws behind what is in it, so a box holds both.
    const style = styleOf(props.style, false);
    const round: Props = { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 };
    for (const key in style) {
      if (/^border.*Width$/.test(key)) throw new NeedsViews(`a border around ${nameOf(type)}`);
      if (/Radius$/.test(key)) round[key] = style[key as keyof CellStyle];
    }
    const own: Props = {};
    const outer: Props = {};
    for (const key in props) (OF_ANY_VIEW.test(key) ? outer : own)[key] = props[key];
    const around: Props = { type: 'view', style };
    say(around, outer, nameOf(type), []);
    if (props.accessible === true) around.accessible = true;
    if (around.accessibilityLabel !== undefined) named.add(around);
    const shield = props.pointerEvents === 'none' || props.pointerEvents === 'box-only' ? 1 : 0;
    shields += shield;
    around.children = [{ ...nativeOf(node, own), style: round }, ...childrenOf(node)];
    shields -= shield;
    listen(around, node);
    return around as CellNode;
  }

  const children = shown(row)
    .flatMap((child) => ('type' in child && child.type === LINE ? shown(child) : child))
    .map(inOrder) as CellNode[];
  if (row.props.beside === true) {
    const tree = { type: 'view', style: SIDE_BY_SIDE, children } as CellNode;
    if (Platform.OS === 'android') readTextByText(tree, named);
    return { node: row, tree, heard, followed, measures };
  }
  const only = children[0];
  const alone =
    children.length === 1 && !Object.keys(only?.style ?? {}).some((key) => IN_PARENT.test(key));
  const tree = alone ? (only as CellNode) : ({ type: 'view', children } as CellNode);
  if (Platform.OS === 'android') readTextByText(tree, named);
  return {
    node: row,
    tree,
    heard,
    followed,
    measures,
  };
}

// TalkBack reads a cell as one element with all of its words. In a FlatList it stops at each text, and at a label only where React
// Native makes a view for it.
function readTextByText(tree: CellNode, named: ReadonlySet<Props>): void {
  const visit = (node: Props, isRow: boolean) => {
    if (node.type === 'text' && node.text !== '' && !isRow) node.accessible ??= true;
    // An accessible view and a pressable have the words in them.
    if (node.type !== 'view' || node.accessible === true) return;
    if (!named.has(node) && (isRow || node.accessibilityLabel !== undefined))
      node.accessible = false;
    for (const child of (node.children ?? []) as Props[]) visit(child, false);
  };
  visit(tree as Props, true);
}

const LOADS = ['onLoadStart', 'onLoad', 'onLoadEnd', 'onError'];
export const hearsLoads = (props: Props) => LOADS.some((name) => typeof props[name] === 'function');
const IMAGE_PROPS = [
  ...LOADS,
  'onLayout',
  'source',
  'src',
  'resizeMode',
  'tintColor',
  'headers',
  'shouldNotifyLoadEvents',
  'borderRadius',
];

// What an Image can draw in another way than a cell does.
const IMAGE_LOOKS = ['blurRadius', 'defaultSource', 'loadingIndicatorSrc', 'capInsets'];

function imageOf(props: Props): CellNode {
  const cell: Props = { type: 'image' };
  for (const key of IMAGE_LOOKS)
    if (props[key] && !isEmpty(props[key])) throw new NeedsViews(`${key} of an Image`);
  say(cell, props, 'Image', IMAGE_PROPS);
  const sources = (Array.isArray(props.source) ? props.source : [props.source]) as (
    | Props
    | undefined
  )[];
  const source = sources[0];
  if (sources.length > 1) throw new NeedsViews('several sources of an Image');
  if (source?.method || source?.body || source?.cache)
    throw new NeedsViews('a request of an Image');
  const uri = source?.uri;
  if (typeof uri !== 'string' || uri === '') throw new NeedsViews('an Image without an address');
  const {
    resizeMode: styled,
    objectFit,
    tintColor: tinted,
    overflow: _hidden,
    ...style
  } = { borderRadius: props.borderRadius, ...flatten(props.style) } as Props;
  const resizeMode = props.resizeMode ?? styled ?? objectFit;
  if (resizeMode != null && !/^(cover|contain|stretch|center)$/.test(String(resizeMode))) {
    throw new NeedsViews(`resizeMode ${resizeMode}`);
  }
  const tintColor = props.tintColor ?? tinted;
  cell.source = (source?.headers ? { uri, headers: source.headers } : uri) as CellImageSource;
  if (resizeMode != null) cell.resizeMode = resizeMode;
  if (typeof tintColor === 'object' && tintColor !== null)
    throw new NeedsViews('a system color of an Image');
  const tint = tintColor == null ? undefined : colorIn(tintColor);
  if (tint !== undefined) cell.tintColor = tint;
  cell.style = styleOf(style, false);
  return cell as CellNode;
}

// Names of colors become numbers. A library that did so itself gives numbers already.
const colorsOf = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(colorsOf)
    : typeof value === 'string'
      ? processColor(value)
      : value;

// What a cell can hold as a value. A shared object of Expo, such as a loaded image, is more than its fields.
const isPlain = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) return true;
  if (Array.isArray(value)) return value.every(isPlain);
  const prototype = Object.getPrototypeOf(value);
  return (
    (prototype === null || prototype === Object.prototype) && Object.values(value).every(isPlain)
  );
};

// What a view of a library that holds others says or takes as any view does.
const OF_ANY_VIEW = /^(accessib|aria-|importantForAccessibility$|testID$|role$|pointerEvents$)/;
// What the cell itself takes of a native view, not the view.
const OUTSIDE = new Set(['children', 'style', 'ref', 'onLayout']);

// Any other view a library registered, by its name. One that holds views or tells the app something needs React.
function nativeOf(node: HostNode, given: Props = node.props): CellNode {
  if (node.type === FAILED) throw new NeedsViews(node.props.why as string, true);
  if (node.children.length > 0 && !isBackdrop(node.type))
    throw new NeedsViews(`views inside ${node.type}`);
  // A screen reader says that it is in progress, which a cell does not.
  if (/ActivityIndicator|ProgressBar/.test(node.type)) throw new NeedsViews('a spinner');
  const fromExpo = isExpo(node.type);
  if (fromExpo && hasCaller(node)) throw new NeedsViews('a ref to a view of Expo');
  const config = fromExpo ? configOf(node.type) : undefined;
  const props: Props = {};
  for (const [key, value] of Object.entries(given)) {
    if (value === undefined || OUTSIDE.has(key)) continue;
    // Its own props, and those of any view.
    const ofViews = sortOf(key) !== 'quiet' || key === 'pointerEvents';
    if (fromExpo && !ofViews && !reaches(node, key, config)) continue;
    if (typeof value === 'function') {
      if (fromExpo && !reaches(node, key, config)) continue;
      throw new NeedsViews(`${key} on ${node.type}`);
    }
    if (fromExpo && !isPlain(value)) throw new NeedsViews(`${key} on ${node.type}`);
    props[key] = /colors?$/i.test(key) ? colorsOf(value) : value;
  }
  const name = fromExpo ? nameOf(node.type) : node.type;
  return { type: 'native', name, props, style: styleOf(node.props.style, false) };
}
