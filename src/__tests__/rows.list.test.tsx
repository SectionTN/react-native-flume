import {
  type ComponentType,
  createContext,
  type ReactElement,
  type ReactNode,
  type Ref,
  StrictMode,
  useContext,
  useImperativeHandle,
  useState,
} from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CellNode } from '../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flatten = (style: unknown): object =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : ((style || {}) as object);
vi.mock('react-native', () => ({
  Image: 'Image',
  Pressable: 'Pressable',
  StyleSheet: { create: (styles: object) => styles, flatten },
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  View: 'View',
}));
vi.mock('../store', () => ({ isDev: false }));

const { Pressable, Text, View } = await import('react-native');
const { nativeRows } = await import('../rows/NativeRows');
const { partComponent } = await import('../parts');

type Post = { id: string; title: string };
type Row = { key: string; item: Post; built?: { tree: CellNode } };
type Given = {
  data: Row[];
  getItemType: (row: Row) => string;
  nativeItem: (row: Row) => CellNode | undefined;
  onPress: (info: { item: Row; id?: string }) => void;
  ref: Ref<unknown>;
  onFirstVisibleItemChanged: (info: { index: number; item: Row; key: string }) => void;
  partOver: (part: unknown) => ComponentType<{ item: Row; index: number }>;
};
let given: Given;
// The rows in view, as the list's ref tells them.
let view = { start: 0, end: 7 };
const NativeRows = nativeRows(((props: Given) => {
  given = props;
  useImperativeHandle(props.ref, () => ({ getState: () => view }));
  return null;
}) as never) as ComponentType<Record<string, unknown>>;

const posts = (count: number): Post[] =>
  Array.from({ length: count }, (_, i) => ({ id: `p${i}`, title: `Post ${i}` }));
const types = () => given.data.map((row) => given.getItemType(row));
const mount = (element: ReactElement) => {
  let tree: ReactTestRenderer | undefined;
  act(() => {
    tree = create(element);
  });
  return tree as ReactTestRenderer;
};

