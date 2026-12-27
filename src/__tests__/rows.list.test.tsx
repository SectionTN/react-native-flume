import {
  type ComponentType,
  createContext,
  type ReactElement,
  type ReactNode,
  type Ref,
  StrictMode,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CellNode } from '../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flatten = (style: unknown): object =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : ((style || {}) as object);
// As React Native's components reach a renderer: views by their native names, a press through onClick.
vi.mock('react-native', async () => {
  const { createElement, useRef: ref } = await import('react');
  // Every prop of the real one, most of them empty.
  const Pressable = ({
    onPress,
    onLongPress: _long,
    disabled,
    style,
    ...rest
  }: Record<string, unknown>) => {
    const latest = ref(onPress);
    latest.current = onPress;
    const nothing = undefined;
    return createElement('RCTView', {
      ...rest,
      style: typeof style === 'function' ? style({ pressed: false }) : style,
      accessible: true,
      accessibilityViewIsModal: nothing,
      accessibilityLiveRegion: nothing,
      accessibilityState: {
        busy: nothing,
        checked: nothing,
        disabled,
        expanded: nothing,
        selected: nothing,
      },
      accessibilityValue: { max: nothing, min: nothing, now: nothing, text: nothing },
      focusable: true,
      collapsable: false,
      onClick: () => (latest.current as (() => void) | undefined)?.(),
      onResponderGrant() {},
    });
  };
  return {
    Image: 'RCTImageView',
    Pressable,
    processColor: (color: unknown) => `processed ${color}`,
    StyleSheet: { flatten },
    Text: 'RCTText',
    TouchableHighlight: () => null,
    TouchableOpacity: ({ activeOpacity: _faded, ...rest }: Record<string, unknown>) =>
      createElement(Pressable, rest),
    View: 'RCTView',
  };
});
vi.mock('../store', () => ({ isDev: false }));

const { Image, Pressable, Text, TouchableOpacity, View } = await import('react-native');
const { canRunRows, nativeRows } = await import('../rows/NativeRows');
canRunRows();

type Post = { id: string; title: string };
type Row = { key: string; item: Post; index: number };
type Given = {
  data: Row[];
  getItemType: (row: Row) => string;
  nativeItem: (row: Row) => CellNode | undefined;
  renderItem: (info: { item: Row; index: number }) => ReactNode;
  onPress: (info: { item: Row; index: number; id?: string }) => void;
  onLongPress: (info: { item: Row; index: number; id?: string }) => void;
  ref: Ref<unknown>;
  onFirstVisibleItemChanged: (info: { index: number; item: Row; key: string }) => void;
};
let given: Given;
let renders = 0;
// The rows in view, as the list's ref tells them.
let view = { start: -1, end: -1 };
const NativeRows = nativeRows(((props: Given) => {
  given = props;
  renders++;
  useImperativeHandle(props.ref, () => ({ getState: () => view }));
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
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

describe('nativeRows', () => {
  const row = ({ item }: { item: Post }): ReactNode => <Text>{item.title}</Text>;

  it('has the rows of the first screen before native sees the list, and the ones around it when idle', () => {
    renders = 0;
    mount(<NativeRows data={posts(500)} renderItem={row} />);
    expect(renders).toBe(1);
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
    act(() => given.onPress({ item: given.data[1] as Row, index: 1, id: '0' }));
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
    act(() => given.onPress({ item: given.data[2] as Row, index: 2, id: '0' }));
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
      p0: <Text style={{ transform: [] } as object}>turned</Text>,
      p1: <Image source={{ uri: 'assets_logo' }} />,
      p2: <View onLayout={() => {}} />,
      p3: <Broken />,
      p4: (
        <Text>
          one <Text style={{ fontWeight: '700' }}>two</Text>
        </Text>
      ),
      p6: <Pressable disabled onPress={() => {}} />,
      p7: <View accessibilityState={{ selected: true }} />,
      p5: <Image source={[{ uri: 'https://a.b/c.png' }] as never} style={{ width: 4 }} />,
    };
    mount(<NativeRows data={posts(8)} renderItem={({ item }: { item: Post }) => rows[item.id]} />);
    idle();
    expect(types()).toEqual([
      ...new Array(5).fill('default'),
      'native:default',
      'default',
      'default',
    ]);
    expect(tree(5)).toEqual({ type: 'image', source: 'https://a.b/c.png', style: { width: 4 } });
  });

  it('keeps the state of a row that opens something a cell cannot show', () => {
    const Input = 'AndroidTextInput' as unknown as ComponentType<object>;
    const Reply = () => {
      const [open, setOpen] = useState(false);
      return (
        <Pressable onPress={() => setOpen(true)}>
          {open ? <Input {...{ onChange() {} }} /> : <Text>Reply</Text>}
        </Pressable>
      );
    };
    const renderItem = () => <Reply />;
    mount(<NativeRows data={posts(2)} renderItem={renderItem} />);
    act(() => given.onPress({ item: given.data[0] as Row, index: 0, id: '0' }));
    idle();
    expect(types()).toEqual(['default', 'native:default']);
    const shown = mount(given.renderItem({ item: given.data[0] as Row, index: 0 }) as ReactElement);
    expect(shown.root.findAllByType('AndroidTextInput' as never)).toHaveLength(1);
  });

  it('runs a row a cell cannot show only once, whatever the list renders later', () => {
    const effect = vi.fn();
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
    act(() => mounted.update(list()));
    expect(effect).toHaveBeenCalledTimes(1);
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
    act(() => given.onPress({ item: given.data[2] as Row, index: 2, id: '0' }));
    act(() => given.onLongPress({ item: given.data[1] as Row, index: 1, id: '0' }));
    expect(open).toHaveBeenCalledWith('new', 'p2');
    expect(hold).toHaveBeenCalledWith('new', 'p1');
  });

  it('keeps the look of a pressed row, and leaves one a cell cannot show to React', () => {
    const rows: Record<string, ReactNode> = {
      p0: <TouchableOpacity onPress={() => {}} />,
      p1: <TouchableOpacity activeOpacity={0.6} onPress={() => {}} />,
      p2: (
        <Pressable onPress={() => {}} style={({ pressed }) => ({ opacity: pressed ? 0.4 : 0.8 })} />
      ),
      p3: <Pressable onPress={() => {}} style={({ pressed }) => ({ width: pressed ? 4 : 8 })} />,
    };
    mount(<NativeRows data={posts(4)} renderItem={({ item }: { item: Post }) => rows[item.id]} />);
    const pressed = [0, 1, 2].map(
      (index) => (tree(index) as { pressedOpacity?: number }).pressedOpacity,
    );
    expect(pressed).toEqual([0.2, 0.6, 0.5]);
    expect(types()[3]).toBe('default');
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
    act(() => given.onPress({ item: given.data[1] as Row, index: 1, id: '0' }));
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
