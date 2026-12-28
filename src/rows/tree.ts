import {
  Platform,
  processColor,
  StyleSheet,
  TouchableHighlight,
  TouchableOpacity,
} from 'react-native';
import { SIDE_BY_SIDE } from '../separators';
import type { CellChild, CellImageSource, CellNode, CellStyle, CellTextPiece } from '../types';
import { FAILED, type HostNode, LINE, type TextNode } from './renderer';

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
  'color fontSize fontWeight fontFamily fontStyle lineHeight letterSpacing textAlign textDecorationLine'.split(
    ' ',
  ),
);
// Where a text sits in its parent, which its pressable takes over.
const PLACE_KEYS =
  /^(flex|flexGrow|flexShrink|flexBasis|alignSelf|position|top|left|right|bottom|start|end|width|maxWidth|minWidth|margin.*)$/;
// Styles a cell takes as an object or a list.
const OBJECT_KEYS = new Set(['shadowOffset', 'transform', 'transformOrigin']);
// Styles a cell has only as numbers.
const NUMBER_KEYS = /^(aspectRatio|border.*Radius)$/;
// What a parent does with its child. The root of a cell has no parent that would.
const IN_PARENT =
  /^(margin.*|flex|flexGrow|flexShrink|flexBasis|alignSelf|position|top|left|right|bottom|start|end)$/;
// Styles whose loss nobody sees.
const SMALL_KEYS = new Set(['borderCurve', 'textTransform', 'cursor', 'userSelect']);

// Props that a cell shows in its own way, or that change nothing a person sees or hears. Handlers of touches come through onClick.
const QUIET =
  /^(children|style|key|ref|collapsable|collapsableChildren|nativeID|focusable|accessible|suppressHighlighting|isHighlighted|isPressable|disabled|selectionColor|onClick|onFocus|onBlur|onKey(Down|Up).*|on(Start|Move)ShouldSetResponder.*|onResponder.*|onMouse(Enter|Leave)|onPointer(Enter|Leave))$/;
const TEXT_PROPS = ['numberOfLines', 'ellipsizeMode', 'allowFontScaling'];
const HANDLERS = ['onPress', 'onLongPress', 'onPressIn', 'onPressOut', 'onPressMove'];

const flatten = (style: unknown) => (StyleSheet.flatten(style as never) ?? {}) as Props;

