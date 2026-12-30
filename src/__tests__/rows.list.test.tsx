import {
  Activity,
  Component,
  type ComponentType,
  createContext,
  createElement,
  createRef,
  PureComponent,
  type ReactElement,
  type ReactNode,
  type Ref,
  StrictMode,
  Suspense,
  startTransition,
  useContext,
  useEffect,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeparatorLinks, type SeparatorLinks } from '../separators';
import type { RowLayouts } from '../store';
import type {
  CellImageNews,
  CellLayoutNews,
  CellNode,
  CellTextLinesNews,
  SeparatorProps,
  Separators,
} from '../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flatten = (style: unknown): object =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : ((style || {}) as object);
// As React Native's components reach a renderer: views by their native names, a press through onClick.
vi.mock('react-native', async () => {
  const { createElement, useRef: ref, useState: state } = await import('react');
  // Every prop of the real one, most of them empty.
  const Pressable = ({
    onPress,
    onLongPress: _long,
    disabled,
    style,
    children,
    onPressIn,
    onPressOut,
    android_ripple: ripple,
    accessibilityState,
    ...rest
  }: Record<string, unknown>) => {
    const latest = ref(onPress);
    latest.current = onPress;
    const [pressed, setPressed] = state(false);
    const call = (handler: unknown) => (handler as (() => void) | undefined)?.();
    // It measures its view when a touch starts, as React Native's does.
    const down = (event: { currentTarget: { measure: (done: () => void) => void } }) => {
      event.currentTarget.measure(() => {});
      setPressed(true);
      call(onPressIn);
    };
    const up = () => {
      setPressed(false);
      call(onPressOut);
    };
    const nothing = undefined;
    return createElement('RCTView', {
      ...rest,
      style: typeof style === 'function' ? style({ pressed }) : style,
      children: typeof children === 'function' ? children({ pressed }) : children,
      nativeBackgroundAndroid: ripple && {
        type: 'RippleAndroid',
        color: 0x80ff0000,
        borderless: true,
        rippleRadius: 20,
      },
      accessible: true,
      accessibilityViewIsModal: nothing,
      accessibilityLiveRegion: nothing,
      accessibilityState: {
        busy: nothing,
        checked: nothing,
        disabled,
        expanded: nothing,
        selected: nothing,
        ...(accessibilityState as object | undefined),
      },
      accessibilityValue: { max: nothing, min: nothing, now: nothing, text: nothing },
      focusable: true,
      collapsable: false,
      onClick: (event: object) =>
        (latest.current as ((event: object) => void) | undefined)?.(event),
      onResponderGrant: down,
      onResponderTerminate: up,
      onResponderRelease: () => {
        call(latest.current);
        up();
      },
    });
  };
  return {
    Image: 'RCTImageView',
    I18nManager: { isRTL: false, doLeftAndRightSwapInRTL: true },
    PixelRatio: { getFontScale: () => 1 },
    Pressable,
    Platform: { OS: 'android' },
    // Any color that a cell does not read itself is one and the same here.
    processColor: (color: unknown) =>
      /[( ]/.test(String(color)) || typeof color === 'number'
        ? 0xff112233 | 0
        : `processed ${color}`,
    StyleSheet: { flatten },
    Text: 'RCTText',
    TouchableHighlight: () => null,
    TouchableOpacity: ({ activeOpacity: _faded, ...rest }: Record<string, unknown>) =>
      Pressable(rest),
    TouchableWithoutFeedback: () => null,
    View: 'RCTView',
    Dimensions: { get: () => ({ width: 400, height: 800 }) },
  };
});
type LayoutRows = (trees: CellNode[], sizes: number[]) => RowLayouts[] | null;
const { layoutRows, measureRows } = vi.hoisted(() => ({
  layoutRows: vi.fn<LayoutRows>(),
  measureRows: vi.fn<(trees: CellNode[]) => number[] | null>(),
}));
vi.mock('../store', () => ({
  isDev: false,
  getHost: () => ({ layoutRows, measureRows, addImages: () => {} }),
}));

const { Image, Platform, Pressable, Text, TouchableOpacity, View } = await import('react-native');
const { canRunRows, nativeRows } = await import('../rows/NativeRows');
canRunRows();

type Post = { id: string; title: string };
type Row = { key: string; item: Post; index: number };
type Given = {
  data: Row[];
  getItemType: (row: Row) => string;
  nativeItem: (row: Row) => CellNode | undefined;
  onCellImage: (news: CellImageNews) => void;
  onCellLayout: (news: CellLayoutNews) => void;
  onCellTextLines: (news: CellTextLinesNews) => void;
  renderItem: (info: { item: Row; index: number }) => ReactNode;
  onPress: (info: { item: Row; index: number; id?: string }) => void;
  onPressIn: (info: { item: Row; index: number; id?: string }) => void;
  onPressOut: (info: { item: Row; index: number; id?: string; pressNext?: boolean }) => void;
  onLongPress: (info: { item: Row; index: number; id?: string }) => void;
  ref: Ref<unknown>;
  ItemSeparatorComponent?: ComponentType<SeparatorProps<unknown>>;
  giveLinks: (links: SeparatorLinks) => void;
  onFirstVisibleItemChanged: (info: { index: number; item: Row; key: string }) => void;
  openingRows?: number;
  drawDistance?: number;
};
let given: Given;
let renders = 0;
// The rows of every render, as native would get them, and the scrolls it was asked for with how many rows it had.
let sent: string[][] = [];
let scrolls: string[] = [];
// The rows in view, as the list's ref tells them.
let view = { start: -1, end: -1 };
// The list's view, null for one nobody can measure.
let listView: object | null = null;
// How wide native laid out a row, undefined before its first layout.
let rowWidth: number | undefined;
// The first words in every tree native was given.
let sentWords: unknown[] = [];
const NativeRows = nativeRows(((props: Given) => {
  given = props;
  renders++;
  sent.push(props.data.map((row) => props.getItemType(row)));
  for (const row of props.data)
    sentWords.push((props.nativeItem(row)?.children as CellNode[] | undefined)?.[0]?.text);
  const rows = useRef(0);
  const keys = useRef({ keys: [] as string[], index: new Map<string, number>() });
  useLayoutEffect(() => {
    rows.current = props.data.length;
    const all = props.data.map((row) => row.key);
    keys.current = { keys: all, index: new Map(all.map((key, at) => [key, at])) };
  });
  useInsertionEffect(() => props.giveLinks(createSeparatorLinks(keys)), [props.giveLinks]);
  useImperativeHandle(props.ref, () => ({
    getState: () => view,
    getNativeScrollRef: () => listView,
    getLayout: () =>
      rowWidth === undefined ? undefined : { x: 0, y: 0, width: rowWidth, height: 20 },
    scrollToIndex: ({ index }: { index: number }) => {
      scrolls.push(`${index} of ${rows.current}`);
      return Promise.resolve();
    },
  }));
  return null;
}) as never) as ComponentType<Record<string, unknown>>;

const posts = (count: number): Post[] =>
  Array.from({ length: count }, (_, i) => ({ id: `p${i}`, title: `Post ${i}` }));
const types = () => given.data.map((row) => given.getItemType(row));
const tree = (index: number) => given.nativeItem(given.data[index] as Row);
const texts = () => given.data.map((row) => given.nativeItem(row)?.text);
const mount = (element: ReactElement) => {
  let mounted: ReactTestRenderer | undefined;
  act(() => {
    mounted = create(element);
  });
  return mounted as ReactTestRenderer;
};
// Every step the list takes while idle.
const idle = () => {
  for (let i = 0; i < 30; i++) {
    act(() => {
      vi.runOnlyPendingTimers();
    });
  }
};
const scroll = (start: number) => {
  view = { start, end: start + 8 };
  const row = given.data[start] as Row;
  act(() => given.onFirstVisibleItemChanged({ index: start, item: row, key: row.key }));
  idle();
};

beforeEach(() => {
  view = { start: -1, end: -1 };
  rowWidth = undefined;
  layoutRows.mockReset();
  measureRows.mockReset();
  listView = null;
  sentWords = [];
  sent = [];
  scrolls = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

describe('nativeRows', () => {
  const row = ({ item }: { item: Post }): ReactNode => <Text>{item.title}</Text>;

  it('has the rows of the first screen before native sees the list, and the ones around it when idle', () => {
    mount(<NativeRows data={posts(500)} renderItem={row} ListEmptyComponent={row} />);
    // The list is there with no rows and nothing in their place, then with the first ones ready.
    expect(sent.map((rows) => rows.length)).toEqual([0, 500]);
    expect(types().filter((type) => type === 'native:default')).toHaveLength(14);
    expect(tree(0)).toEqual({ type: 'text', text: 'Post 0', style: {} });
    view = { start: 0, end: 8 };
    idle();
    expect(types()[100]).toBe('native:default');
    expect(types()[300]).toBe('default');
    scroll(300);
    expect(types()[320]).toBe('native:default');
    expect(types()[390]).toBe('native:default');
    expect(types()[0]).toBe('native:default');
    expect(types()[150]).toBe('default');
  });

  describe('knows how long its first rows are', () => {
    const cells = () => types().flatMap((type, at) => (type === 'native:default' ? [at] : []));
    const ready = (length: number, props: object = {}) => {
      listView = {
        measureLayout: (_to: unknown, done: (...frame: number[]) => void) => done(0, 0, 400, 700),
      };
      measureRows.mockImplementation((trees) => trees.flatMap(() => [400, length]));
      mount(<NativeRows data={posts(100)} renderItem={row} {...props} />);
      return cells();
    };
    const range = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, at) => from + at);

    it('and has as many as the screen needs', () => {
      expect(ready(300)).toEqual(range(0, 4));
      expect(ready(40)).toEqual(range(0, 20));
      expect(ready(300, { numColumns: 2 })).toEqual(range(0, 8));
    });

    it('and has the ones where the list opens', () => {
      expect(ready(300, { initialScrollAtEnd: true })).toEqual(range(96, 100));
      expect(ready(300, { initialScrollIndex: 50 })).toEqual(range(49, 55));
      const chat = { maintainVisibleContentPosition: { startRenderingFromBottom: true } };
      expect(ready(100, chat)).toEqual(range(92, 100));
    });

    it('and leaves the count to the list when React has to draw one of them', () => {
      const Video = 'VideoView' as unknown as ComponentType<object>;
      const renderItem = () => <Video {...{ onEnd() {} }} />;
      expect(ready(300, { renderItem })).toEqual([]);
      expect(given.openingRows).toBeUndefined();
      expect(given.drawDistance).toBeUndefined();
    });

    it('and tells the list, which renders no others', () => {
      ready(40);
      expect(given.openingRows).toBe(20);
      expect(given.drawDistance).toBe(0);
      view = { start: 0, end: 19 };
      idle();
      expect(given.drawDistance).toBeUndefined();
      expect(cells()).toEqual(range(0, 100));
    });
  });

  it('drops the cells React no longer runs once their look or their item is old', () => {
    const data = posts(500);
    const word = (text: string) => <NativeRows data={data} extraData={text} renderItem={row} />;
    const mounted = mount(word('a'));
    view = { start: 0, end: 8 };
    idle();
    scroll(300);
    const edited = data.map((post) => (post.id === 'p3' ? { ...post, title: 'New' } : post));
    act(() => mounted.update(<NativeRows data={edited} extraData="a" renderItem={row} />));
    expect([types()[2], types()[3]]).toEqual(['native:default', 'default']);
    act(() => mounted.update(<NativeRows data={edited} extraData="b" renderItem={row} />));
    expect([types()[2], types()[320]]).toEqual(['default', 'native:default']);
  });

  it('has every row of a short list, and the last ones of a long list', () => {
    const cells = () => types().filter((type) => type === 'native:default').length;
    mount(<NativeRows data={posts(30)} renderItem={row} />);
    view = { start: 0, end: 8 };
    idle();
    expect(cells()).toBe(30);
    mount(<NativeRows data={posts(230)} renderItem={row} />);
    idle();
    scroll(110);
    expect(types()[229]).toBe('default');
    scroll(150);
    expect(types()[229]).toBe('native:default');
  });

  it('keeps the state of rows above the view when a filter leaves only them', () => {
    const data = posts(400);
    const list = (rows: Post[]) => (
      <NativeRows data={rows} renderItem={() => <Counter />} keyExtractor={(p: Post) => p.id} />
    );
    const mounted = mount(list(data));
    view = { start: 0, end: 8 };
    idle();
    for (const start of [80, 160, 240, 300]) scroll(start);
    press(295);
    expect(said(295)).toBe('1');
    act(() => mounted.update(list(data.slice(290, 300))));
    expect([types()[5], said(5)]).toEqual(['native:default', '1']);
  });

  it('lets go of what is behind the rows it no longer runs, and of cells far away', () => {
    const pressed = vi.fn();
    const button = () => <Pressable onPress={pressed} />;
    mount(<NativeRows data={posts(1500)} renderItem={button} />);
    view = { start: 0, end: 8 };
    idle();
    scroll(300);
    const heard = () => (given.data[0] as { built?: { heard: Map<string, unknown> } }).built?.heard;
    expect([types()[0], heard()?.size]).toEqual(['native:default', 0]);
    act(() =>
      given.onPress({ item: given.data[0] as Row, index: 0, id: idOf(tree(0) as CellNode) }),
    );
    expect(pressed).not.toHaveBeenCalled();
    scroll(700);
    expect([types()[0], types()[399]]).toEqual(['default', 'native:default']);
    // Run again, and out of view for a moment, it is a cell that works.
    scroll(0);
    scroll(60);
    press(0);
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it('sends the rows it prepares to native in few updates', () => {
    mount(<NativeRows data={posts(500)} renderItem={row} />);
    view = { start: 0, end: 8 };
    idle();
    renders = 0;
    scroll(26);
    expect(renders).toBe(1);
  });

  it('runs rows with state, refs, effects and a store, and sends only the row that changed', () => {
    const listeners = new Set<() => void>();
    let online = 'off';
    const store = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const Like = ({ id }: { id: string }) => {
      const [likes, setLikes] = useState(0);
      const seen = useRef(false);
      const [ready, setReady] = useState(false);
      useEffect(() => setReady(true), []);
      const state = useSyncExternalStore(store, () => online);
      seen.current = true;
      return (
        <Pressable onPress={() => setLikes((n) => n + 1)}>
          <Text>
            {id} {likes} {String(ready)} {state}
          </Text>
        </Pressable>
      );
    };
    const renderItem = ({ item }: { item: Post }) => (
      <View>
        <Like id={item.id} />
      </View>
    );
    mount(<NativeRows data={posts(3)} renderItem={renderItem} />);
    idle();
    const text = (index: number) => tree(index)?.children?.[0] as CellNode;
    expect((text(1).children?.[0] as CellNode | undefined)?.text).toBe('p1 0 true off');
    const before = given.data.map(given.nativeItem);
    press(1);
    idle();
    expect((text(1).children?.[0] as CellNode | undefined)?.text).toBe('p1 1 true off');
    expect([tree(0) === before[0], tree(2) === before[2]]).toEqual([true, true]);
    online = 'on';
    act(() => {
      for (const listener of listeners) listener();
    });
    idle();
    expect((text(2).children?.[0] as CellNode | undefined)?.text).toBe('p2 0 true on');
  });

  it('gives every prepared row the contexts above the list, in the render that changes them', () => {
    const Ink = createContext('black');
    const Size = createContext(1);
    const renderItem = ({ item }: { item: Post }) => <Title>{item.title}</Title>;
    const Title = ({ children }: { children: ReactNode }) => (
      <Text style={{ color: useContext(Ink), fontSize: useContext(Size) }}>{children}</Text>
    );
    const data = posts(60);
    const list = (ink: string) => (
      <Ink.Provider value={ink}>
        <Size.Provider value={20}>
          <NativeRows data={data} renderItem={renderItem} />
        </Size.Provider>
      </Ink.Provider>
    );
    const mounted = mount(list('black'));
    view = { start: 0, end: 8 };
    idle();
    renders = 0;
    act(() => mounted.update(list('white')));
    expect(renders).toBe(1);
    const colors = given.data.map((one) => given.nativeItem(one)?.style);
    expect(new Set(colors.map((style) => JSON.stringify(style)))).toEqual(
      new Set(['{"color":"white","fontSize":20}']),
    );
  });

  it('follows its data, and a renderItem that is new on every render', () => {
    const list = (data: Post[], word: string) => (
      <StrictMode>
        <NativeRows
          data={data}
          renderItem={({ item }: { item: Post }) => <Text>{word + item.title}</Text>}
        />
      </StrictMode>
    );
    const data = posts(3);
    const mounted = mount(list(data, ''));
    idle();
    expect(texts()).toEqual(['Post 0', 'Post 1', 'Post 2']);
    act(() => mounted.update(list([{ id: 'n', title: 'New' }, ...data.slice(1)], 'a ')));
    expect(texts()).toEqual(['a New', 'a Post 1', 'a Post 2']);
    const table = given.data;
    act(() =>
      mounted.update(
        list(
          given.data.map((one) => one.item),
          'a ',
        ),
      ),
    );
    expect(given.data.map(given.nativeItem)).toEqual(table.map(given.nativeItem));
  });

  it('keeps the state of a row that moves, and of the ones around the view', () => {
    const Count = () => {
      const [n, set] = useState(0);
      return (
        <Pressable onPress={() => set(n + 1)}>
          <Text>{n}</Text>
        </Pressable>
      );
    };
    const renderItem = () => <Count />;
    const data = posts(400);
    const mounted = mount(<NativeRows data={data} renderItem={renderItem} />);
    view = { start: 0, end: 8 };
    idle();
    const count = (index: number) => (tree(index)?.children?.[0] as CellNode | undefined)?.text;
    press(2);
    idle();
    expect(count(2)).toBe('1');
    act(() =>
      mounted.update(
        <NativeRows data={[data[2], data[0], data[1], ...data.slice(3)]} renderItem={renderItem} />,
      ),
    );
    expect([count(0), count(2)]).toEqual(['1', '0']);
    scroll(60);
    scroll(0);
    expect(count(0)).toBe('1');
  });

  it('leaves to React what a cell cannot show, and a row that throws', () => {
    const Broken = () => {
      throw new Error('no data');
    };
    const rows: Record<string, ReactNode> = {
      p0: (
        <View>
          <View style={{ zIndex: 1 }} />
          <View />
        </View>
      ),
      p1: <Image source={{ uri: 'assets_logo' }} />,
      p2: (
        <Text>
          Hi<Text onTextLayout={() => {}}>there</Text>
        </Text>
      ),
      p3: <Broken />,
      p4: (
        <Text>
          one <Text onPress={() => {}}>two</Text>
        </Text>
      ),
      p6: <Pressable disabled onPress={() => {}} />,
      p7: <View accessibilityState={{ selected: true }} />,
      p5: <Image source={[{ uri: 'https://a.b/c.png' }] as never} style={{ width: 4 }} />,
    };
    mount(<NativeRows data={posts(8)} renderItem={({ item }: { item: Post }) => rows[item.id]} />);
    idle();
    expect(types()).toEqual([
      'default',
      'native:default',
      'default',
      'default',
      'default',
      'native:default',
      'native:default',
      'native:default',
    ]);
    expect(tree(6)).toMatchObject({
      type: 'view',
      accessible: true,
      accessibilityState: { disabled: true },
    });
    expect(tree(5)).toEqual({ type: 'image', source: 'https://a.b/c.png', style: { width: 4 } });
    expect(tree(1)).toMatchObject({ type: 'image', source: 'assets_logo' });
  });

  it('turns and cuts a box as the row does', () => {
    const style = { overflow: 'hidden', transform: [{ rotate: '5deg' }] } as const;
    mount(<NativeRows data={posts(1)} renderItem={() => <View style={style} />} />);
    idle();
    expect(types()).toEqual(['native:default']);
    expect(tree(0)?.style).toEqual(style);
  });

  it('keeps the texts inside a text that look different', () => {
    const rows: Record<string, ReactNode> = {
      p0: (
        <Text style={{ fontSize: 16 }}>
          <Text style={{ fontWeight: '700' }}>Ada</Text> liked <Text>your</Text> {2} posts
        </Text>
      ),
      p1: (
        <Text style={{ textTransform: 'uppercase' }}>
          a <Text style={{ color: 'red' }}>b</Text>{' '}
          <Text style={{ textTransform: 'lowercase' }}>C</Text>
        </Text>
      ),
    };
    mount(<NativeRows data={posts(2)} renderItem={({ item }: { item: Post }) => rows[item.id]} />);
    idle();
    expect(types()).toEqual(['native:default', 'native:default']);
    const words = (index: number) => {
      const { text } = tree(index) as CellNode;
      return (text as (string | CellNode)[]).reduce<unknown[]>((parts, piece) => {
        const last = parts.at(-1);
        if (typeof piece === 'string' && typeof last === 'string')
          parts.splice(-1, 1, last + piece);
        else parts.push(piece);
        return parts;
      }, []);
    };
    expect(words(0)).toEqual([
      { type: 'text', text: ['Ada'], style: { fontWeight: '700' } },
      ' liked your 2 posts',
    ]);
    expect(words(1)).toEqual(['A ', { type: 'text', text: ['B'], style: { color: 'red' } }, ' c']);
  });

  it('keeps the state of a row that opens something a cell cannot show', () => {
    const Input = 'AndroidTextInput' as unknown as ComponentType<object>;
    const once = vi.fn();
    const Quiet = () => {
      useEffect(once, []);
      return null;
    };
    const Reply = () => {
      const [open, setOpen] = useState(false);
      return (
        <Pressable onPress={() => setOpen(true)}>
          <View>
            <Quiet />
          </View>
          {open ? <Input {...{ onChange() {} }} /> : <Text>Reply</Text>}
        </Pressable>
      );
    };
    const renderItem = () => <Reply />;
    mount(<NativeRows data={posts(2)} renderItem={renderItem} />);
    press(0);
    idle();
    expect(types()).toEqual(['default', 'native:default']);
    const shown = mount(given.renderItem({ item: given.data[0] as Row, index: 0 }) as ReactElement);
    expect(shown.root.findAllByType('AndroidTextInput' as never)).toHaveLength(1);
    expect(once).toHaveBeenCalledTimes(2);
    // Once for each of the two rows.
    expect(once).toHaveBeenCalledTimes(2);
  });

  it('ends a row a cell cannot show at once, with its effects, and leaves it to the list', () => {
    const said: string[] = [];
    const effect = () => {
      said.push('play');
      return () => void said.push('stop');
    };
    const Video = 'RNVideo' as unknown as ComponentType<object>;
    const Player = () => {
      useEffect(effect, []);
      return <Video {...{ onEnd() {} }} />;
    };
    const data = posts(1);
    const list = () => <NativeRows data={data} renderItem={() => <Player />} />;
    const mounted = mount(list());
    idle();
    act(() => mounted.update(list()));
    expect(types()).toEqual(['default']);
    // What a render made is given back by the end of its effect.
    expect(said).toEqual(['play', 'stop']);
  });

  it('leaves to React a row that asks for the native view of one of its views', () => {
    // As React Native's findNodeHandle reads it, for a gesture that attaches to the view of its child.
    const handleOf = (held: Component) => {
      type Found = { child: Found | null; stateNode: { canonical?: { publicInstance?: unknown } } };
      let at = (held as unknown as { _reactInternals: Found })._reactInternals;
      while (typeof (at as { type?: unknown }).type !== 'string' && at.child) at = at.child;
      return at.stateNode.canonical?.publicInstance;
    };
    class Held extends Component<{ children: ReactNode }> {
      override render() {
        return this.props.children;
      }
    }
    const Gesture = ({ late }: { late: boolean }) => {
      const held = useRef<Held>(null);
      const attach = () => {
        if (held.current !== null) handleOf(held.current);
      };
      (late ? useEffect : useLayoutEffect)(attach, []);
      return (
        <Held ref={held}>
          <View>
            <Text>swipe</Text>
          </View>
        </Held>
      );
    };
    const renderItem = ({ index }: { index: number }) =>
      index === 2 ? <Text>plain</Text> : <Gesture late={index === 1} />;
    mount(
      <NativeRows data={posts(3)} renderItem={renderItem} getItemType={(post: Post) => post.id} />,
    );
    idle();
    expect(types()).toEqual(['p0', 'p1', 'native:p2']);
  });

  it('stops trying a type of row that a cell never shows', () => {
    const runs = vi.fn();
    const Video = 'RNVideo' as unknown as ComponentType<object>;
    const renderItem = ({ item }: { item: Post }) => {
      runs(item.id);
      return item.id === 'p1' ? <Text>{item.title}</Text> : <Video {...{ onEnd() {} }} />;
    };
    const getItemType = (item: Post) => (item.id === 'p1' ? 'text' : 'video');
    mount(<NativeRows data={posts(100)} renderItem={renderItem} getItemType={getItemType} />);
    view = { start: 0, end: 8 };
    idle();
    expect(types()[1]).toBe('native:text');
    expect(new Set(runs.mock.calls.map(([id]) => id)).size).toBe(14);
  });

  it('leaves a row that React has shown as it is while it is in view', () => {
    mount(<NativeRows data={posts(400)} renderItem={row} />);
    view = { start: 200, end: 208 };
    const first = given.data[200] as Row;
    act(() => given.onFirstVisibleItemChanged({ index: 200, item: first, key: first.key }));
    idle();
    expect([types()[200], types()[208]]).toEqual(['default', 'default']);
    expect([types()[199], types()[209]]).toEqual(['native:default', 'native:default']);
    scroll(260);
    expect(types()[200]).toBe('native:default');
  });

  it('shows another view a library registered as a native view', () => {
    const Gradient = 'BVLinearGradient' as unknown as ComponentType<object>;
    const renderItem = () => (
      <Gradient {...{ startColor: 'red', angle: 4, style: { height: 8 } }} />
    );
    mount(<NativeRows data={posts(1)} renderItem={renderItem} />);
    expect(tree(0)).toEqual({
      type: 'native',
      name: 'BVLinearGradient',
      props: { startColor: 'processed red', angle: 4 },
      style: { height: 8 },
    });
  });

  describe('onLayout', () => {
    type Layout = { nativeEvent: { layout: object } };
    const idsOf = (node: CellNode | undefined) =>
      [node, ...((node?.children ?? []) as CellNode[])].map(
        (each) => (each as { layoutId?: string } | undefined)?.layoutId,
      );
    const Measured = ({ said }: { said: object[] }) => {
      const [width, setWidth] = useState(0);
      const hear = ({ nativeEvent: { layout } }: Layout) => {
        said.push(layout);
        setWidth((layout as { width: number }).width);
      };
      return (
        <View onLayout={hear}>
          <Text>{width === 0 ? 'unknown' : `${width} wide`}</Text>
        </View>
      );
    };
    const words = (index: number) => (tree(index)?.children as CellNode[] | undefined)?.[0]?.text;

    it('tells it from native, once for each frame', () => {
      const said: object[] = [];
      mount(<NativeRows data={posts(1)} renderItem={() => <Measured said={said} />} />);
      expect([types()[0], words(0)]).toEqual(['native:default', 'unknown']);
      const [id = ''] = idsOf(tree(0));
      const frame = { key: 'p0', id, x: 0, y: 0, width: 300, height: 20 };
      act(() => given.onCellLayout(frame));
      act(() => given.onCellLayout({ ...frame, width: 300.0001 }));
      expect(said).toEqual([{ x: 0, y: 0, width: 300, height: 20 }]);
      expect(words(0)).toBe('300 wide');
      act(() => given.onCellLayout({ ...frame, width: 500 }));
      expect(words(0)).toBe('500 wide');
      act(() => given.onCellLayout({ ...frame, id: 'none', width: 1 }));
      expect(said).toHaveLength(2);
    });

    it('tells it before native has the row, once the list knows how wide a row is', () => {
      rowWidth = 320;
      layoutRows.mockImplementation((trees, [width = 0]) =>
        trees.map((row) => [idsOf(row).flatMap((id) => (id ? [id, 0, 0, width, 20] : [])), []]),
      );
      const said: object[] = [];
      mount(<NativeRows data={posts(30)} renderItem={() => <Measured said={said} />} />);
      view = { start: 0, end: 8 };
      idle();
      const drawn = sentWords.filter((word) => word !== undefined);
      expect(new Set(drawn)).toEqual(new Set(['320 wide']));
      expect(said).toHaveLength(30);
      expect(said[0]).toEqual({ x: 0, y: 0, width: 320, height: 20 });
    });

    it('settles on what native shows when a grid stretches a row', () => {
      rowWidth = 160;
      const said: number[] = [];
      layoutRows.mockImplementation((trees) =>
        trees.map((row) => [idsOf(row).flatMap((id) => (id ? [id, 0, 0, 160, 40] : [])), []]),
      );
      const Tile = () => {
        const [height, setHeight] = useState(0);
        const hear = ({ nativeEvent: { layout } }: Layout) => {
          said.push((layout as { height: number }).height);
          setHeight((layout as { height: number }).height);
        };
        return (
          <View onLayout={hear}>
            <Text>{height}</Text>
          </View>
        );
      };
      mount(<NativeRows data={posts(2)} numColumns={2} renderItem={() => <Tile />} />);
      expect(said).toEqual([40, 40]);
      const [id = ''] = idsOf(tree(0));
      const frame = { key: 'p0', id, x: 0, y: 0, width: 160, height: 60 };
      act(() => given.onCellLayout(frame));
      act(() => given.onCellLayout(frame));
      expect(said).toEqual([40, 40, 60]);
      expect(words(0)).toBe('60');
    });

    it('waits for native in a grid whose rows can take more columns', () => {
      rowWidth = 160;
      const wide = () => {};
      const list = <NativeRows data={posts(2)} numColumns={2} overrideItemLayout={wide} />;
      mount({ ...list, props: { ...list.props, renderItem: () => <Measured said={[]} /> } });
      expect(layoutRows).not.toHaveBeenCalled();
    });

    it('tells the lines of a text, with its words, before native has the row', () => {
      type Lines = { nativeEvent: { lines: { text: string }[] } };
      rowWidth = 320;
      const linesId = (row?: CellNode) =>
        (row?.children?.[0] as { linesId?: string } | undefined)?.linesId;
      const line = (start: number, end: number) => [start, end, 0, start * 5, 40, 20, 4, 10, 16, 7];
      const lines = [...line(0, 4), ...line(4, 9), ...line(9, 11)];
      layoutRows.mockImplementation((trees) =>
        trees.map((row) => [[], [linesId(row) as string, lines]]),
      );
      const said: string[][] = [];
      const Post = ({ words }: { words: string }) => {
        const [long, setLong] = useState(false);
        const hear = ({ nativeEvent }: Lines) => {
          said.push(nativeEvent.lines.map(({ text }) => text));
          setLong(nativeEvent.lines.length > 2);
        };
        return (
          <View>
            <Text style={{ textTransform: 'uppercase' }} onTextLayout={hear as never}>
              one <Text style={{ color: 'red' }}>{words}</Text>
            </Text>
            {long && <Text>Read more</Text>}
          </View>
        );
      };
      const list = (words: string) => (
        <NativeRows data={posts(1)} renderItem={() => <Post words={words} />} />
      );
      const mounted = mount(list('two 345'));
      expect(said).toEqual([['ONE ', 'TWO 3', '45']]);
      expect(tree(0)?.children?.[1]).toMatchObject({ text: 'Read more' });
      const told = { key: 'p0', id: linesId(tree(0)) as string, lines };
      act(() => given.onCellTextLines(told));
      expect(said).toHaveLength(1);
      // Other words in the same places.
      act(() => mounted.update(list('two 678')));
      expect(said[1]).toEqual(['ONE ', 'TWO 6', '78']);
      act(() => given.onCellTextLines({ ...told, lines: line(0, 11) }));
      // What is on screen wins over what was measured ahead.
      expect(said.slice(2)).toEqual([['ONE TWO 678']]);
      expect(tree(0)?.children).toHaveLength(1);
    });

    it('stops at a row that never settles, and goes on when native shows it', () => {
      rowWidth = 320;
      let height = 0;
      layoutRows.mockImplementation((trees) =>
        trees.map((row) => [idsOf(row).flatMap((id) => (id ? [id, 0, 0, 320, ++height] : [])), []]),
      );
      const Restless = () => {
        const [seen, setSeen] = useState(0);
        const hear = ({ nativeEvent: { layout } }: Layout) =>
          setSeen((layout as { height: number }).height);
        return (
          <View onLayout={hear}>
            <Text>{seen}</Text>
          </View>
        );
      };
      mount(<NativeRows data={posts(1)} renderItem={() => <Restless />} />);
      expect(words(0)).toBe('5');
    });

    it('listens to a text, a pressable, an image and a gradient, and not to a text inside another', () => {
      const none = () => {};
      const rows: Record<string, ReactElement> = {
        p0: <Text onLayout={none}>a</Text>,
        p1: <Pressable onLayout={none} onPress={none} />,
        p2: <Image onLayout={none} source={{ uri: 'https://a.b/c.png' }} />,
        p3: (
          <Text>
            a<Text onLayout={none}>b</Text>
          </Text>
        ),
      };
      const renderItem = ({ item }: { item: Post }) => rows[item.id];
      mount(<NativeRows data={posts(4)} renderItem={renderItem} getItemType={(p: Post) => p.id} />);
      expect(types()).toEqual(['native:p0', 'native:p1', 'native:p2', 'p3']);
      expect([0, 1, 2].map((at) => idsOf(tree(at))[0])).toEqual(Array(3).fill(expect.any(String)));
    });
  });

  it('tells an Image of the row what becomes of it, in the order React Native does', () => {
    const said: unknown[] = [];
    const uri = 'https://a.b/c.png';
    const hear = (name: string) => (event: { nativeEvent: object }) =>
      said.push([name, event.nativeEvent]);
    const Photo = () => {
      const [ready, setReady] = useState(false);
      return (
        <View>
          <Image
            source={{ uri }}
            onLoadStart={hear('start') as never}
            onLoad={hear('load') as never}
            onError={hear('error') as never}
            onLoadEnd={() => setReady(true)}
          />
          <Text>{ready ? 'there' : 'loading'}</Text>
        </View>
      );
    };
    const renderItem = ({ index }: { index: number }) =>
      index === 0 ? <Photo /> : <Image source={{ uri }} />;
    mount(<NativeRows data={posts(2)} renderItem={renderItem} getItemType={(p: Post) => p.id} />);
    idle();
    expect(types()).toEqual(['native:p0', 'native:p1']);
    const cells = tree(0)?.children as CellNode[] | undefined;
    const [image, text] = cells ?? [];
    expect([image?.id, tree(1)?.id]).toEqual([expect.any(String), undefined]);
    expect(text?.text).toBe('loading');
    const news = { key: 'p0', id: image?.id as string, width: 0, height: 0, error: '' };
    act(() => given.onCellImage({ ...news, stage: 0 }));
    act(() => given.onCellImage({ ...news, stage: 2, error: 'gone' }));
    act(() => given.onCellImage({ ...news, stage: 1, width: 40, height: 30 }));
    expect(said).toEqual([
      ['start', {}],
      ['error', { error: 'gone' }],
      ['load', { source: { uri, width: 40, height: 30 } }],
    ]);
    expect((tree(0)?.children as CellNode[] | undefined)?.[1]?.text).toBe('there');
    // The row of an image that is gone hears nothing.
    act(() => given.onCellImage({ ...news, key: 'none', stage: 1 }));
    expect(said).toHaveLength(3);
  });

  it('tells an Image once of a source that native loads again when the row comes back', () => {
    const said: string[] = [];
    const say = (word: string) => () => said.push(word);
    let show: (page: string) => void = () => {};
    const Photo = () => {
      const [page, setPage] = useState('a');
      show = setPage;
      return (
        <Image
          source={{ uri: `https://a.b/${page}.png` }}
          onLoadStart={say('start') as never}
          onLoad={say('load') as never}
          onError={say('error') as never}
          onLoadEnd={say('end')}
        />
      );
    };
    mount(<NativeRows data={posts(1)} renderItem={() => <Photo />} />);
    const load = (...stages: number[]) => {
      said.length = 0;
      const id = tree(0)?.id as string;
      const news = { key: 'p0', id, width: 4, height: 3, error: '' };
      for (const stage of stages) act(() => given.onCellImage({ ...news, stage }));
      return said.join(' ');
    };
    expect(load(0, 2)).toBe('start error end');
    expect(load(0, 2)).toBe('');
    // It is there the next time.
    expect(load(0, 1)).toBe('load end');
    expect(load(0, 1)).toBe('');
    act(() => show('b'));
    expect(load(0, 1)).toBe('start load end');
  });

  describe('a view of an Expo module', () => {
    // As expo-modules-core makes the component around a view, which looks up the view when it mounts.
    const adapterOf = (name: string) =>
      class NativeComponent extends PureComponent<Record<string, unknown>> {
        nativeRef = createRef<{ _nativeTag?: number }>();
        nativeTag: number | null | undefined = null;
        override componentDidMount() {
          this.nativeTag = this.nativeRef.current?._nativeTag;
        }
        override render() {
          return createElement(`ViewManagerAdapter_${name}`, {
            ...this.props,
            ref: this.nativeRef,
          });
        }
      };
    const Gradient = adapterOf('ExpoLinearGradient');
    const NativeImage = adapterOf('ExpoImage');
    // As expo-image: it keeps a ref, asks for every event, and passes on what no view reads.
    class ExpoImage extends PureComponent<Record<string, unknown>> {
      kept = createRef<InstanceType<typeof NativeImage>>();
      onLoad = () => (this.props.onLoad as (() => void) | undefined)?.();
      override render() {
        return createElement(NativeImage, {
          ...this.props,
          nativeViewRef: this.kept,
          onLoad: this.onLoad,
          ref: this.kept,
        });
      }
    }
    class SharedImage {
      id = 1;
    }
    const uri = 'https://a.b/c.png';
    const first = (element: ReactElement) => {
      mount(<NativeRows data={posts(1)} renderItem={() => element} />);
      idle();
      return types()[0] === 'native:default' ? given.nativeItem(given.data[0] as Row) : 'react';
    };

    beforeEach(() => {
      const validAttributes = { source: true, contentFit: true, colors: true };
      vi.stubGlobal('expo', { getViewConfig: () => ({ validAttributes }) });
    });

    it('keeps the label of a gradient around a row for TalkBack', () => {
      const row = (props: object) => (
        <Gradient colors={['red']} {...props}>
          <Text>name</Text>
        </Gradient>
      );
      const labelled = first(row({ accessibilityLabel: 'Card' })) as Record<string, unknown>;
      expect(labelled).toMatchObject({ type: 'view', accessibilityLabel: 'Card' });
      expect(labelled.accessible).toBeUndefined();
      expect(first(row({}))).toMatchObject({ type: 'view', accessible: false });
    });

    it('is a cell, with the props it reads', () => {
      expect(first(<Gradient colors={['red']} style={{ height: 8 }} testID="g" />)).toMatchObject({
        type: 'native',
        name: 'ExpoLinearGradient',
        props: { testID: 'g' },
        style: { height: 8 },
      });
      expect(
        first(<ExpoImage source={{ uri }} contentFit="cover" style={{ height: 8 }} />),
      ).toEqual({
        type: 'native',
        name: 'ExpoImage',
        props: { source: { uri }, contentFit: 'cover' },
        style: { height: 8 },
      });
    });

    it('draws a gradient behind the views in it', () => {
      const card = { padding: 8, borderRadius: 12 };
      const inside = <Text>In</Text>;
      expect(first(<Gradient style={card}>{inside}</Gradient>)).toMatchObject({
        type: 'view',
        style: card,
        children: [
          {
            name: 'ExpoLinearGradient',
            style: { position: 'absolute', left: 0, borderRadius: 12 },
          },
          { type: 'text', text: 'In' },
        ],
      });
      expect(first(<Gradient style={{ borderWidth: 2 }}>{inside}</Gradient>)).toBe('react');
    });

    it('stays with React once the app can call it, hears from it or gives it more than a value', () => {
      const ref = { current: null };
      expect(first(<Gradient ref={ref} />)).toBe('react');
      expect(first(<ExpoImage ref={ref} source={{ uri }} />)).toBe('react');
      expect(first(<ExpoImage onLoadEnd={() => {}} source={{ uri }} />)).toBe('react');
      expect(first(<ExpoImage source={new SharedImage()} />)).toBe('react');
      expect(first(<Gradient onEnd={() => {}} />)).toBe('react');
    });
  });

  it('sends a press and a long press to the newest handler of the row they were in', () => {
    const open = vi.fn();
    const hold = vi.fn();
    const list = (word: string) => (
      <NativeRows
        data={data}
        renderItem={({ item }: { item: Post }) => (
          <Pressable onPress={() => open(word, item.id)} onLongPress={() => hold(word, item.id)}>
            <Text>{item.title}</Text>
          </Pressable>
        )}
      />
    );
    const data = posts(3);
    const mounted = mount(list('old'));
    act(() => mounted.update(list('new')));
    press(2);
    press(1, true);
    expect(open).toHaveBeenCalledWith('new', 'p2');
    expect(hold).toHaveBeenCalledWith('new', 'p1');
  });

  it('fades a pressed row natively, and draws another look from its own state', () => {
    const rows: Record<string, ReactNode> = {
      p0: <TouchableOpacity onPress={() => {}} />,
      p1: <TouchableOpacity activeOpacity={0.6} onPress={() => {}} />,
      p2: (
        <Pressable onPress={() => {}} style={({ pressed }) => ({ opacity: pressed ? 0.4 : 0.8 })} />
      ),
      p3: <Pressable onPress={() => {}} style={({ pressed }) => ({ width: pressed ? 4 : 8 })} />,
    };
    mount(<NativeRows data={posts(4)} renderItem={({ item }: { item: Post }) => rows[item.id]} />);
    const pressed = [0, 1, 2, 3].map(
      (index) => (tree(index) as { pressedOpacity?: number }).pressedOpacity,
    );
    expect(pressed).toEqual([0.2, 0.6, 0.5, 1]);
  });

  // Of the innermost button.
  const idOf = (row: CellNode) => {
    const ids: string[] = [];
    const walk = (node: CellNode) => {
      if (node.type === 'pressable') ids.push(String((node as { id?: string }).id));
      for (const child of node.children ?? []) walk(child as CellNode);
    };
    walk(row);
    return ids.at(-1);
  };
  const press = (index: number, long = false) => {
    const id = idOf(tree(index) as CellNode);
    const info = { item: given.data[index] as Row, index, id };
    act(() => (long ? given.onLongPress(info) : given.onPress(info)));
  };
  const touch = (index: number, what: 'In' | 'Out', pressNext = false) => {
    const item = given.data[index] as Row;
    const id = idOf(tree(index) as CellNode);
    act(() => given[`onPress${what}`]({ item, index, id, pressNext }));
  };
  const Counter = ({ label = '' }: { label?: string }) => {
    const [n, set] = useState(0);
    return (
      <Pressable onPress={() => set(n + 1)}>
        <Text>
          {label}
          {n}
        </Text>
      </Pressable>
    );
  };
  const said = (index: number): string => {
    const texts: string[] = [];
    const walk = (node?: CellNode) => {
      if (node?.text !== undefined) texts.push(node.text as string);
      for (const child of node?.children ?? []) walk(child as CellNode);
    };
    walk(tree(index));
    return texts.join(' ');
  };

  describe('a button that shows or tells that it is pressed', () => {
    const touch = (index: number, what: 'onPressIn' | 'onPress' | 'onPressOut' | 'onLongPress') => {
      const row = given.data[index] as Row;
      act(() => given[what]({ item: row, index, id: idIn(index) }));
      idle();
    };
    const idIn = (index: number) => {
      const find = (node: CellNode): string | undefined =>
        node.type === 'pressable'
          ? node.id
          : (node.children as CellNode[] | undefined)?.map(find).find((id) => id !== undefined);
      return find(tree(index) as CellNode);
    };
    const calls: string[] = [];
    const all = {
      onPress: () => calls.push('press'),
      onPressIn: () => calls.push('in'),
      onPressOut: () => calls.push('out'),
    };
    const rows: ReactNode[] = [
      <Pressable
        key="0"
        {...all}
        style={({ pressed }: { pressed: boolean }) => ({
          backgroundColor: pressed ? 'red' : 'blue',
        })}
      >
        {({ pressed }: { pressed: boolean }) => <Text>{pressed ? 'down' : 'up'}</Text>}
      </Pressable>,
      <Pressable key="1" {...all} android_ripple={{ color: 'red' }}>
        <Text>ripple</Text>
      </Pressable>,
      <TouchableOpacity key="2" {...all}>
        <Text>fades</Text>
      </TouchableOpacity>,
    ];
    const look = () => [tree(0)?.style?.backgroundColor, said(0)];

    beforeEach(() => {
      calls.length = 0;
      mount(
        <NativeRows
          data={posts(3)}
          renderItem={({ index }: { index: number }) => rows[index]}
          getItemType={(post: Post) => post.id}
        />,
      );
      idle();
      expect(types()).toEqual(['native:p0', 'native:p1', 'native:p2']);
    });

    it('looks pressed from the first touch to its end, and is pressed once', () => {
      touch(0, 'onPressIn');
      expect(look()).toEqual(['red', 'down']);
      touch(0, 'onPress');
      touch(0, 'onPressOut');
      expect(look()).toEqual(['blue', 'up']);
      expect(calls).toEqual(['in', 'press', 'out']);
      expect(types()[0]).toBe('native:p0');
    });

    it('is not pressed when the finger leaves it', () => {
      touch(0, 'onPressIn');
      touch(0, 'onPressOut');
      expect(look()).toEqual(['blue', 'up']);
      expect(calls).toEqual(['in', 'out']);
    });

    it('is pressed by a screen reader, which touches nothing', () => {
      touch(0, 'onPress');
      expect(calls).toEqual(['press']);
    });

    it('only calls the handlers of one whose look native draws', () => {
      const told = [1, 2].map((index) => {
        calls.length = 0;
        touch(index, 'onPressIn');
        touch(index, 'onPress');
        touch(index, 'onPressOut');
        return calls.join(' ');
      });
      expect(told).toEqual(['in press out', 'in press out']);
    });

    it('takes the ripple along', () => {
      expect(tree(1)).toMatchObject({
        type: 'pressable',
        pressedOpacity: 1,
        android_ripple: { color: '#ff000080', borderless: true, foreground: false, radius: 20 },
      });
    });
  });

  it('keeps the margins of a row, and where it sits', () => {
    const renderItem = () => <View style={{ marginHorizontal: 16, alignSelf: 'flex-end' }} />;
    mount(<NativeRows data={posts(1)} renderItem={renderItem} />);
    expect(tree(0)).toEqual({
      type: 'view',
      accessible: false,
      children: [
        { type: 'view', style: { marginHorizontal: 16, alignSelf: 'flex-end' }, children: [] },
      ],
    });
  });

  it('tells a screen reader what the row says', () => {
    const rows: ReactNode[] = [
      <Pressable
        key="0"
        accessibilityRole="checkbox"
        accessibilityState={{ checked: false }}
        accessibilityHint="Marks it"
        onPress={() => {}}
      />,
      <View key="1" accessible accessibilityLabel="Ada, 12 likes" />,
      <Text key="2" accessibilityRole="header">
        Today
      </Text>,
    ];
    const renderItem = ({ index }: { index: number }) => rows[index];
    mount(<NativeRows data={posts(3)} renderItem={renderItem} />);
    expect(tree(0)).toMatchObject({
      type: 'pressable',
      accessibilityRole: 'checkbox',
      accessibilityState: { checked: false },
      accessibilityHint: 'Marks it',
    });
    expect(tree(1)).toMatchObject({ accessible: true, accessibilityLabel: 'Ada, 12 likes' });
    expect(tree(2)).toEqual({
      type: 'text',
      text: 'Today',
      accessibilityRole: 'header',
      style: {},
    });
  });

  it('takes what a design system passes along and no native view reads', () => {
    const extra = {
      theme: { dark: true },
      updateTheme: () => {},
      android_ripple: { color: 'red' },
    };
    const rows: ReactNode[] = [
      <View key="0" {...extra} style={{ borderStyle: 'solid', borderWidth: 1 }} />,
      <View key="1" {...{ accessibilityIgnoresInvertColors: true }} />,
      <Text key="2" style={{ writingDirection: 'rtl', textAlignVertical: 'top' }}>
        text
      </Text>,
      <View key="3">
        <View style={{ zIndex: 1 }} />
        <View style={{ zIndex: 1 }} />
        <View style={{ zIndex: 2 }} />
      </View>,
      <View key="4" style={{ borderStyle: 'dashed', borderWidth: 1 }} />,
      <View key="5" {...{ accessibilityLiveRegion: 'polite' }} />,
      <View key="6" {...{ renderToHardwareTextureAndroid: true }} />,
    ];
    const renderItem = ({ index }: { index: number }) => rows[index];
    const getItemType = (item: Post) => item.id;
    mount(<NativeRows data={posts(7)} getItemType={getItemType} renderItem={renderItem} />);
    idle();
    const native = types().filter((type) => type.startsWith('native:'));
    expect(native).toEqual(['native:p0', 'native:p1', 'native:p2', 'native:p3']);
    expect(tree(0)).toEqual({
      type: 'view',
      accessible: false,
      style: { borderWidth: 1 },
      children: [],
    });
    expect(tree(2)).toEqual({ type: 'text', text: 'text', style: { textAlignVertical: 'top' } });
  });

  it('takes the presses away that pointerEvents keeps out', () => {
    const button = <Pressable onPress={() => {}} />;
    const rows: ReactNode[] = [
      <View key="0" {...{ pointerEvents: 'none' }}>
        {button}
      </View>,
      <Pressable key="1" onPress={() => {}} {...{ pointerEvents: 'box-only' }}>
        {button}
      </Pressable>,
      <View key="2" {...{ pointerEvents: 'box-none' }}>
        {button}
      </View>,
      <Pressable key="3" onPress={() => {}} {...{ pointerEvents: 'box-none' }} />,
    ];
    const renderItem = ({ index }: { index: number }) => rows[index];
    mount(
      <NativeRows data={posts(4)} getItemType={(post: Post) => post.id} renderItem={renderItem} />,
    );
    idle();
    const kinds = (index: number) => {
      const { type, children } = tree(index) as CellNode;
      return [type, (children?.[0] as CellNode | undefined)?.type];
    };
    expect([0, 1, 2].map(kinds)).toEqual([
      ['view', 'view'],
      ['pressable', 'view'],
      ['view', 'pressable'],
    ]);
    expect(types()[3]).toBe('p3');
  });

  it('leaves handlers of touches a cell does not tell to React', () => {
    const Moving = Object.assign(() => <View style={{ opacity: 0 }} />, {
      displayName: 'AnimatedComponent(View)',
    });
    const rows: ReactNode[] = [
      <Pressable key="0" {...{ onPressMove: () => {} }} />,
      <View key="1" onStartShouldSetResponder={() => true} onResponderMove={() => {}} />,
      <Moving key="2" />,
      <Pressable key="3" accessible={false} onPress={() => {}} />,
      <Image key="4" source={{ uri: 'https://a.b/c.png' }} style={{ borderRadius: '50%' }} />,
      <Image key="5" source={{ uri: 'https://a.b/c.png' }} resizeMode="repeat" />,
      <Pressable key="6" onPress={() => {}} />,
    ];
    // Types of their own, as a type that never works is given up.
    const getItemType = (item: Post) => item.id;
    const renderItem = ({ index }: { index: number }) => rows[index];
    mount(<NativeRows data={posts(7)} getItemType={getItemType} renderItem={renderItem} />);
    idle();
    expect(types()).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'native:p6']);
  });

  it('keeps a row with a ref native until the ref is used, and answers from the real view', () => {
    type Measured = (x: number, y: number, width: number, height: number) => void;
    let held: { current: unknown } = { current: null };
    const Tip = () => {
      const ref = useRef<{ measure: (done: Measured) => void }>(null);
      const [height, setHeight] = useState(0);
      held = ref;
      return (
        <View ref={ref as never}>
          <Pressable onPress={() => ref.current?.measure((_x, _y, _w, tall) => setHeight(tall))}>
            <Text>{height}</Text>
          </Pressable>
        </View>
      );
    };
    mount(<NativeRows data={posts(1)} renderItem={() => <Tip />} />);
    idle();
    expect(types()).toEqual(['native:default']);
    press(0);
    idle();
    expect(types()).toEqual(['default']);
    const real = { measure: (done: Measured) => done(0, 0, 300, 44) };
    const row = () => <>{given.renderItem({ item: given.data[0] as Row, index: 0 })}</>;
    let drawn: ReactTestRenderer | undefined;
    act(() => {
      drawn = create(row(), { createNodeMock: () => real });
    });
    idle();
    act(() => drawn?.update(row()));
    expect(held.current).toBe(real);
    expect(drawn?.root.findByType('RCTText' as never).props.children).toBe('44');
  });

  describe('Animated', () => {
    // As Animated.View: it draws the values it has, and drives its view through the ref.
    type Target = { _nativeTag: number; setNativeProps: (props: object) => void };
    let target: Target | null = null;
    const Animated = Object.assign(
      ({ style, children }: { style: { opacity: { now: number } }; children?: ReactNode }) => {
        const ref = (view: unknown) => {
          target = view as Target | null;
        };
        return (
          <View ref={ref} collapsable={false} style={{ opacity: style.opacity.now }}>
            {children}
          </View>
        );
      },
      { displayName: 'Animated(View)' },
    );
    const value = { now: 1 };
    const Likes = () => {
      const [likes, setLikes] = useState(0);
      return (
        <Animated style={{ opacity: value }}>
          <Pressable onPress={() => setLikes(likes + 1)}>
            <Text>{likes}</Text>
          </Pressable>
        </Animated>
      );
    };
    const opacity = () => tree(0)?.style?.opacity;

    it('is a cell at rest, and follows an animation that JS drives', () => {
      mount(<NativeRows data={posts(1)} renderItem={() => <Likes />} />);
      idle();
      expect([types()[0], opacity()]).toEqual(['native:default', 1]);
      value.now = 0.5;
      act(() => target?.setNativeProps({ style: { opacity: 0.5 } }));
      expect([types()[0], opacity()]).toEqual(['native:default', 0.5]);
      press(0);
      idle();
      expect([said(0), opacity()]).toEqual(['1', 0.5]);
    });

    it('is drawn by React with its state and its values once native drives it', () => {
      mount(<NativeRows data={posts(1)} renderItem={() => <Likes />} />);
      idle();
      press(0);
      idle();
      act(() => {
        // An animation reads the tag when it starts, and must not fail.
        expect(target?._nativeTag).toBeGreaterThan(0);
      });
      idle();
      expect(types()).toEqual(['default']);
      const [first] = given.data;
      const drawn = mount(given.renderItem({ item: first as Row, index: 0 }) as ReactElement);
      expect(drawn.root.findByType(Animated).props.style.opacity).toBe(value);
      expect(drawn.root.findByType('RCTText' as never).props.children).toBe('1');
    });

    it('learns from the first press that starts an animation, and keeps the state of the other rows', () => {
      let fail = () => {};
      const Springy = ({ id }: { id: string }) => {
        const [likes, setLikes] = useState(0);
        const [broken, setBroken] = useState(false);
        if (id === 'p60') fail = () => setBroken(true);
        if (broken) throw new Error('broken');
        return (
          <Animated style={{ opacity: value }}>
            {/* As an animation reads the tag of its view when it starts. */}
            <Pressable onPressIn={() => target?._nativeTag} onPress={() => setLikes(likes + 1)}>
              <Text>{likes}</Text>
            </Pressable>
          </Animated>
        );
      };
      const renderItem = ({ item, index }: { item: Post; index: number }) =>
        index % 2 ? <Text>{index}</Text> : <Springy id={item.id} />;
      const kindOf = (_: Post, index: number) => (index % 2 ? 'plain' : 'springy');
      const data = posts(90);
      mount(<NativeRows data={data} renderItem={renderItem} getItemType={kindOf} />);
      view = { start: 0, end: 8 };
      idle();
      expect(types().every((type) => type.startsWith('native:'))).toBe(true);
      press(20);
      // The handle that was made last is the one of this row.
      const at = 88;
      press(at);
      touch(at, 'In');
      expect(types()[at]).toBe('native:springy');
      touch(at, 'Out');
      idle();
      expect(types()[at]).toBe('springy');
      scroll(40);
      // The rows in view stay as they are. The others wait for the finger as React rows, with what they had.
      expect([types()[42], types()[43], types()[20], types()[60]]).toEqual([
        'native:springy',
        'native:plain',
        'springy',
        'springy',
      ]);
      const drawn = mount(
        given.renderItem({ item: given.data[20] as Row, index: 20 }) as ReactElement,
      );
      expect(drawn.root.findByType('RCTText' as never).props.children).toBe('1');
      scroll(0);
      expect([types()[42], types()[2]]).toEqual(['springy', 'springy']);
      // One that breaks later is the app's row again, which the list draws with the error.
      act(() => fail());
      expect(given.renderItem({ item: given.data[60] as Row, index: 60 })).toMatchObject({
        type: Springy,
      });
    });

    it('stays with React when a library animates a touchable', () => {
      const Moving = Object.assign(({ children }: { children?: ReactNode }) => <>{children}</>, {
        displayName: 'AnimatedComponent(TouchableOpacity)',
      });
      const renderItem = () => (
        <Moving>
          <TouchableOpacity onPress={() => {}} />
        </Moving>
      );
      mount(<NativeRows data={posts(1)} renderItem={renderItem} />);
      expect(types()).toEqual(['default']);
    });
  });

  it('draws a border on one side, and lets a button take touches past its edges', () => {
    const renderItem = () => (
      <View style={{ borderBottomWidth: 1, borderBottomColor: '#ccc' }}>
        <Pressable hitSlop={{ left: 8 }} onPress={() => {}} />
      </View>
    );
    mount(<NativeRows data={posts(1)} renderItem={renderItem} />);
    expect(tree(0)).toMatchObject({
      style: { borderBottomWidth: 1, borderBottomColor: '#ccc' },
      children: [{ type: 'pressable', hitSlop: { left: 8 } }],
    });
  });

  it('says where the finger is, as React Native does', () => {
    const said: object[] = [];
    const hear = ({ nativeEvent }: { nativeEvent: object }) => said.push(nativeEvent);
    const Button = () => (
      <Pressable onPressIn={hear} onPress={hear} onLongPress={hear} onPressOut={hear} />
    );
    mount(<NativeRows data={posts(1)} renderItem={() => <Button />} />);
    const at = { pageX: 40, pageY: 300, locationX: 8, locationY: 4 };
    const info = { item: given.data[0] as Row, index: 0, id: idOf(tree(0) as CellNode), at };
    act(() => given.onPressIn(info));
    act(() => given.onLongPress(info));
    act(() => given.onPress(info));
    act(() => given.onPressOut(info));
    expect(said).toEqual([at, at, at, at]);
  });

  it('tells native which views of a button a press can count from', () => {
    // What native reads of the views in the first row, by their testID or the words in them.
    const touches = (row: ReactNode) => {
      mount(<NativeRows data={posts(1)} renderItem={() => row} />);
      idle();
      const found: Record<string, unknown> = {};
      const look = (node: Record<string, unknown>) => {
        found[String(node.type)] = node.pointerEvents;
        for (const child of (node.children ?? []) as Record<string, unknown>[]) look(child);
      };
      look(tree(0) as unknown as Record<string, unknown>);
      return found;
    };
    const press = () => {};
    const inButton = (props: object) =>
      touches(
        <Pressable onPress={press}>
          <View {...props}>
            <Text>word</Text>
          </View>
        </Pressable>,
      );
    const all = { pressable: undefined, text: undefined };
    // React Native has no view for one that only gives a place.
    expect(inButton({ style: { padding: 8 } })).toEqual({ ...all, view: 'box-none' });
    for (const props of [
      { style: { backgroundColor: 'red' } },
      { style: { borderTopWidth: 1 } },
      { style: { overflow: 'hidden' } },
      { style: { opacity: 0.5 } },
      { testID: 'box' },
      { accessible: true },
      { importantForAccessibility: 'no' },
    ]) {
      expect(inButton(props)).toEqual({ ...all, view: undefined });
    }
    for (const pointerEvents of ['none', 'box-none', 'box-only']) {
      expect(inButton({ pointerEvents, testID: 'box' }).view).toBe(pointerEvents);
    }
    const alone = <Pressable onPress={press} {...{ pointerEvents: 'box-only' }} />;
    expect(touches(alone).pressable).toBe('box-only');
    // Nothing around a button is asked for.
    const around = (
      <View style={{ padding: 8 }}>
        <Pressable onPress={press} />
      </View>
    );
    expect(touches(around)).toEqual({ view: undefined, pressable: undefined });
  });

  it('takes a long press only where the pressed component has one', () => {
    const said: string[] = [];
    const say = (word: string) => () => said.push(word);
    const Card = ({ onLongPress: _own, ...rest }: Record<string, unknown>) => (
      <Pressable {...rest} />
    );
    const rows: Record<string, ReactNode> = {
      p0: (
        <Pressable onLongPress={say('row')}>
          <Pressable onPress={say('open')} />
        </Pressable>
      ),
      p1: <Card onPress={say('card')} onLongPress={say('never')} />,
      p2: <Pressable onLongPress={say('long')} onPressOut={say('out')} />,
      p3: <Pressable delayLongPress={900} onLongPress={say('later')} />,
      p4: <TouchableOpacity delayLongPress={900} onLongPress={say('later')} />,
    };
    const renderItem = ({ item }: { item: Post }) => rows[item.id];
    mount(<NativeRows data={posts(5)} renderItem={renderItem} getItemType={(p: Post) => p.id} />);
    expect(types()).toEqual(['native:p0', 'native:p1', 'native:p2', 'native:p3', 'native:p4']);
    const holds = (node?: CellNode) => (node as { longPress?: boolean } | undefined)?.longPress;
    expect(holds(tree(0))).toBeUndefined();
    expect(holds(tree(0)?.children?.[0] as CellNode)).toBe(false);
    expect([1, 2, 3].map((index) => holds(tree(index)))).toEqual([false, undefined, undefined]);
    expect([3, 4].map(tree)).toMatchObject([{ delayLongPress: 900 }, { delayLongPress: 900 }]);
    // The finger is still down when it is told.
    touch(2, 'In');
    press(2, true);
    expect(said).toEqual(['long']);
    touch(2, 'Out');
    expect(said).toEqual(['long', 'out']);
  });

  it('gives native what decides when a touch is a press', () => {
    const slow = { delayPressIn: 40, delayPressOut: 90, unstable_pressDelay: 70 };
    const far = { pressRetentionOffset: { left: 5 } };
    const all = { onPress: () => {}, ...slow, ...far };
    const rows: Record<string, ReactNode> = {
      p0: <Pressable onPress={() => {}} />,
      p1: <Pressable {...all} />,
      p2: <TouchableOpacity {...all} />,
      // Its own Pressability counts.
      p3: <Pressable {...all} style={({ pressed }) => ({ width: pressed ? 4 : 8 })} />,
    };
    const renderItem = ({ item }: { item: Post }) => rows[item.id];
    mount(<NativeRows data={posts(4)} renderItem={renderItem} getItemType={(p: Post) => p.id} />);
    const names = [
      'pressRetentionOffset',
      'delayPressIn',
      'delayPressOut',
      'minPressDuration',
    ] as const;
    const times = [0, 1, 2, 3].map((index) =>
      names.map((name) => (tree(index) as Record<string, unknown> | undefined)?.[name]),
    );
    expect(times).toEqual([
      [undefined, undefined, undefined, undefined],
      [{ left: 5 }, 70, undefined, undefined],
      [{ left: 5 }, 40, 90, 0],
      [{ left: 5 }, undefined, undefined, 0],
    ]);
  });

  it('tells a press in the order native does, also to a pressable that follows its touches', () => {
    const said: string[] = [];
    const all = {
      onPressIn: () => said.push('in'),
      onPress: () => said.push('press'),
      onPressOut: () => said.push('out'),
    };
    const rows: Record<string, ReactNode> = {
      p0: <Pressable {...all} />,
      p1: <Pressable {...all} style={({ pressed }) => ({ width: pressed ? 4 : 8 })} />,
    };
    mount(<NativeRows data={posts(2)} renderItem={({ item }: { item: Post }) => rows[item.id]} />);
    const tap = (index: number, outFirst: boolean) => {
      said.length = 0;
      touch(index, 'In');
      if (outFirst) touch(index, 'Out', true);
      press(index);
      if (!outFirst) touch(index, 'Out');
      return said.join(' ');
    };
    const told = [tap(0, false), tap(0, true), tap(1, false), tap(1, true)];
    expect(told).toEqual(['in press out', 'in out press', 'in press out', 'in press out']);
  });

  it('plays the click of a press once, and not where the app turned it off', () => {
    const tap = () => {};
    const rows: Record<string, ReactNode> = {
      p0: <Pressable onPress={tap} />,
      p1: <Pressable onPress={tap} android_disableSound />,
      p2: <Pressable onPress={tap} style={({ pressed }) => ({ width: pressed ? 4 : 8 })} />,
      p3: <Pressable onLongPress={tap} />,
    };
    mount(<NativeRows data={posts(4)} renderItem={({ item }: { item: Post }) => rows[item.id]} />);
    const silent = [0, 1, 2, 3].map((index) => (tree(index) as { silent?: boolean }).silent);
    expect(silent).toEqual([undefined, true, true, true]);
  });

  it('is pressable without a handler, as it keeps the touch from what is around it', () => {
    const renderItem = () => (
      <Pressable onPress={() => {}}>
        <Pressable style={({ pressed }) => ({ width: pressed ? 4 : 8 })} />
      </Pressable>
    );
    mount(<NativeRows data={posts(1)} renderItem={renderItem} />);
    expect(tree(0)?.children?.[0]).toMatchObject({ type: 'pressable', accessibilityRole: 'none' });
  });

  it('stays a cell until the finger lets go of a button that needs its view', () => {
    const said: string[] = [];
    const Tip = () => {
      const ref = useRef<{ measure: (done: () => void) => void }>(null);
      return (
        <View ref={ref as never}>
          <Pressable
            onPressIn={() => ref.current?.measure(() => {})}
            onPress={() => said.push('press')}
            onPressOut={() => said.push('out')}
          />
        </View>
      );
    };
    mount(<NativeRows data={posts(2)} renderItem={() => <Tip />} />);
    touch(0, 'In');
    expect(types()).toEqual(['native:default', 'native:default']);
    press(0);
    touch(0, 'Out');
    expect(said).toEqual(['press', 'out']);
    expect(types()).toEqual(['default', 'native:default']);
    // Another touch lets go of the row before it too.
    touch(1, 'In');
    act(() => given.onPressIn({ item: given.data[0] as Row, index: 0, id: 'none' }));
    touch(1, 'Out');
    expect(types()).toEqual(['default', 'default']);
  });

  it('stays a cell under the finger when the press before it ends late', () => {
    const said: string[] = [];
    const Tip = ({ name }: { name: string }) => {
      const ref = useRef<{ measure: (done: () => void) => void }>(null);
      return (
        <View ref={ref as never}>
          <Pressable
            onPressIn={() => name === 'p1' && ref.current?.measure(() => {})}
            onPress={() => said.push(`${name} press`)}
            onPressOut={() => said.push(`${name} out`)}
          />
        </View>
      );
    };
    const renderItem = ({ item }: { item: Post }) => <Tip name={item.id} />;
    mount(<NativeRows data={posts(2)} renderItem={renderItem} />);
    touch(0, 'In');
    press(0);
    touch(1, 'In');
    touch(0, 'Out');
    expect(types()).toEqual(['native:default', 'native:default']);
    press(1);
    touch(1, 'Out');
    expect(said).toEqual(['p0 press', 'p0 out', 'p1 press', 'p1 out']);
    expect(types()).toEqual(['native:default', 'default']);
  });

  it('presses a button that its own onPressOut takes away', () => {
    const said: string[] = [];
    const Once = () => {
      const [gone, setGone] = useState(false);
      const out = () => {
        said.push('out');
        setGone(true);
      };
      return (
        <View>{gone || <Pressable onPress={() => said.push('press')} onPressOut={out} />}</View>
      );
    };
    mount(<NativeRows data={posts(1)} renderItem={() => <Once />} />);
    touch(0, 'In');
    touch(0, 'Out', true);
    press(0);
    expect(said).toEqual(['out', 'press']);
    expect(tree(0)?.children).toEqual([]);
  });

  it('keeps the views of a row React took over when another one comes before them', () => {
    let show: (value: boolean) => void = () => {};
    const Reply = () => {
      const [typed, setTyped] = useState(false);
      const [open, setOpen] = useState(false);
      show = setTyped;
      return (
        <View>
          {typed && <Text>typed</Text>}
          <Pressable onPress={() => setOpen(true)} />
          {open && createElement('RCTInput' as never, { onChange: () => {} })}
        </View>
      );
    };
    mount(<NativeRows data={posts(1)} renderItem={() => <Reply />} />);
    press(0);
    idle();
    expect(types()).toEqual(['default']);
    const row = () => <>{given.renderItem({ item: given.data[0] as Row, index: 0 })}</>;
    const drawn = mount(row());
    const input = drawn.root.findByType('RCTInput' as never);
    act(() => show(true));
    act(() => drawn.update(row()));
    expect(drawn.root.findAllByType('RCTText' as never)).toHaveLength(1);
    expect(drawn.root.findByType('RCTInput' as never)).toBe(input);
  });

  it('hides from a screen reader what the platform of the app hides', () => {
    const looks: Record<string, object> = {
      p0: { importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true },
      p1: { importantForAccessibility: 'no' },
      p2: { importantForAccessibility: 'yes' },
      p3: { accessibilityElementsHidden: true },
    };
    const renderItem = ({ item }: { item: Post }) => (
      <View {...looks[item.id]}>
        <Text>a</Text>
      </View>
    );
    mount(<NativeRows data={posts(4)} renderItem={renderItem} />);
    const said = [0, 1, 2, 3].map((index) => {
      const { accessibilityElementsHidden: hidden, accessible } = tree(index) as {
        accessibilityElementsHidden?: boolean;
        accessible?: boolean;
      };
      return { hidden, accessible };
    });
    // On Android, where only the first of the two props counts.
    expect(said).toEqual([
      { hidden: true, accessible: false },
      { hidden: undefined, accessible: false },
      { hidden: undefined, accessible: false },
      { hidden: undefined, accessible: false },
    ]);
  });

  it('gives TalkBack the stops of a FlatList, and VoiceOver has them already', () => {
    const row = (props: object, inside: ReactNode) => (
      <View {...props}>
        <Text>name</Text>
        <View>{inside}</View>
      </View>
    );
    const button = (
      <Pressable onPress={() => {}}>
        <Text>open</Text>
      </Pressable>
    );
    // Whether the row and each text in it are elements of their own.
    const stops = (drawn: ReactNode) => {
      mount(<NativeRows data={posts(1)} renderItem={() => drawn} />);
      const found: unknown[] = [(tree(0) as Record<string, unknown>).accessible];
      const look = (node: Record<string, unknown>) => {
        if (node.type === 'text') found.push([node.text, node.accessible]);
        for (const child of (node.children ?? []) as Record<string, unknown>[]) look(child);
      };
      look(tree(0) as unknown as Record<string, unknown>);
      return found;
    };
    expect(stops(row({}, <Text>word</Text>))).toEqual([false, ['name', true], ['word', true]]);
    // A button and a group of views say the words in them.
    expect(stops(row({}, button))).toEqual([false, ['name', true], ['open', undefined]]);
    const group = (
      <View accessible>
        <Text>one</Text>
      </View>
    );
    expect(stops(row({}, group))).toEqual([false, ['name', true], ['one', undefined]]);
    expect(stops(row({}, <Text>{''}</Text>))).toEqual([false, ['name', true], ['', undefined]]);
    for (const props of [
      { testID: 'row' },
      { accessibilityLabel: 'Row' },
      { accessibilityRole: 'header' },
      { accessibilityState: { selected: true } },
      { accessibilityLabel: 'Row', accessibilityRole: 'header' },
      { style: { backgroundColor: 'red' }, accessibilityRole: 'header' },
    ]) {
      expect(stops(row(props, null))).toEqual([false, ['name', true]]);
    }
    // A label is a stop of its own, next to the texts, where React Native makes a view for it.
    for (const props of [{ testID: 'row' }, { style: { backgroundColor: 'red' } }]) {
      const named = { ...props, accessibilityLabel: 'Row' };
      expect(stops(row(named, null))).toEqual([undefined, ['name', true]]);
    }
    expect(stops(row({ accessible: true }, null))).toEqual([true, ['name', undefined]]);
    expect(stops(<Text>alone</Text>)).toEqual([undefined, ['alone', undefined]]);
    (Platform as { OS: string }).OS = 'ios';
    try {
      expect(stops(row({}, null))).toEqual([undefined, ['name', undefined]]);
    } finally {
      (Platform as { OS: string }).OS = 'android';
    }
  });

  it('asks for the photo of a cell as the cell did when React takes over its row', () => {
    const source = { uri: 'https://a.b/c.png' };
    const Photos = () => {
      const [open, setOpen] = useState(false);
      return (
        <View>
          <Pressable onPress={() => setOpen(true)} />
          <Image source={source} style={{ width: 40, height: 30 }} />
          <Image source={source} style={{ width: '100%', height: 30 }} fadeDuration={80} />
          <Image source={source} style={{ width: 40, height: 30 }} onLoad={() => {}} />
          {open && createElement('RCTInput' as never, { onChange: () => {} })}
        </View>
      );
    };
    mount(<NativeRows data={posts(1)} renderItem={() => <Photos />} />);
    press(0);
    idle();
    const drawn = mount(given.renderItem({ item: given.data[0] as Row, index: 0 }) as ReactElement);
    const [sized, wide, heard] = drawn.root.findAllByType('RCTImageView' as never);
    expect(sized?.props).toMatchObject({ resizeMethod: 'resize', fadeDuration: 0 });
    expect(heard?.props).toMatchObject({ resizeMethod: undefined, fadeDuration: 0 });
    expect(wide?.props).toMatchObject({ resizeMethod: undefined, fadeDuration: 80 });
  });

  describe('a pressed text', () => {
    // As React Native's Text gives its handlers to its view.
    type Pressed = { onPress?: () => void; onLongPress?: () => void };
    const Mention = ({ onPress = () => {}, children }: Pressed & { children: ReactNode }) =>
      createElement('RCTText' as never, { onClick: onPress, accessibilityRole: 'link' }, children);
    const on = (os: string, check: () => void) => {
      (Platform as { OS: string }).OS = os;
      try {
        check();
      } finally {
        (Platform as { OS: string }).OS = 'android';
      }
    };

    it('is a link inside another text, which hears its own touches', () => {
      const said: string[] = [];
      const say = (word: string) => () => said.push(word);
      const Row = () => (
        <Pressable onPress={say('row')}>
          <Text>
            Hi <Mention onPress={say('bob')}>@bob</Mention>
            {' and '}
            <Mention onLongPress={say('hold')}>#tag</Mention>
          </Text>
        </Pressable>
      );
      mount(<NativeRows data={posts(1)} renderItem={() => <Row />} />);
      expect(types()).toEqual(['native:default']);
      const [text] = (tree(0)?.children ?? []) as CellNode[];
      const id = expect.any(String);
      // A component that is not React Native's Text counts its presses by itself.
      const own = { longPress: false, silent: true, minPressDuration: 0 };
      const pieces = (text?.text ?? []) as unknown as { id: string }[];
      const [bob, tag] = pieces.filter((piece) => typeof piece === 'object');
      expect(bob).toEqual({ type: 'text', text: ['@bob'], style: {}, id, ...own });
      expect(tag).toEqual({ type: 'text', text: ['#tag'], style: {}, id, ...own });
      const info = (link?: { id: string }) => ({
        item: given.data[0] as Row,
        index: 0,
        id: link?.id,
      });
      act(() => given.onPressIn(info(bob)));
      act(() => given.onPress(info(bob)));
      act(() => given.onPressOut(info(bob)));
      act(() => given.onLongPress(info(tag)));
      expect(said).toEqual(['bob', 'hold']);
    });

    it('is a link over its whole box on iOS, where it turns grey', () => {
      const words = (props: object) =>
        createElement('RCTText' as never, { onClick: () => {}, ...props }, 'Open');
      const Link = (props: Pressed & { quiet?: boolean }) =>
        words({ suppressHighlighting: props.quiet === true });
      const renderItem = ({ index }: { index: number }) => (
        <Link onPress={() => {}} quiet={index === 1} />
      );
      on('ios', () => {
        mount(<NativeRows data={posts(2)} renderItem={renderItem} />);
        const id = expect.any(String);
        const own = { longPress: false, minPressDuration: 0 };
        const link = { type: 'text', text: 'Open', style: {}, id, ...own };
        expect([tree(0), tree(1)]).toEqual([link, { ...link, suppressHighlighting: true }]);
      });
    });
  });

  it('keeps the font size limit of a text and of the words inside it', () => {
    const Row = () => (
      <Text maxFontSizeMultiplier={1.5}>
        Total <Text maxFontSizeMultiplier={0}>12</Text>
        <Text>.00</Text>
      </Text>
    );
    mount(<NativeRows data={posts(1)} renderItem={() => <Row />} />);
    expect(types()).toEqual(['native:default']);
    expect(tree(0)).toMatchObject({
      maxFontSizeMultiplier: 1.5,
      text: ['Total ', { type: 'text', text: ['12'], maxFontSizeMultiplier: 0 }, '.00'],
    });
  });

  it('gives a pressed text the box it has in React Native', () => {
    const style = { flex: 1, height: 44, display: 'none', backgroundColor: 'red', padding: 4 };
    // As React Native's Text gives it to its view.
    const Link = ({ onPress }: { onPress: () => void }) => (
      <Text style={style as never} {...{ onClick: onPress }}>
        a
      </Text>
    );
    const renderItem = () => (
      <View>
        <Link onPress={() => {}} />
      </View>
    );
    mount(<NativeRows data={posts(1)} renderItem={renderItem} />);
    expect(tree(0)?.children?.[0]).toMatchObject({
      type: 'pressable',
      style: { flex: 1, height: 44, display: 'none' },
      children: [
        { style: { backgroundColor: 'red', padding: 4, flexGrow: 1, flexShrink: 1 }, text: 'a' },
      ],
    });
  });

  it('puts a view around a root that its parent hides or limits', () => {
    const styles: Record<string, object> = {
      p0: { display: 'none' },
      p1: { maxWidth: '80%' },
      p2: { width: 40 },
    };
    const renderItem = ({ item }: { item: Post }) => <View style={styles[item.id]} />;
    mount(<NativeRows data={posts(3)} renderItem={renderItem} />);
    expect([tree(0), tree(1)]).toMatchObject([
      { children: [{ style: styles.p0 }] },
      { children: [{ style: styles.p1 }] },
    ]);
    expect(tree(2)).toMatchObject({ style: styles.p2 });
  });

  it('writes a color as a cell reads it, and leaves values a cell takes in part to React', () => {
    const styles: Record<string, object> = {
      p0: { backgroundColor: 0xff0000ff, borderColor: 'rgb(255 0 0)', color: 'red' },
      p1: { overflow: 'scroll' },
      p2: { gap: '10%' },
      p3: { position: 'static' },
      p4: { display: 'contents' },
    };
    const renderItem = ({ item }: { item: Post }) =>
      item.id === 'p0' ? (
        <Text style={styles.p0}>a</Text>
      ) : (
        <View style={styles[item.id]}>
          <Text>a</Text>
        </View>
      );
    mount(<NativeRows data={posts(5)} renderItem={renderItem} getItemType={(p: Post) => p.id} />);
    expect(types()).toEqual(['native:p0', 'native:p1', 'p2', 'p3', 'p4']);
    expect(tree(0)?.style).toEqual({
      backgroundColor: '#112233ff',
      borderColor: '#112233ff',
      color: 'red',
    });
    expect(tree(1)?.style).toEqual({ overflow: 'hidden' });
  });

  it('leaves the other rows as cells when a tap only measures its button', () => {
    const Menu = () => {
      const ref = useRef<{ measureInWindow: (done: () => void) => void }>(null);
      return (
        <View ref={ref as never}>
          <Pressable onPressIn={() => {}} onPress={() => ref.current?.measureInWindow(() => {})} />
        </View>
      );
    };
    mount(<NativeRows data={posts(80)} renderItem={() => <Menu />} />);
    view = { start: 0, end: 8 };
    idle();
    touch(0, 'In');
    press(0);
    touch(0, 'Out');
    scroll(40);
    expect(types().filter((type) => type === 'default')).toHaveLength(1);
  });

  it('ends a touch whose long press needs the view, as native has no cell under the finger then', () => {
    const said: string[] = [];
    const Tip = () => {
      const ref = useRef<{ measure: (done: () => void) => void }>(null);
      return (
        <View ref={ref as never}>
          <Pressable
            onPressIn={() => said.push('in')}
            onLongPress={() => {
              said.push('long');
              ref.current?.measure(() => {});
            }}
            onPressOut={() => said.push('out')}
          />
        </View>
      );
    };
    mount(<NativeRows data={posts(1)} renderItem={() => <Tip />} />);
    touch(0, 'In');
    press(0, true);
    expect(types()).toEqual(['default']);
    expect(said).toEqual(['in', 'long', 'out']);
  });

  it('follows the view of a component that has a Pressability of its own', () => {
    const tapped = vi.fn();
    const Key = ({ onTap }: { onTap: () => void }) => {
      const [down, setDown] = useState(false);
      const own = {
        onClick: onTap,
        onResponderGrant: () => setDown(true),
        onResponderRelease: () => {
          setDown(false);
          onTap();
        },
        onResponderTerminate: () => setDown(false),
      };
      return <View {...own} style={{ width: down ? 4 : 8 }} />;
    };
    // As a component written for the web does it.
    const Link = ({ onTap }: { onTap: () => void }) =>
      createElement('RCTView' as never, { onClick: onTap });
    const renderItem = ({ index }: { index: number }) =>
      index === 0 ? <Key onTap={tapped} /> : <Link onTap={tapped} />;
    mount(<NativeRows data={posts(2)} renderItem={renderItem} />);
    expect([tree(0)?.type, tree(1)?.type]).toEqual(['pressable', 'pressable']);
    touch(0, 'In');
    expect(tree(0)?.style).toEqual({ width: 4 });
    press(0);
    touch(0, 'Out');
    expect(tree(0)?.style).toEqual({ width: 8 });
    expect(tapped).toHaveBeenCalledTimes(1);
    touch(1, 'In');
    press(1);
    expect(tapped).toHaveBeenCalledTimes(2);
  });

  it('leaves zIndex to React where it reaches out of a plain view', () => {
    const badge = <View style={{ zIndex: 2 }} />;
    const rows: Record<string, ReactNode> = {
      // Over the next view in React Native, and under it in a cell.
      p0: (
        <View>
          <View>{badge}</View>
          <View />
        </View>
      ),
      p1: (
        <View>
          <View style={{ opacity: 0.9 }}>{badge}</View>
          <View />
        </View>
      ),
      p2: (
        <View>
          <View />
          <View>{badge}</View>
        </View>
      ),
      p3: (
        <>
          {badge}
          <View />
        </>
      ),
      p4: (
        <View>
          <View style={{ elevation: 0 }}>{badge}</View>
          <View />
        </View>
      ),
    };
    const renderItem = ({ item }: { item: Post }) => rows[item.id];
    mount(<NativeRows data={posts(5)} renderItem={renderItem} getItemType={(p: Post) => p.id} />);
    expect(types()).toEqual(['p0', 'native:p1', 'native:p2', 'p3', 'p4']);
  });

  it('leaves an Image to React that is drawn in a way a cell has not', () => {
    const source = { uri: 'https://a.b/c.png' };
    const looks: Record<string, object> = {
      p0: { blurRadius: 4 },
      p1: { defaultSource: 'other' },
      p2: { capInsets: { top: 4 } },
      p3: { blurRadius: 0, fadeDuration: 0 },
      // As PlatformColor gives it.
      p4: { tintColor: { semantic: ['label'] } },
      p5: { tintColor: 'rgb(255 0 0)' },
    };
    const renderItem = ({ item }: { item: Post }) => <Image source={source} {...looks[item.id]} />;
    mount(<NativeRows data={posts(6)} renderItem={renderItem} getItemType={(p: Post) => p.id} />);
    expect(types()).toEqual(['p0', 'p1', 'p2', 'native:p3', 'p4', 'native:p5']);
    expect(tree(5)?.tintColor).toBe('#112233ff');
  });

  it('runs the button that was pressed, also when another one came before it', () => {
    const ran = vi.fn();
    const button = (name: string) => <Pressable key={name} onPress={() => ran(name)} />;
    const data = posts(1);
    const list = (names: string[]) => (
      <NativeRows data={data} renderItem={() => <View>{names.map(button)}</View>} />
    );
    const mounted = mount(list(['reply']));
    const [reply] = (tree(0) as CellNode).children as { id?: string }[];
    const id = reply?.id;
    const row = given.data[0] as Row;
    act(() => mounted.update(list(['delete', 'reply'])));
    act(() => given.onPress({ item: row, index: 0, id }));
    expect(ran.mock.calls).toEqual([['reply']]);
  });

  it('gives a row its type, and the callbacks of the app its items', () => {
    const wide = vi.fn();
    const seen = vi.fn();
    const stuck = vi.fn();
    const data = posts(2);
    mount(
      <NativeRows
        data={data}
        getItemType={(item: Post) => (item.id === 'p0' ? 'ad' : 'post')}
        getFixedItemSize={(item: Post) => (item.id === 'p0' ? 10 : 20)}
        getItemLayout={(items: Post[], index: number) => ({ length: items[index]?.id })}
        onStickyHeaderChange={stuck}
        overrideItemLayout={wide}
        renderItem={({ type }: { type: string }) => <Text>{type}</Text>}
        viewabilityConfigCallbackPairs={[{ onViewableItemsChanged: seen }]}
      />,
    );
    const inner = given as unknown as Record<string, (...args: unknown[]) => unknown> & {
      viewabilityConfigCallbackPairs: { onViewableItemsChanged: (info: object) => void }[];
    };
    const [first, second] = given.data;
    expect([said(0), said(1)]).toEqual(['ad', 'post']);
    expect(inner.getFixedItemSize?.(second, 1)).toBe(20);
    expect(inner.getItemLayout?.(given.data, 1)).toEqual({ length: 'p1' });
    inner.overrideItemLayout?.({}, first, 0, 2, undefined);
    expect(wide).toHaveBeenCalledWith({}, data[0], 0, 2, undefined);
    inner.onStickyHeaderChange?.({ index: 0, item: first });
    expect(stuck).toHaveBeenCalledWith({ index: 0, item: data[0] });
    inner.viewabilityConfigCallbackPairs[0]?.onViewableItemsChanged({
      viewableItems: [{ item: first }],
      changed: [],
    });
    expect(seen).toHaveBeenCalledWith({ viewableItems: [{ item: data[0] }], changed: [] });
  });

  it('lets one row wait for its data without the others', () => {
    let wait: Promise<void> | undefined;
    const Slow = ({ id, word }: { id: string; word: string }) => {
      if (id === 'p1' && word === 'b') {
        wait ??= new Promise(() => {});
        throw wait;
      }
      return <Text>{word}</Text>;
    };
    const data = posts(3);
    const list = (word: string) => (
      <Suspense fallback={null}>
        <NativeRows
          data={data}
          extraData={word}
          renderItem={({ item }: { item: Post }) => <Slow id={item.id} word={word} />}
        />
      </Suspense>
    );
    const mounted = mount(list('a'));
    act(() => mounted.update(list('b')));
    expect([said(0), types()[1], said(2)]).toEqual(['b', 'default', 'b']);
  });

  it('does not draw what React hides', () => {
    const renderItem = () => (
      <View>
        <Text>shown</Text>
        <Activity mode="hidden">
          <Text>hidden</Text>
        </Activity>
      </View>
    );
    mount(<NativeRows data={posts(1)} renderItem={renderItem} />);
    idle();
    expect(said(0)).toBe('shown');
  });

  it('keeps the rows in view and their state when many rows come in above them', () => {
    const renderItem = () => <Counter />;
    const data = posts(400);
    const mounted = mount(<NativeRows data={data} renderItem={renderItem} />);
    view = { start: 0, end: 8 };
    idle();
    scroll(150);
    scroll(190);
    scroll(150);
    press(180);
    expect(said(180)).toBe('1');
    const above = Array.from({ length: 200 }, (_, i) => ({ id: `n${i}`, title: '' }));
    act(() => mounted.update(<NativeRows data={[...above, ...data]} renderItem={renderItem} />));
    expect(said(380)).toBe('1');
    press(380);
    expect(said(380)).toBe('2');
  });

  it('draws a cell again when its place changed', () => {
    const renderItem = ({ index }: { index: number }) => <Text>#{index}</Text>;
    const data = posts(500);
    const mounted = mount(<NativeRows data={data} renderItem={renderItem} />);
    view = { start: 0, end: 8 };
    idle();
    scroll(300);
    const more = [{ id: 'new', title: '' }, ...data];
    act(() => mounted.update(<NativeRows data={more} renderItem={renderItem} />));
    expect(types()[5]).toBe('default');
    expect(said(330)).toBe('#330');
  });

  it('stops the effects of rows in a hidden Activity, and keeps their state', () => {
    const running = new Set<object>();
    const Watched = () => {
      useEffect(() => {
        const token = {};
        running.add(token);
        return () => {
          running.delete(token);
        };
      }, []);
      return <Counter />;
    };
    const renderItem = () => <Watched />;
    const list = (mode: 'visible' | 'hidden', data: Post[]) => (
      <Activity mode={mode}>
        <NativeRows data={data} renderItem={renderItem} />
      </Activity>
    );
    const data = posts(3);
    const mounted = mount(list('visible', data));
    idle();
    press(1);
    act(() => mounted.update(list('hidden', data)));
    idle();
    expect(running.size).toBe(0);
    act(() => mounted.update(list('hidden', [...data, { id: 'new', title: '' }])));
    idle();
    expect(running.size).toBe(0);
    act(() => mounted.update(list('visible', data)));
    idle();
    expect([running.size, said(1)]).toEqual([3, '1']);
  });

  it('runs a row only for what the list shows, not for a render React throws away', () => {
    const never = new Promise(() => {});
    const ran: string[] = [];
    const Watched = ({ word }: { word: string }) => {
      useEffect(() => {
        ran.push(word);
      }, [word]);
      return <Text>{word}</Text>;
    };
    const Waits = ({ word }: { word: string }) => {
      if (word === 'b') throw never;
      return null;
    };
    let say: (word: string) => void = () => {};
    const data = posts(2);
    const renderItem = (info: { extraData?: unknown }) => <Watched word={String(info.extraData)} />;
    const App = () => {
      const [word, setWord] = useState('a');
      say = setWord;
      return (
        <Suspense fallback={null}>
          <NativeRows data={data} extraData={word} renderItem={renderItem} />
          <Waits word={word} />
        </Suspense>
      );
    };
    mount(<App />);
    idle();
    act(() => startTransition(() => say('b')));
    idle();
    expect(ran).toEqual(['a', 'a']);
    expect(texts()).toEqual(['a', 'a']);
    act(() => say('c'));
    idle();
    expect(ran).toEqual(['a', 'a', 'c', 'c']);
    expect(texts()).toEqual(['c', 'c']);
  });

  it('lets a row tell the app something from an effect', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let told = 0;
    const Tells = ({ tell }: { tell: (next: (n: number) => number) => void }) => {
      useLayoutEffect(() => tell((n) => n + 1), [tell]);
      useEffect(() => tell((n) => n + 1), [tell]);
      return <Text>row</Text>;
    };
    const data = posts(2);
    const App = ({ look }: { look: number }) => {
      const [n, setN] = useState(0);
      told = n;
      const renderItem = useRef(() => <Tells tell={setN} />).current;
      return <NativeRows data={data} extraData={look} renderItem={renderItem} />;
    };
    const mounted = mount(<App look={0} />);
    idle();
    act(() => mounted.update(<App look={1} />));
    idle();
    expect(told).toBe(4);
    const said = error.mock.calls.map(([first]) => String(first));
    expect(said.filter((line) => !line.startsWith('react-test-renderer'))).toEqual([]);
    error.mockRestore();
  });

  it('scrolls to the row an effect of the app asks for when the list mounts', () => {
    const data = posts(300);
    type Handle = { scrollToIndex: (to: { index: number }) => Promise<void> };
    const App = () => {
      const list = useRef<Handle>(null);
      useLayoutEffect(() => {
        list.current?.scrollToIndex({ index: 40 });
      }, []);
      useEffect(() => {
        list.current?.scrollToIndex({ index: 50 });
      }, []);
      return <NativeRows listRef={list} data={data} renderItem={row} />;
    };
    mount(<App />);
    expect(scrolls).toEqual(['40 of 300', '50 of 300']);
  });

  it('scrolls to a new row that an effect of the app asks for with the data that brings it', () => {
    type Handle = { scrollToIndex: (to: { index: number }) => Promise<void> };
    const App = ({ data }: { data: Post[] }) => {
      const list = useRef<Handle>(null);
      useLayoutEffect(() => {
        list.current?.scrollToIndex({ index: data.length - 1 });
      }, [data]);
      return <NativeRows listRef={list} data={data} renderItem={row} />;
    };
    const mounted = mount(<App data={posts(3)} />);
    act(() => mounted.update(<App data={posts(4)} />));
    expect(scrolls).toEqual(['2 of 3', '3 of 4']);
  });

  describe('ItemSeparatorComponent', () => {
    const Line = ({ leadingItem, trailingItem, highlighted }: SeparatorProps<Post>) => (
      <Text>{`${leadingItem.id}-${trailingItem?.id}${highlighted ? ' lit' : ''}`}</Text>
    );
    const parts = (index: number) => {
      const { type, style, children } = tree(index) as CellNode;
      if (type === 'text') return [tree(index)?.text];
      return [
        ...(style === undefined ? [] : [style]),
        ...(children as CellNode[]).map((c) => c.text),
      ];
    };
    const all = () => given.data.map((_, index) => parts(index));

    it('draws the separator in the cell of every row but the last', () => {
      let drawn = 0;
      const Counted = ({ item }: { item: Post }) => {
        drawn++;
        return <Text>{item.title}</Text>;
      };
      const renderItem = ({ item }: { item: Post }) => <Counted item={item} />;
      const list = (data: Post[]) => (
        <NativeRows data={data} renderItem={renderItem} ItemSeparatorComponent={Line} />
      );
      const data = posts(3);
      const mounted = mount(list(data.slice(0, 2)));
      expect(all()).toEqual([['Post 0', 'p0-p1'], ['Post 1']]);
      act(() => mounted.update(list(data)));
      expect(all()).toEqual([['Post 0', 'p0-p1'], ['Post 1', 'p1-p2'], ['Post 2']]);
      expect(drawn).toBe(3);
      act(() => mounted.update(list([data[0] as Post, { id: 'new', title: 'New' }])));
      expect(all()).toEqual([['Post 0', 'p0-new'], ['New']]);
    });

    it('puts it before the row in an inverted list, and beside it in a horizontal one', () => {
      const list = (props: object) => (
        <NativeRows data={posts(2)} renderItem={row} ItemSeparatorComponent={Line} {...props} />
      );
      const mounted = mount(list({ inverted: true }));
      expect(all()).toEqual([['p0-p1', 'Post 0'], ['Post 1']]);
      act(() => mounted.update(list({ horizontal: true })));
      const beside = { flexDirection: 'row', alignSelf: 'flex-start' };
      expect(all()).toEqual([
        [beside, 'Post 0', 'p0-p1'],
        [beside, 'Post 1'],
      ]);
      act(() => mounted.update(list({ ItemSeparatorComponent: undefined })));
      expect(all()).toEqual([['Post 0'], ['Post 1']]);
    });

    it('draws none after the last row of a grid', () => {
      mount(
        <NativeRows
          data={posts(5)}
          numColumns={2}
          renderItem={row}
          ItemSeparatorComponent={Line}
        />,
      );
      expect(all().map((one) => one.length)).toEqual([2, 2, 2, 2, 1]);
    });

    it('lets a row light up the separators around it', () => {
      const reach: Separators[] = [];
      const renderItem = ({ index, separators }: { index: number; separators: Separators }) => {
        reach[index] = separators;
        return <Text>{index}</Text>;
      };
      mount(<NativeRows data={posts(4)} renderItem={renderItem} ItemSeparatorComponent={Line} />);
      idle();
      act(() => reach[1]?.highlight());
      idle();
      expect(all()).toEqual([['0', 'p0-p1 lit'], ['1', 'p1-p2 lit'], ['2', 'p2-p3'], ['3']]);
      act(() => reach[1]?.unhighlight());
      idle();
      expect(all()[0]).toEqual(['0', 'p0-p1']);
    });

    it('drops a cell React no longer runs when the row after it is another one', () => {
      const data = posts(500);
      const list = (rows: Post[]) => (
        <NativeRows data={rows} renderItem={row} ItemSeparatorComponent={Line} />
      );
      const mounted = mount(list(data));
      view = { start: 0, end: 8 };
      idle();
      scroll(300);
      const edited = data.map((post) => (post.id === 'p3' ? { ...post, id: 'n3' } : post));
      act(() => mounted.update(list([...edited, { id: 'end', title: 'End' }])));
      expect([1, 2, 3, 4].map((index) => types()[index])).toEqual([
        'native:default',
        'default',
        'default',
        'native:default',
      ]);
    });

    it('drops the cells of the last line of a grid once another line follows', () => {
      const data = posts(500);
      const list = (rows: Post[]) => (
        <NativeRows data={rows} numColumns={2} renderItem={row} ItemSeparatorComponent={Line} />
      );
      const mounted = mount(list(data));
      view = { start: 0, end: 8 };
      idle();
      scroll(300);
      scroll(400);
      scroll(200);
      expect(parts(498)).toEqual(['Post 498']);
      act(() => mounted.update(list([...data, { id: 'end', title: 'End' }])));
      expect([types()[497], types()[498]]).toEqual(['native:default', 'default']);
    });

    it('leaves the separator of a row React draws to the list, with the items of the app', () => {
      const Opens = () => {
        const [open, setOpen] = useState(false);
        return (
          <Pressable onPress={() => setOpen(true)}>
            <Text ellipsizeMode={open ? 'head' : undefined} numberOfLines={1}>
              text
            </Text>
          </Pressable>
        );
      };
      mount(
        <NativeRows
          data={posts(2)}
          renderItem={() => <Opens />}
          ItemSeparatorComponent={Line as never}
        />,
      );
      press(0);
      idle();
      expect(types()).toEqual(['default', 'native:default']);
      const Separator = given.ItemSeparatorComponent as ComponentType<SeparatorProps<unknown>>;
      const [first, second] = given.data;
      const drawn = mount(
        <>
          {given.renderItem({ item: first as Row, index: 0 })}
          <Separator leadingItem={first} trailingItem={second} highlighted={false} />
        </>,
      );
      expect(drawn.root.findAllByType('RCTText' as never).map((one) => one.props.children)).toEqual(
        ['text', 'p0-p1'],
      );
    });
  });

  it('stops the rows of a list React rendered and never showed', () => {
    const running = new Set<object>();
    const Watched = () => {
      useEffect(() => {
        const token = {};
        running.add(token);
        return () => {
          running.delete(token);
        };
      }, []);
      return <Text>row</Text>;
    };
    const never = new Promise(() => {});
    const Waits = () => {
      throw never;
    };
    mount(
      <Suspense fallback={null}>
        <NativeRows data={posts(5)} renderItem={() => <Watched />} />
        <Waits />
      </Suspense>,
    );
    act(() => {
      vi.advanceTimersByTime(11_000);
    });
    expect(running.size).toBe(0);
  });

  it('draws the second of two rows with one key with React', () => {
    const twins = [
      { id: 'a', title: 'one' },
      { id: 'a', title: 'two' },
    ];
    mount(<NativeRows data={twins} renderItem={row} />);
    idle();
    expect(types()).toEqual(['native:default', 'default']);
  });

  it('keeps its rows alive in StrictMode', () => {
    const Count = () => {
      const [n, set] = useState(0);
      return (
        <Pressable onPress={() => set(n + 1)}>
          <Text>{n}</Text>
        </Pressable>
      );
    };
    const renderItem = () => <Count />;
    mount(
      <StrictMode>
        <NativeRows data={posts(2)} renderItem={renderItem} />
      </StrictMode>,
    );
    idle();
    press(1);
    idle();
    expect((tree(1)?.children?.[0] as CellNode | undefined)?.text).toBe('1');
  });

  it('stops the rows when the list goes', () => {
    const gone = vi.fn();
    const Watched = () => {
      useEffect(() => gone, []);
      return <Text>watched</Text>;
    };
    const mounted = mount(<NativeRows data={posts(2)} renderItem={() => <Watched />} />);
    idle();
    act(() => mounted.unmount());
    idle();
    expect(gone).toHaveBeenCalledTimes(2);
  });
});
