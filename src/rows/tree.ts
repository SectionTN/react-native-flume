import { processColor, StyleSheet, TouchableHighlight, TouchableOpacity } from 'react-native';
import type { CellChild, CellImageSource, CellNode, CellStyle } from '../types';
import { FAILED, type HostNode, type TextNode } from './renderer';

// The cell tree of a row's nodes, as React Native's own components give them to a renderer.

type Props = Record<string, unknown>;

// Thrown for what a cell cannot show exactly, with the reason. The row stays a React row.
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
    'borderTopRightRadius borderBottomLeftRadius borderBottomRightRadius borderWidth borderColor shadowColor ' +
    'shadowOpacity shadowRadius shadowOffset elevation'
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
// Styles whose loss nobody sees.
const SMALL_KEYS = new Set(['borderCurve', 'textTransform', 'cursor', 'userSelect']);

// Props that a cell shows in its own way, or that change nothing a person sees or hears. Handlers of touches come through onClick.
const QUIET =
  /^(children|style|key|ref|collapsable|collapsableChildren|nativeID|focusable|testID|accessibilityLabel|suppressHighlighting|isHighlighted|isPressable|disabled|selectionColor|dataDetectorType|onClick|onFocus|onBlur|onKey(Down|Up).*|on(Start|Move)ShouldSetResponder.*|onResponder.*|onMouse(Enter|Leave)|onPointer(Enter|Leave))$/;