beforeEach(() => {
  view = { start: 0, end: 7 };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

// Answers the hidden samples of a component: their width comes from the view that fills the rest of a 4000 wide row.
const measure = (tree: ReactTestRenderer, ...sizes: [width: number, height: number][]) => {
  const views = tree.root.findAll((node) => String(node.type) === 'View' && node.props.onLayout);
  act(() => {
    for (const [at, view] of views.entries()) {
      const [width, height] = sizes[Math.floor(at / 2) % sizes.length] as [number, number];
      view.props.onLayout({ nativeEvent: { layout: { width: 4000 - width, height } } });
    }
  });
};
const idle = () =>
  act(() => {
    vi.runAllTimers();
  });
const all = (type: string) => expect(new Set(types())).toEqual(new Set([type]));

describe('nativeRows', () => {
  const row = ({ item }: { item: Post }): ReactNode => <Text>{item.title}</Text>;
  // A part with state of its own, another component in each test since sizes are kept for good.
  const partRow =
    (Part: ComponentType) =>
    ({ item }: { item: Post }) => (
      <View>
        <Text>{item.title}</Text>
        <Part />
      </View>
    );
  const partOf = () => () => {
    useState(0);
    return <Text>part</Text>;
  };

  it('gives native a tree for the rows of the first screen, and for the others when idle', () => {
    mount(<NativeRows data={posts(200)} renderItem={row} />);
    expect(types().filter((type) => type === 'native:default')).toHaveLength(14);
    expect(given.nativeItem(given.data[0] as Row)).toEqual({
      type: 'text',
      text: 'Post 0',
      style: {},
    });
    idle();
    all('native:default');
    expect(given.nativeItem(given.data[199] as Row)).toMatchObject({ text: 'Post 199' });
  });

  it('builds around the view only, and goes on when the list has moved', () => {
    mount(<NativeRows data={posts(5000)} renderItem={row} />);
    idle();
    expect(types()[290]).toBe('native:default');
    expect(types()[900]).toBe('default');
    view = { start: 800, end: 808 };
    act(() =>
      given.onFirstVisibleItemChanged({ index: 800, item: given.data[800] as Row, key: 'p800' }),
    );
    idle();
    expect(types()[900]).toBe('native:default');
  });

  it('never shows a row built for another context, and sends a tree again only when it differs', () => {
    const Ink = createContext('black');
    const Title = ({ children }: { children: ReactNode }) => (
      <Text style={{ color: useContext(Ink) }}>{children}</Text>
    );
    const data = posts(60);
    const renderItem = ({ item }: { item: Post }) =>
      item.id === 'p1' ? row({ item }) : <Title>{item.title}</Title>;
    const list = (ink: string) => (
      <Ink.Provider value={ink}>
        <NativeRows data={data} renderItem={renderItem} />
      </Ink.Provider>
    );
    const tree = mount(list('black'));
    idle();
    const before = given.data.map(given.nativeItem);
    act(() => tree.update(list('white')));
    const colors = given.data.map(
      (one) => (given.nativeItem(one)?.style as { color?: string } | undefined)?.color,
    );
    expect(colors[0]).toBe('white');
    expect(colors).not.toContain('black');
    expect(types()[59]).toBe('default');
    expect(given.nativeItem(given.data[1] as Row)).toBe(before[1]);
    idle();
    all('native:default');
  });

  it('draws a part once some of its component measured the same', () => {
    const Like = partOf();
    const tree = mount(<NativeRows data={posts(40)} renderItem={partRow(Like)} />);
    all('default');
    measure(tree, [40, 20]);
    idle();
    // The rows in view keep React, and with it their state.
    expect(types()[0]).toBe('default');
    const last = given.data[39] as Row;
    const part = given.nativeItem(last)?.children?.[1] as CellNode;
    expect(part).toMatchObject({ type: 'react', style: { width: 40, height: 20 } });
    const Part = given.partOver(partComponent(part.part as number));
    expect(mount(<Part item={last} index={39} />).root.findByType(Like)).toBeDefined();
  });

  it('leaves the rows of a component whose size differs, or that stretches, to React', () => {
    const differs = mount(<NativeRows data={posts(40)} renderItem={partRow(partOf())} />);
    measure(differs, [40, 20], [60, 20], [40, 20]);
    idle();
    all('default');
    const stretches = mount(<NativeRows data={posts(40)} renderItem={partRow(partOf())} />);
    measure(stretches, [2000, 20]);
    idle();
    all('default');
  });

  it('turns the first rows native when they are far away, and tells the app about the scroll', () => {
    // As the list answers before its first layout.
    view = { start: -1, end: -1 };
    const scrolled = vi.fn();
    const data = posts(60);
    const list = (
      <NativeRows data={data} renderItem={partRow(partOf())} onFirstVisibleItemChanged={scrolled} />
    );
    const tree = mount(list);
    measure(tree, [40, 20]);
    idle();
    const scroll = (start: number) => {
      view = { start, end: start + 8 };
      act(() =>
        given.onFirstVisibleItemChanged({
          index: start,
          item: given.data[start] as Row,
          key: `p${start}`,
        }),
      );
    };
    scroll(12);
    expect(types().slice(0, 14)).toEqual(new Array(14).fill('default'));
    scroll(45);
    expect(types()[0]).toBe('native:default');
    expect(scrolled).toHaveBeenLastCalledWith({ index: 45, item: data[45], key: 'p45' });
  });

  it('works the same in StrictMode, and with a renderItem that is new on every render', () => {
    const list = (title: string) => (
      <StrictMode>
        <NativeRows
          data={data}
          renderItem={({ item }: { item: Post }) => <Text>{title + item.title}</Text>}
        />
      </StrictMode>
    );
    const data = posts(40);
    const tree = mount(list('a '));
    idle();
    all('native:default');
    act(() => tree.update(list('b ')));
    idle();
    all('native:default');
    expect(given.nativeItem(given.data[39] as Row)).toMatchObject({ text: 'b Post 39' });
  });

  it('leaves a renderItem with state of its own to React', () => {
    const renderItem = ({ item }: { item: Post }) => {
      const [open] = useState(false);
      return <Text>{`${item.title} ${open}`}</Text>;
    };
    mount(<NativeRows data={posts(3)} renderItem={renderItem} />);
    expect(types()).toEqual(['default', 'default', 'default']);
  });

  it('asks for a render when a later row is the first to read a context', () => {
    const Ink = createContext('black');
    const Late = () => <Text style={{ color: useContext(Ink) }}>late</Text>;
    const renderItem = ({ item }: { item: Post }) => (item.id === 'p50' ? <Late /> : row({ item }));
    mount(
      <Ink.Provider value="blue">
        <NativeRows data={posts(60)} renderItem={renderItem} />
      </Ink.Provider>,
    );
    // Once up to the row that waits, and once more after the list has read the context.
    for (let i = 0; i < 2; i++) {
      act(() => {
        vi.runAllTimers();
      });
    }
    expect(given.nativeItem(given.data[50] as Row)).toMatchObject({ style: { color: 'blue' } });
    expect(new Set(types())).toEqual(new Set(['native:default']));
  });

  it('sends a press to the handler of the row it was in', () => {
    const open = vi.fn();
    const renderItem = ({ item }: { item: Post }) => (
      <Pressable onPress={() => open(item.id)}>
        <Text>{item.title}</Text>
      </Pressable>
    );
    mount(<NativeRows data={posts(3)} renderItem={renderItem} />);
    given.onPress({ item: given.data[2] as Row, id: '0' });
    expect(open).toHaveBeenCalledWith('p2');
  });
});
