import {
  type ComponentType,
  createElement,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Image, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { CellChild, CellImageSource, CellNode, CellStyle } from '../types';
import { NeedsReact, NeedsRender, type ReadContext, type Run, rowRunner } from './hooks';

// Turns the element of a row into a cell tree. What a cell cannot show exactly becomes a React part with its real element.

type Props = Record<string, unknown>;
type Context = { $$typeof?: symbol };
type Provided = readonly [context: Context, value: unknown][];

export type RowPart = { element: ReactElement; component: unknown; why: string };
export type RowPress = { onPress?: () => void; onLongPress?: () => void };
export type BuiltRow = { tree: CellNode; parts: RowPart[]; presses: RowPress[] };
// The node of the n-th part of a row, given what the part is.
export type PlacePart = (at: number, component: unknown) => CellNode;

const REACT = (name: string) => Symbol.for(`react.${name}`);
const MEMO = REACT('memo');
const FORWARD_REF = REACT('forward_ref');
const CONTEXT = REACT('context');
const CONSUMER = REACT('consumer');

const STYLE_KEYS = new Set<string>(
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
const TEXT_KEYS = new Set<string>(
  'color fontSize fontWeight fontFamily fontStyle lineHeight letterSpacing textAlign textDecorationLine'.split(
    ' ',
  ),
);
// Props that change nothing a person sees or hears.
const SILENT = new Set([
  'children',
  'style',
  'key',
  'collapsable',
  'nativeID',
  'suppressHighlighting',
]);

const isPlain = (value: unknown) => typeof value !== 'object' || value === null;

function styleOf(style: unknown, text: boolean): CellStyle {
  const flat = (StyleSheet.flatten(style as never) ?? {}) as Props;
  const known: Props = {};
  for (const [key, value] of Object.entries(flat)) {
    if (value === undefined || value === null) continue;
    if (key === 'overflow' && value === 'visible') continue;
    if (key === 'textTransform' && text) continue;
    if (!STYLE_KEYS.has(key) && !(text && TEXT_KEYS.has(key)))
      throw new NeedsReact(`the style ${key}`);
    if (!isPlain(value) && key !== 'shadowOffset')
      throw new NeedsReact(`a value of the style ${key}`);
    known[key] = value;
  }
  return known as CellStyle;
}

// The props of a cell node among those of the element. Any other that is set needs React.
function propsOf(kind: string, props: Props, known: readonly string[]): Props {
  const taken: Props = {};
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || SILENT.has(key)) continue;
    if (!known.includes(key)) throw new NeedsReact(`${key} on ${kind}`);
    taken[key] = value;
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

const COMMON = ['testID', 'accessibilityLabel', 'accessible'];

const nameOf = (component: unknown): string => {
  const type = component as
    | { displayName?: string; name?: string; type?: unknown; render?: unknown }
    | undefined;
  if (typeof component === 'string') return component;
  return (
    type?.displayName ||
    type?.name ||
    (type?.type || type?.render ? nameOf(type.type ?? type.render) : 'a component')
  );
};

export function rowBuilder(readContext: ReadContext, placePart: PlacePart) {
  let provided: Provided = [];
  let row: BuiltRow;
  const read: ReadContext = (context) => {
    for (let i = provided.length - 1; i >= 0; i--) {
      const entry = provided[i] as Provided[number];
      if (entry[0] === context) return entry[1];
    }
    return readContext(context);
  };
  const run: Run = rowRunner(read);

  function part(element: ReactElement, error: unknown): CellNode {
    // An error of the component itself shows where React runs it.
    const why = error instanceof NeedsReact ? error.why : 'it threw';
    const real = provided.reduceRight<ReactElement>(
      (child, [context, value]) =>
        createElement(context as unknown as ComponentType<Props>, { value }, child),
      element,
    );
    row.parts.push({
      element: real,
      component: element.type,
      why: `${nameOf(element.type)}: ${why}`,
    });
    return placePart(row.parts.length - 1, element.type);
  }

  // Runs what builds an element. When that needs React, the element is a part, and what was found inside it goes.
  function attempt(
    element: ReactElement,
    build: () => CellChild | CellChild[],
  ): CellChild | CellChild[] {
    const parts = row.parts.length;
    const presses = row.presses.length;
    const before = provided;
    try {
      return build();
    } catch (error) {
      provided = before;
      if (error instanceof NeedsRender) throw error;
      row.parts.length = parts;
      row.presses.length = presses;
      return part(element, error);
    }
  }

  function within<T>(context: Context, value: unknown, build: () => T): T {
    const before = provided;
    provided = [...provided, [context, value]];
    try {
      return build();
    } finally {
      provided = before;
    }
  }

  // The function behind memo and forwardRef, undefined for a class or anything else.
  function functionOf(type: unknown): ((props: Props) => ReactNode) | undefined {
    let found = type as { $$typeof?: symbol; type?: unknown; render?: unknown };
    while (found?.$$typeof === MEMO) found = found.type as typeof found;
    const target = found?.$$typeof === FORWARD_REF ? found.render : found;
    if (typeof target !== 'function') return undefined;
    return target.prototype?.isReactComponent ? undefined : (target as (props: Props) => ReactNode);
  }

  function textOf(node: ReactNode): string {
    if (node === null || node === undefined || typeof node === 'boolean') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (!isValidElement(node)) return String(node);
    const { type, props } = node as ReactElement<Props>;
    if (type === Fragment) return textOf(props.children as ReactNode);
    const component = type === Text ? undefined : functionOf(type);
    if (component === undefined) throw new NeedsReact('an element inside Text');
    return textOf(run(component, props) as ReactNode);
  }

  function host(element: ReactElement<Props>): CellNode | undefined {
    const { type, props } = element;
    if (type === View) {
      return {
        type: 'view',
        ...propsOf('View', props, COMMON),
        style: styleOf(props.style, false),
        children: childrenOf(props.children as ReactNode),
      };
    }
    if (type === Text) {
      const { numberOfLines, ellipsizeMode, ...rest } = propsOf('Text', props, [
        ...COMMON,
        'numberOfLines',
        'ellipsizeMode',
        'allowFontScaling',
      ]);
      if (ellipsizeMode !== undefined && ellipsizeMode !== 'tail')
        throw new NeedsReact('ellipsizeMode on Text');
      const how = (StyleSheet.flatten(props.style as never) as Props | undefined)?.textTransform;
      const style = styleOf(props.style, true);
      return {
        type: 'text',
        ...rest,
        text: cased(textOf(props.children as ReactNode), how),
        style:
          numberOfLines === undefined
            ? style
            : { ...style, numberOfLines: numberOfLines as number },
      };
    }
    if (type === Image) {
      const { source, resizeMode, tintColor, ...rest } = propsOf('Image', props, [
        ...COMMON,
        'source',
        'resizeMode',
        'tintColor',
      ]);
      const uri = (source as { uri?: unknown } | undefined)?.uri;
      if (typeof uri !== 'string') throw new NeedsReact('an image from the bundle');
      return {
        type: 'image',
        ...rest,
        source: source as CellImageSource,
        ...(resizeMode === undefined
          ? undefined
          : { resizeMode: resizeMode as CellNode['resizeMode'] }),
        ...(tintColor === undefined
          ? undefined
          : { tintColor: tintColor as CellNode['tintColor'] }),
        style: styleOf(props.style, false),
      };
    }
    if (type === Pressable || type === TouchableOpacity)
      return pressable(props, type === Pressable);
    return undefined;
  }

  function pressable(props: Props, pressableOwn: boolean): CellNode {
    const kind = pressableOwn ? 'Pressable' : 'TouchableOpacity';
    const { onPress, onLongPress, disabled, activeOpacity, accessibilityRole, ...rest } = propsOf(
      kind,
      props,
      [
        ...COMMON,
        'onPress',
        'onLongPress',
        'disabled',
        'accessibilityRole',
        ...(pressableOwn ? [] : ['activeOpacity']),
      ],
    );
    if (accessibilityRole !== undefined && accessibilityRole !== 'button') {
      throw new NeedsReact(`accessibilityRole on ${kind}`);
    }
    if (typeof props.children === 'function') throw new NeedsReact('children as a function');
    let style = styleOf(
      typeof props.style === 'function' ? props.style({ pressed: false }) : props.style,
      false,
    );
    let pressedOpacity = pressableOwn ? 1 : ((activeOpacity as number | undefined) ?? 0.2);
    if (typeof props.style === 'function') {
      const { opacity, ...pressed } = styleOf(props.style({ pressed: true }), false) as Props;
      const { opacity: resting, ...still } = style as Props;
      if (JSON.stringify(pressed) !== JSON.stringify(still))
        throw new NeedsReact('a pressed style');
      const from = (resting as number | undefined) ?? 1;
      pressedOpacity = from === 0 ? 1 : ((opacity as number | undefined) ?? 1) / from;
      style = {
        ...(still as CellStyle),
        ...(resting === undefined ? undefined : { opacity: from }),
      };
    }
    if (disabled === true || (onPress === undefined && onLongPress === undefined)) {
      return { type: 'view', ...rest, style, children: childrenOf(props.children as ReactNode) };
    }
    const id = String(row.presses.length);
    row.presses.push({ onPress: onPress as () => void, onLongPress: onLongPress as () => void });
    return {
      type: 'pressable',
      ...rest,
      id,
      pressedOpacity,
      style,
      children: childrenOf(props.children as ReactNode),
    };
  }

  function childrenOf(node: ReactNode): CellChild[] {
    const built = childOf(node);
    return Array.isArray(built) ? built : [built];
  }

  function childOf(node: ReactNode): CellChild | CellChild[] {
    if (node === null || node === undefined || typeof node === 'boolean') return null;
    if (Array.isArray(node)) return node.flatMap(childOf);
    if (!isValidElement(node)) throw new NeedsReact('a text outside of Text');
    const element = node as ReactElement<Props>;
    const { type, props } = element;
    if (type === Fragment) return childOf(props.children as ReactNode);
    const sort = (type as unknown as Context | undefined)?.$$typeof;
    if (sort === CONTEXT) {
      return within(type as unknown as Context, props.value, () =>
        childOf(props.children as ReactNode),
      );
    }
    if (sort === CONSUMER) {
      const context = (type as unknown as { _context: Context })._context;
      return childOf((props.children as (value: unknown) => ReactNode)(read(context)));
    }
    // A view that needs React takes the component it is in with it, since a view alone has no size of its own.
    const own = host(element);
    if (own !== undefined) return own;
    return attempt(element, () => {
      const component = functionOf(type);
      if (component === undefined) throw new NeedsReact('it is not a function component');
      return childOf(run(component, props) as ReactNode);
    });
  }

  // Undefined when the row itself needs React, with the reason in why.
  return (element: ReactNode): { row: BuiltRow } | { why: string } => {
    provided = [];
    row = { tree: { type: 'view' }, parts: [], presses: [] };
    let built: CellChild | CellChild[];
    try {
      built = childOf(element);
    } catch (error) {
      if (error instanceof NeedsReact) return { why: error.why };
      throw error;
    }
    const [only] = row.parts;
    const single = Array.isArray(built) || !built ? undefined : built;
    if (only !== undefined && single?.type === 'react') return { why: only.why };
    row.tree = single ?? { type: 'view', children: Array.isArray(built) ? built : [] };
    return { row };
  };
}