export function styleOf(style: unknown, text: boolean): CellStyle {
  const flat = (StyleSheet.flatten(style as never) ?? {}) as Props;
  const known: Props = {};
  for (const [key, value] of Object.entries(flat)) {
    if (value === undefined || value === null || SMALL_KEYS.has(key)) continue;
    // Every Text of React Native hides what overflows, as a cell's does.
    if (key === 'overflow' && (text || value === 'visible')) continue;
    if (!STYLE_KEYS.has(key) && !(text && TEXT_KEYS.has(key)))
      throw new NeedsViews(`the style ${key}`);
    if (typeof value === 'object' && key !== 'shadowOffset')
      throw new NeedsViews(`a value of the style ${key}`);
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

// Takes what a cell says about any node, and stops at a prop it has no word for.
function common(props: Props, kind: string, role: string, known: readonly string[]): Props {
  const taken: Props = {};
  for (const key of ['testID', 'accessibilityLabel'])
    if (props[key] != null) taken[key] = props[key];
  for (const [key, value] of Object.entries(props)) {
    if (key === 'pointerEvents' ? value !== 'none' && value !== 'box-only' : isEmpty(value))
      continue;
    if (QUIET.test(key) || known.includes(key)) continue;
    // A pressable is one element for a screen reader. Another view that groups its children is not.
    if (key === 'accessible' && (kind !== 'View' || typeof props.onClick === 'function')) continue;
    if (key === 'accessibilityRole' && value === role) continue;
    throw new NeedsViews(`${key} on ${kind}`);
  }
  return taken;
}

const cased = (text: string, how: unknown) =>
  how === 'uppercase'
    ? text.toUpperCase()
    : how === 'lowercase'
      ? text.toLowerCase()
      : how === 'capitalize'
        ? text.replace(/(^|\s)\S/g, (letter) => letter.toUpperCase())
        : text;

// The texts of a Text. One inside it that looks different or takes a press needs React.
function textOf(node: HostNode | TextNode): string {
  if ('text' in node) return node.text;
  if (node.type !== 'RCTVirtualText' && node.type !== 'RCTText')
    throw new NeedsViews('a view inside Text');
  return node.children
    .map((child) => {
      if ('text' in child) return child.text;
      if (child.props.onClick || Object.keys(styleOf(child.props.style, true)).length > 0) {
        throw new NeedsViews('a Text with its own style or press inside Text');
      }
      return textOf(child);
    })
    .join('');
}

// The component a view belongs to that wants its presses, such as a Pressable, and how the view looks while it is pressed.
function pressOf(node: HostNode): { props: Props; pressedOpacity: number } | undefined {
  let found: Props | undefined;
  let pressedOpacity = 1;
  for (let at = node.fiber.return; at !== null && typeof at.type !== 'string'; at = at.return) {
    const props = at.memoizedProps;
    if (found === undefined && props !== null && (props.onPress || props.onLongPress))
      found = props;
    if (at.type === TouchableHighlight) throw new NeedsViews('TouchableHighlight');
    if (at.type === TouchableOpacity)
      pressedOpacity = (props?.activeOpacity as number | undefined) ?? 0.2;
  }
  if (found === undefined) return undefined;
  if (typeof found.children === 'function') throw new NeedsViews('children that depend on pressed');
  if (typeof found.style === 'function') {
    const look = (pressed: boolean) =>
      (StyleSheet.flatten(
        (found.style as (state: object) => unknown)({ pressed, hovered: false }) as never,
      ) ?? {}) as Props;
    const { opacity: rest = 1, ...others } = look(false);
    const { opacity: down = 1, ...pressed } = look(true);
    if (!sameValue(others, pressed)) throw new NeedsViews('a style that depends on pressed');
    pressedOpacity = rest === 0 ? 1 : (down as number) / (rest as number);
  }
  return { props: found, pressedOpacity };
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

export type Built = { tree: CellNode; presses: HostNode[] };

export function treeOf(row: HostNode): Built {
  const presses: HostNode[] = [];
  const childrenOf = (node: HostNode) => node.children.map(nodeOf);

  // A node takes presses when React Native gave it a click handler and something above it wants the press.
  const pressable = (node: HostNode): Props | undefined => {
    if (typeof node.props.onClick !== 'function') return undefined;
    const press = pressOf(node);
    if (press === undefined || press.props.disabled === true) return undefined;
    if (!isEmpty(press.props.hitSlop) && press.props.hitSlop !== 0) throw new NeedsViews('hitSlop');
    presses.push(node);
    return {
      type: 'pressable',
      id: String(presses.length - 1),
      pressedOpacity: press.pressedOpacity,
    };
  };

  function nodeOf(node: HostNode | TextNode): CellChild {
    if ('text' in node) throw new NeedsViews('a text outside of Text');
    const { type, props } = node;
    if (type === 'RCTView') {
      const base = {
        ...common(props, 'View', 'button', []),
        style: styleOf(props.style, false),
      };
      const press = pressable(node);
      return { ...(press ?? { type: 'view' }), ...base, children: childrenOf(node) } as CellNode;
    }
    if (type === 'RCTText') {
      const base = common(props, 'Text', 'text', [
        'numberOfLines',
        'ellipsizeMode',
        'allowFontScaling',
      ]);
      const { numberOfLines, ellipsizeMode, allowFontScaling } = props;
      if (numberOfLines && ellipsizeMode !== undefined && ellipsizeMode !== 'tail') {
        throw new NeedsViews('ellipsizeMode on Text');
      }
      const style = styleOf(props.style, true) as Props;
      if (numberOfLines) style.numberOfLines = numberOfLines;
      const how = (StyleSheet.flatten(props.style as never) as Props | undefined)?.textTransform;
      const text = {
        type: 'text',
        ...base,
        text: cased(textOf(node), how),
        ...(allowFontScaling === false ? { allowFontScaling } : undefined),
      };
      const press = pressable(node);
      if (press === undefined) return { ...text, style } as CellNode;
      const place: Props = {};
      for (const key of Object.keys(style)) {
        if (!PLACE_KEYS.test(key)) continue;
        place[key] = style[key];
        delete style[key];
      }
      return { ...press, style: place, children: [{ ...text, style }] } as CellNode;
    }
    if (type === 'RCTImageView') return imageOf(props);
    return nativeOf(node);
  }

  const [only, ...others] = row.children;
  const tree =
    only !== undefined && others.length === 0
      ? (nodeOf(only) as CellNode)
      : ({ type: 'view', children: childrenOf(row) } as CellNode);
  return { tree, presses };
}

function imageOf(props: Props): CellNode {
  const base = common(props, 'Image', 'image', [
    'source',
    'src',
    'resizeMode',
    'tintColor',
    'headers',
    'defaultSource',
    'shouldNotifyLoadEvents',
  ]);
  const source = (Array.isArray(props.source) ? props.source[0] : props.source) as
    | { uri?: unknown; headers?: unknown }
    | undefined;
  const uri = source?.uri;
  if (typeof uri !== 'string' || !/^(https?|file|content|data):/.test(uri)) {
    throw new NeedsViews('an image from the app itself');
  }
  const flat = { ...((StyleSheet.flatten(props.style as never) ?? {}) as Props) };
  const resizeMode = props.resizeMode ?? flat.resizeMode ?? flat.objectFit;
  const tintColor = props.tintColor ?? flat.tintColor;
  for (const key of ['resizeMode', 'objectFit', 'tintColor', 'overflow']) delete flat[key];
  return {
    type: 'image',
    ...base,
    source: (source?.headers ? { uri, headers: source.headers } : uri) as CellImageSource,
    ...(resizeMode == null ? undefined : { resizeMode: resizeMode as CellNode['resizeMode'] }),
    ...(tintColor == null ? undefined : { tintColor: tintColor as CellNode['tintColor'] }),
    style: styleOf(flat, false),
  };
}

// Any other view a library registered, by its name. One that holds views or tells the app something needs React.
function nativeOf(node: HostNode): CellNode {
  if (node.type === FAILED) throw new NeedsViews('its component threw', true);
  if (node.children.length > 0) throw new NeedsViews(`views inside ${node.type}`);
  const props: Props = {};
  for (const [key, value] of Object.entries(node.props)) {
    if (value === undefined || key === 'children' || key === 'style' || key === 'ref') continue;
    if (typeof value === 'function') throw new NeedsViews(`${key} on ${node.type}`);
    props[key] = /colors?$/i.test(key) ? processColor(value as never) : value;
  }
  return { type: 'native', name: node.type, props, style: styleOf(node.props.style, false) };
}