export function styleOf(style: unknown, text: boolean): CellStyle {
  const known: Props = {};
  for (const [key, value] of Object.entries(flatten(style))) {
    if (value === undefined || value === null || SMALL_KEYS.has(key)) continue;
    // Every Text of React Native hides what overflows, as a cell's does.
    if (key === 'overflow' && (text || value === 'visible')) continue;
    if (!STYLE_KEYS.has(key) && !(text && TEXT_KEYS.has(key))) {
      throw new NeedsViews(`the style ${key}`);
    }
    const odd =
      typeof value === 'object'
        ? !OBJECT_KEYS.has(key)
        : typeof value === 'string' && NUMBER_KEYS.test(key);
    if (odd) throw new NeedsViews(`a value of the style ${key}`);
    known[key] = value;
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

const SAID = ['testID', 'accessibilityLabel', 'accessibilityRole', 'accessibilityHint'];

// Takes what a cell says about any node, and stops at a prop it has no word for.
function common(props: Props, kind: string, known: readonly string[]): Props {
  const taken: Props = {};
  for (const [key, value] of Object.entries(props)) {
    if (key === 'accessibilityState') {
      // React Native's components name every state, most of them undefined. An unchecked one is false.
      const states = Object.entries((value ?? {}) as Props).filter(([, state]) => state != null);
      if (states.length > 0) taken[key] = Object.fromEntries(states);
      continue;
    }
    if (key === 'pointerEvents' ? value !== 'none' && value !== 'box-only' : isEmpty(value))
      continue;
    // A handler of touches that no Pressable gave it, such as a PanResponder's.
    if (/Responder/.test(key) && typeof props.onClick !== 'function') {
      throw new NeedsViews(`${key} on ${kind}`);
    }
    if (SAID.includes(key)) taken[key] = value;
    else if (!QUIET.test(key) && !known.includes(key)) throw new NeedsViews(`${key} on ${kind}`);
  }
  return taken;
}

const shown = (node: HostNode) => node.children.filter((child) => child.hidden !== true);

const cased = (words: string, how: unknown) =>
  how === 'uppercase' ? words.toUpperCase() : how === 'lowercase' ? words.toLowerCase() : words;

// Each platform has its own idea of capitalize.
function caseOf(style: Props, around?: unknown): unknown {
  if (style.textTransform === 'capitalize') throw new NeedsViews('textTransform capitalize');
  return style.textTransform ?? around;
}

// The words of a Text, and the texts inside it that look different. One that takes a press or has a name of its own needs React.
function piecesOf(node: HostNode, how: unknown): CellTextPiece[] {
  return shown(node).flatMap((child): CellTextPiece[] => {
    if ('text' in child) return [cased(child.text, how)];
    if (child.type !== 'RCTVirtualText' && child.type !== 'RCTText') {
      throw new NeedsViews('a view inside Text');
    }
    if (
      child.props.onClick ||
      Object.keys(common(child.props, 'Text inside Text', TEXT_PROPS)).length > 0
    ) {
      throw new NeedsViews('a Text with its own press or name inside Text');
    }
    const pieces = piecesOf(child, caseOf(flatten(child.props.style), how));
    const style = styleOf(child.props.style, true);
    if (Object.keys(style).length === 0) return pieces;
    return [{ type: 'text', text: pieces, style }];
  });
}

type Press = { props: Props; pressedOpacity: number };

// What the components between a view and the next one above it want from it: presses, and a look while it is pressed.
function pressOf(node: HostNode): Press | undefined {
  const clicks = typeof node.props.onClick === 'function';
  let found: Props | undefined;
  let faded: number | undefined;
  let animated = false;
  for (let at = node.fiber.return; at !== null && typeof at.type !== 'string'; at = at.return) {
    const props = at.memoizedProps ?? {};
    const name = (at.type as { displayName?: unknown } | null)?.displayName;
    if (typeof name === 'string' && name.startsWith('Animated')) animated = true;
    if (props.accessible === false) throw new NeedsViews('accessible={false}');
    if (at.type === TouchableHighlight) throw new NeedsViews('TouchableHighlight');
    if (at.type === TouchableOpacity) faded = (props.activeOpacity as number | undefined) ?? 0.2;
    if (!clicks || !HANDLERS.some((handler) => props[handler])) continue;
    if (props.onPressIn || props.onPressOut || props.onPressMove) {
      throw new NeedsViews('onPressIn or onPressOut');
    }
    if (props.onLongPress && props.delayLongPress != null) throw new NeedsViews('delayLongPress');
    if (at.ref || props.ref || props.hostRef) throw new NeedsViews('a ref to a view');
    found ??= props;
  }
  // A TouchableOpacity is an animated view that only moves while it is pressed.
  if (animated && faded === undefined) throw new NeedsViews('an animated view');
  if (!clicks && node.type === 'RCTView' && node.fiber.ref) throw new NeedsViews('a ref to a view');
  if (found === undefined || found.disabled === true) return undefined;
  if (typeof found.children === 'function') throw new NeedsViews('children that depend on pressed');
  if (typeof found.style !== 'function') return { props: found, pressedOpacity: faded ?? 1 };
  const styled = found.style as (state: object) => unknown;
  const { opacity: rest = 1, ...others } = flatten(styled({ pressed: false, hovered: false }));
  const { opacity: down = 1, ...pressed } = flatten(styled({ pressed: true, hovered: false }));
  if (!sameValue(others, pressed)) throw new NeedsViews('a style that depends on pressed');
  return { props: found, pressedOpacity: rest === 0 ? 1 : (down as number) / (rest as number) };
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

// The nodes that take presses, by the id native tells a press with.
export type Built = { tree: CellNode; presses: Map<string, HostNode> };

export function treeOf(row: HostNode): Built {
  const presses = new Map<string, HostNode>();
  const childrenOf = (node: HostNode) => shown(node).map(nodeOf);

  const pressable = (node: HostNode): Props | undefined => {
    const press = pressOf(node);
    if (press === undefined) return undefined;
    const id = String(node.id);
    presses.set(id, node);
    const slop = press.props.hitSlop as CellNode['hitSlop'] | null;
    return {
      type: 'pressable',
      id,
      pressedOpacity: press.pressedOpacity,
      ...(slop == null ? undefined : { hitSlop: slop }),
    };
  };

  function nodeOf(node: HostNode | TextNode): CellChild {
    if ('text' in node) throw new NeedsViews('a text outside of Text');
    const { type, props } = node;
    if (node.sought === true) throw new NeedsViews('something that attaches to a native view');
    if (type === 'RCTView') {
      const press = pressable(node);
      const base = { ...common(props, 'View', ['hitSlop']), style: styleOf(props.style, false) };
      // A pressable is one element for a screen reader by itself. A disabled one and a group of views have to say it.
      const single = press === undefined && props.accessible === true;
      return {
        ...(press ?? { type: 'view' }),
        ...base,
        ...(single ? { accessible: true } : undefined),
        children: childrenOf(node),
      } as CellNode;
    }
    if (type === 'RCTText') {
      const { numberOfLines, ellipsizeMode, allowFontScaling } = props;
      if (numberOfLines && ellipsizeMode !== undefined && ellipsizeMode !== 'tail') {
        throw new NeedsViews('ellipsizeMode on Text');
      }
      const pieces = piecesOf(node, caseOf(flatten(props.style)));
      const plain = pieces.every((piece) => typeof piece === 'string');
      const text = {
        type: 'text',
        text: plain ? pieces.join('') : pieces,
        ...(allowFontScaling === false ? { allowFontScaling } : undefined),
      };
      const said = common(props, 'Text', TEXT_PROPS);
      const style = styleOf(props.style, true) as Props;
      if (numberOfLines) style.numberOfLines = numberOfLines;
      const press = pressable(node);
      if (press === undefined) return { ...text, ...said, style } as CellNode;
      if (Platform.OS === 'ios' && props.suppressHighlighting !== true) {
        throw new NeedsViews('the highlight of a pressed Text');
      }
      // Its pressable sits where the text did.
      const place: Props = {};
      for (const key of Object.keys(style)) {
        if (!PLACE_KEYS.test(key)) continue;
        place[key] = style[key];
        delete style[key];
      }
      return { ...press, ...said, style: place, children: [{ ...text, style }] } as CellNode;
    }
    pressOf(node);
    return type === 'RCTImageView' ? imageOf(props) : nativeOf(node);
  }

  const children = shown(row)
    .flatMap((child) => ('type' in child && child.type === LINE ? shown(child) : child))
    .map(nodeOf) as CellNode[];
  if (row.props.beside === true) {
    return { tree: { type: 'view', style: SIDE_BY_SIDE, children } as CellNode, presses };
  }
  const only = children[0];
  const alone =
    children.length === 1 && !Object.keys(only?.style ?? {}).some((key) => IN_PARENT.test(key));
  return { tree: alone ? (only as CellNode) : ({ type: 'view', children } as CellNode), presses };
}

function imageOf(props: Props): CellNode {
  const base = common(props, 'Image', [
    'source',
    'src',
    'resizeMode',
    'tintColor',
    'headers',
    'shouldNotifyLoadEvents',
  ]);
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
  } = flatten(props.style);
  const resizeMode = props.resizeMode ?? styled ?? objectFit;
  if (resizeMode != null && !/^(cover|contain|stretch|center)$/.test(String(resizeMode))) {
    throw new NeedsViews(`resizeMode ${resizeMode}`);
  }
  const tintColor = props.tintColor ?? tinted;
  return {
    type: 'image',
    ...base,
    source: (source?.headers ? { uri, headers: source.headers } : uri) as CellImageSource,
    ...(resizeMode == null ? undefined : { resizeMode: resizeMode as CellNode['resizeMode'] }),
    ...(tintColor == null ? undefined : { tintColor: tintColor as CellNode['tintColor'] }),
    style: styleOf(style, false),
  };
}

// Names of colors become numbers. A library that did so itself gives numbers already.
const colorsOf = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(colorsOf)
    : typeof value === 'string'
      ? processColor(value)
      : value;

// Any other view a library registered, by its name. One that holds views or tells the app something needs React.
function nativeOf(node: HostNode): CellNode {
  if (node.type === FAILED) throw new NeedsViews('its component threw or waits', true);
  if (node.children.length > 0) throw new NeedsViews(`views inside ${node.type}`);
  // A screen reader says that it is in progress, which a cell does not.
  if (/ActivityIndicator|ProgressBar/.test(node.type)) throw new NeedsViews('a spinner');
  const props: Props = {};
  for (const [key, value] of Object.entries(node.props)) {
    if (value === undefined || key === 'children' || key === 'style' || key === 'ref') continue;
    if (typeof value === 'function') throw new NeedsViews(`${key} on ${node.type}`);
    props[key] = /colors?$/i.test(key) ? colorsOf(value) : value;
  }
  return { type: 'native', name: node.type, props, style: styleOf(node.props.style, false) };
}
