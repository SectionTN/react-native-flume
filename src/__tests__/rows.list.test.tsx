import {
  type ComponentType,
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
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
  partOver: (part: unknown) => ComponentType<{ item: Row; index: number }>;
};
let given: Given;
const NativeRows = nativeRows(((props: Given) => {
  given = props;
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
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

describe('nativeRows', () => {
  const row = ({ item }: { item: Post }): ReactNode => <Text>{item.title}</Text>;

  it('gives native a tree for the rows of the first screen, and for the others when idle', () => {
    mount(<NativeRows data={posts(300)} renderItem={row} />);
    expect(types().filter((type) => type === 'native:default')).toHaveLength(14);
    expect(given.nativeItem(given.data[0] as Row)).toEqual({
      type: 'text',
      text: 'Post 0',
      style: {},
    });
    act(() => {
      vi.runAllTimers();
    });
    expect(new Set(types())).toEqual(new Set(['native:default']));
    expect(given.nativeItem(given.data[299] as Row)).toMatchObject({ text: 'Post 299' });
  });

  it('follows a context, and sends a tree again only when it differs', () => {
    const Ink = createContext('black');
    const Title = ({ children }: { children: ReactNode }) => (
      <Text style={{ color: useContext(Ink) }}>{children}</Text>
    );
    const data = posts(2);
    const renderItem = ({ item }: { item: Post }) =>
      item.id === 'p0' ? <Title>{item.title}</Title> : row({ item });
    const list = (ink: string) => (
      <Ink.Provider value={ink}>
        <NativeRows data={data} renderItem={renderItem} />
      </Ink.Provider>
    );
    const tree = mount(list('black'));
    const before = given.data.map(given.nativeItem);
    act(() => tree.update(list('white')));
    const after = given.data.map(given.nativeItem);
    expect(after[0]).toMatchObject({ style: { color: 'white' } });
    expect(after[1]).toBe(before[1]);
  });

  it('keeps a row with React until the size of its part is known, then draws the part in it', () => {
    const Like = () => {
      const [likes] = useState(3);
      return <Text>{likes}</Text>;
    };
    const renderItem = ({ item }: { item: Post }) => (
      <View>
        <Text>{item.title}</Text>
        <Like />
      </View>
    );
    const tree = mount(<NativeRows data={posts(40)} renderItem={renderItem} />);
    expect(new Set(types())).toEqual(new Set(['default']));
    const measured = tree.root.find((node) => String(node.type) === 'View' && node.props.onLayout);
    act(() => measured.props.onLayout({ nativeEvent: { layout: { width: 40, height: 20 } } }));
    act(() => {
      vi.runAllTimers();
    });
    // The rows in view keep React and with it their state.
    expect(types()[0]).toBe('default');
    expect(types()[39]).toBe('native:default');
    const last = given.data[39] as Row;
    const part = given.nativeItem(last)?.children?.[1] as CellNode;
    expect(part).toMatchObject({ type: 'react', style: { width: 40, height: 20 } });
    const Part = given.partOver(partComponent(part.part as number));
    const drawn = mount(<Part item={last} index={39} />);
    expect(drawn.root.findByType(Like)).toBeDefined();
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
