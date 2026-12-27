import {
  Component,
  createContext,
  createElement,
  forwardRef,
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { describe, expect, it, vi } from 'vitest';

const flatten = (style: unknown): object =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : ((style || {}) as object);
vi.mock('react-native', () => {
  const host = (name: string) => Object.assign(() => null, { displayName: name });
  return {
    Image: host('Image'),
    Pressable: host('Pressable'),
    StyleSheet: { flatten },
    Text: host('Text'),
    TouchableOpacity: host('TouchableOpacity'),
    View: host('View'),
  };
});

const { Image, Pressable, Text, TouchableOpacity, View } = await import('react-native');
const { rowBuilder } = await import('../rows/build');

const Theme = createContext({ ink: 'black' });
const values = new Map<unknown, unknown>([[Theme, { ink: 'white' }]]);
const build = rowBuilder(
  (context) => values.get(context),
  (at) => ({ type: 'react', part: at }),
);
const rowOf = (element: ReactNode) => {
  const built = build(element);
  if (!('row' in built)) throw new Error(`a React row: ${built.why}`);
  return built.row;
};

function Like() {
  const [on] = useState(false);
  return <Text>{String(on)}</Text>;
}

describe('a row from its element', () => {
  it('runs components with contexts, memo, spread props and children', () => {
    const useTheme = () => useContext(Theme);
    const Box = ({
      gap,
      children,
      ...rest
    }: {
      gap: number;
      children: ReactNode;
      testID?: string;
    }) => (
      <View {...rest} style={[{ gap: gap * 4 }, { padding: 2 }]}>
        {children}
      </View>
    );
    const Title = memo(({ children }: { children: ReactNode }) => (
      <Text numberOfLines={1} style={{ color: useTheme().ink }}>
        {children}
      </Text>
    ));
    const Row = forwardRef(({ n }: { n: number }, _ref) => {
      const words = useMemo(() => `${n} likes`, [n]);
      const more = useCallback((text: string) => `${text}!`, []);
      return (
        <Box gap={2} testID="row">
          <Title>Post {n}</Title>
          {n > 5 && <Text>{more(words)}</Text>}
          {[1, 2].map((key) => (
            <Text key={key}>{key}</Text>
          ))}
        </Box>
      );
    });
    expect(rowOf(<Row n={7} />)).toEqual({
      tree: {
        type: 'view',
        testID: 'row',
        style: { gap: 8, padding: 2 },
        children: [
          { type: 'text', text: 'Post 7', style: { color: 'white', numberOfLines: 1 } },
          { type: 'text', text: '7 likes!', style: {} },
          { type: 'text', text: '1', style: {} },
          { type: 'text', text: '2', style: {} },
        ],
      },
      parts: [],
      presses: [],
    });
  });

  it('keeps what needs React as a part with its real element, inside the providers around it', () => {
    const onLike = vi.fn();
    const Link = () => <Text onPress={onLike}>tap</Text>;
    const Ask = ({ onPress }: { onPress: () => void }) => {
      useEffect(() => {});
      return <Text onPress={onPress}>ask</Text>;
    };
    const { tree, parts } = rowOf(
      <View>
        <Theme.Provider value={{ ink: 'red' }}>
          <Like />
        </Theme.Provider>
        <Ask onPress={onLike} />
        <Link />
      </View>,
    );
    expect(tree.children).toEqual([0, 1, 2].map((part) => ({ type: 'react', part })));
    expect(parts.map((part) => part.why)).toEqual([
      'Like: useState',
      'Ask: useEffect',
      'Link: onPress on Text',
    ]);
    expect(parts[0]?.element).toEqual(
      createElement(Theme.Provider, { value: { ink: 'red' } }, <Like />),
    );
    expect((parts[1]?.element.props as { onPress: unknown } | undefined)?.onPress).toBe(onLike);
  });

  it('numbers the presses, the one of the row itself too, and leaves out those of a part', () => {
    const [open, like, never] = [vi.fn(), vi.fn(), vi.fn()];
    const Menu = () => {
      useState(0);
      return <Pressable onPress={never} />;
    };
    const { tree, presses } = rowOf(
      <Pressable
        onPress={open}
        style={({ pressed }) => ({ padding: 4, opacity: pressed ? 0.5 : 1 })}
      >
        <Menu />
        <TouchableOpacity onPress={like} />
        <Pressable disabled onPress={never} />
      </Pressable>,
    );
    expect(tree).toMatchObject({
      type: 'pressable',
      id: '0',
      pressedOpacity: 0.5,
      style: { padding: 4, opacity: 1 },
    });
    expect(tree.children?.[1]).toMatchObject({ type: 'pressable', id: '1', pressedOpacity: 0.2 });
    expect(tree.children?.[2]).toMatchObject({ type: 'view' });
    expect(presses.map((press) => press.onPress)).toEqual([open, like]);
  });

  it('says why a whole row stays with React', () => {
    class Old extends Component {
      override render() {
        return null;
      }
    }
    const why = (element: ReactNode) => {
      const built = build(element);
      return 'why' in built ? built.why : 'a native row';
    };
    expect(why(<Like />)).toBe('Like: useState');
    expect(why(<View onLayout={() => {}} />)).toBe('onLayout on View');
    expect(why(<View style={{ transform: [] }} />)).toBe('the style transform');
    expect(why(<Image source={3} />)).toBe('an image from the bundle');
    expect(why(<Old />)).toBe('Old: it is not a function component');
    expect(why(<View>bare</View>)).toBe('a text outside of Text');
    expect(why(null)).toBe('a native row');
  });

  it('gives the hooks back to React when a component throws', () => {
    const Broken = () => {
      throw new Error('no data');
    };
    expect(
      rowOf(
        <View>
          <Broken />
        </View>,
      ).parts[0]?.why,
    ).toBe('Broken: it threw');
    // Outside of a row React answers again, with its own error for a hook outside of a component.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => useState(0)).toThrow();
    error.mockRestore();
  });
});
