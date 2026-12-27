import { createRequire } from 'node:module';
import type { ComponentType, ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The mock is a file of the app's Jest, which gives it its own react-native.
const load = createRequire(import.meta.url);
const Module = load('node:module') as { _load: (...args: unknown[]) => unknown };
const original = Module._load;
Module._load = (request, ...rest) =>
  request === 'react-native'
    ? Object.fromEntries(
        ['Image', 'Pressable', 'RefreshControl', 'ScrollView', 'Text', 'View'].map((name) => [
          name,
          name,
        ]),
      )
    : original(request, ...rest);
const { cell, Flume } = load('../../jest/mock.js') as {
  cell: typeof import('../cell').cell;
  Flume: ComponentType<Record<string, unknown>>;
};
Module._load = original;

const mount = (element: ReactElement) => {
  let mounted: ReactTestRenderer | undefined;
  act(() => {
    mounted = create(element);
  });
  return (mounted as ReactTestRenderer).root;
};

it('gives a test what a cell says and takes, apart from its style', () => {
  const onPress = vi.fn();
  const renderCell = () =>
    cell.view({}, [
      cell.pressable({
        id: 'done',
        padding: 8,
        hitSlop: 10,
        testID: 'done',
        accessibilityRole: 'checkbox',
        accessibilityState: { checked: true },
      }),
      cell.pressable({ id: 'plain' }),
      cell.text('12', { fontSize: 14 }, { accessibilityLabel: '12 likes' }),
    ]);
  const root = mount(<Flume data={[{ id: 'a' }]} onPress={onPress} renderCell={renderCell} />);
  const box = root.findByProps({ testID: 'done' });
  expect(box.props).toMatchObject({
    accessibilityRole: 'checkbox',
    accessibilityState: { checked: true },
    hitSlop: 10,
    style: { padding: 8 },
  });
  act(() => box.props.onPress());
  expect(onPress).toHaveBeenCalledWith(expect.objectContaining({ id: 'done', index: 0 }));
  expect(root.findAllByProps({ accessibilityRole: 'button' })).toHaveLength(1);
  expect(root.findByProps({ accessibilityLabel: '12 likes' }).children).toEqual(['12']);
});

it('draws a text made of pieces as texts inside a text', () => {
  const renderCell = () =>
    cell.text([cell.text('Ada', { fontWeight: '700' }), ' liked ', false, 'it'], { fontSize: 14 });
  const root = mount(<Flume data={[{ id: 'a' }]} renderCell={renderCell} />);
  const outer = root.find(
    (node) => node.type === ('Text' as never) && node.props.style?.fontSize === 14,
  );
  const [name, ...words] = outer.children;
  expect(words).toEqual([' liked ', 'it']);
  expect((name as typeof outer).props.style).toEqual({ fontWeight: '700' });
  expect((name as typeof outer).children).toEqual(['Ada']);
});

it('refuses an image inside a text, as native does', () => {
  const image = cell.image({ source: 'https://x.y/z.png' });
  const renderCell = () => cell.text(['a', image as never]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(() => mount(<Flume data={[{ id: 'a' }]} renderCell={renderCell} />)).toThrow(
    'a text can only hold words and other texts',
  );
});
