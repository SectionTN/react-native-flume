import {
  type ComponentType,
  createElement,
  createRef,
  type ReactNode,
  useImperativeHandle,
} from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SectionListProps, SectionListRef } from '../SectionList';
import type { CellInfo } from '../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const platform = vi.hoisted(() => ({ OS: 'ios' }));
vi.mock('react-native', () => ({ Platform: platform, View: 'View' }));
vi.mock('../store', () => ({ isDev: true }));

type ListProps = Record<string, unknown> & {
  data: readonly unknown[];
  renderItem: (info: CellInfo<unknown>) => ReactNode;
  keyExtractor: (item: unknown) => string;
  getItemType: (item: unknown, index: number) => string;
};
const list = vi.hoisted(() => ({ props: undefined as unknown, methods: {} as object }));

// Draws every row the way Flume does, one view a row, and keeps the props it got.
vi.mock('../Flume', () => ({
  Flume: function Flume(props: ListProps & { ref?: React.Ref<unknown> }) {
    list.props = props;
    useImperativeHandle(props.ref, () => list.methods);
    return props.data.map((item, index) =>
      createElement(
        'Row',
        { key: props.keyExtractor(item) },
        props.renderItem({
          item,
          index,
          target: 'Cell',
          separators: { highlight() {}, unhighlight() {}, updateProps() {} },
          data: props.data,
          type: props.getItemType(item, index),
        }),
      ),
    );
  },
}));

type Item = { id: string };
type Section = { title: string; data: Item[] };
type Props = SectionListProps<Item, Section>;

const items = (...ids: string[]): Item[] => ids.map((id) => ({ id }));
const sections = [
  { key: 'a', title: 'A', data: items('1', '2') },
  { key: 'b', title: 'B', data: items('3') },
];
const given = () => list.props as ListProps;

async function mount(props: Partial<Props>, ref?: React.Ref<SectionListRef>) {
  const { SectionList } = await import('../SectionList');
  const element = (more: Partial<Props>) =>
    createElement(SectionList<Item, Section>, {
      ref,
      sections,
      renderItem: ({ item }) => createElement('Item', { id: item.id }),
      ...props,
      ...more,
    });
  let tree: ReactTestRenderer | undefined;
  act(() => {
    tree = create(element({}));
  });
  const mounted = tree as ReactTestRenderer;
  return {
    tree: mounted,
    update: (more: Partial<Props>) => act(() => mounted.update(element(more))),
  };
}

// Each row as the tags in it, in drawing order.
function drawn(tree: ReactTestRenderer): string[] {
  const tag = (node: unknown): string[] => {
    if (node === null || typeof node !== 'object') return [];
    const { type, props, children } = node as {
      type: string;
      props: { id?: string };
      children: unknown[] | null;
    };
    const inner = (children ?? []).flatMap(tag);
    return type === 'View'
      ? inner
      : [props.id === undefined ? type : `${type} ${props.id}`, ...inner];
  };
  const rows = tree.toJSON();
  return (Array.isArray(rows) ? rows : [rows]).map((row) =>
    ((row as { children: unknown[] | null } | null)?.children ?? []).flatMap(tag).join(' | '),
  );
}

const header = ({ section }: { section: Section }) =>
  createElement('Header', { id: section.title });
const footer = ({ section }: { section: Section }) =>
  createElement('Footer', { id: section.title });
const Line = (props: object) => createElement('Line', { sent: props } as object);
const Edge = (props: object) => createElement('Edge', { sent: props } as object);
const sentTo = (tree: ReactTestRenderer, type: string) =>
  tree.root
    .findAll((node) => String(node.type) === type)
    .map((node) => node.props.sent as Record<string, unknown>);

beforeEach(() => {
  platform.OS = 'ios';
  list.methods = {};
  vi.resetModules();
  vi.restoreAllMocks();
});

describe('SectionList rows', () => {
  it('draws headers, items and footers with their section', async () => {
    const { tree } = await mount({ renderSectionHeader: header, renderSectionFooter: footer });
    expect(drawn(tree)).toEqual([
      'Header A',
      'Item 1',
      'Item 2',
      'Footer A',
      'Header B',
      'Item 3',
      'Footer B',
    ]);
  });

  it('gives renderItem the item, its index in the section and the section', async () => {
    const renderItem = vi.fn((_info: { item: Item; index: number; section: Section }) => null);
    await mount({ renderItem, renderSectionHeader: header });
    expect(
      renderItem.mock.calls.map(([info]) => [info.item.id, info.index, info.section.title]),
    ).toEqual([
      ['1', 0, 'A'],
      ['2', 1, 'A'],
      ['3', 0, 'B'],
    ]);
  });

  it('gives renderItem the other fields of a Flume cell', async () => {
    const renderItem = vi.fn((_info: object) => null);
    await mount({ renderItem, getItemType: (item) => (item.id === '1' ? 7 : undefined) });
    const fields = renderItem.mock.calls.map(([info]) => info);
    expect(fields[0]).toMatchObject({ type: '7', target: 'Cell', data: sections[0]?.data });
    expect(fields[1]).toMatchObject({ type: 'default' });
  });

  it("prefers a section's own renderItem", async () => {
    const own = {
      ...sections[1],
      renderItem: () => createElement('Own'),
    } as Props['sections'][number];
    const { tree } = await mount({ sections: [sections[0] as never, own] });
    expect(drawn(tree)).toEqual(['Item 1', 'Item 2', 'Own']);
  });

  it('gives headers, footers and item types a type of their own', async () => {
    await mount({
      renderSectionHeader: header,
      renderSectionFooter: footer,
      getItemType: (item) => (item.id === '2' ? 'header' : undefined),
    });
    const { data, getItemType } = given();
    const types = data.map((row, index) => getItemType(row, index));
    expect(new Set(types).size).toBe(4);
    expect(types[1]).toBe(types[5]);
    expect(types[2]).not.toBe(types[0]);
  });

  it('keeps the data when it renders again with the same sections', async () => {
    const { update } = await mount({ renderSectionHeader: header });
    const { data } = given();
    update({ sections: [...sections], keyExtractor: (item) => item.id });
    expect(given().data).toBe(data);
  });

  it('shows the empty component only without sections', async () => {
    const { update } = await mount({
      sections: [{ title: 'A', data: [] }],
      ListEmptyComponent: Line,
    });
    expect(given().ListEmptyComponent).toBeUndefined();
    update({ sections: [] });
    expect(given().ListEmptyComponent).toBe(Line);
  });

  it('never hands getItemLayout or the section props to the list', async () => {
    const getItemLayout = vi.fn();
    await mount({
      getItemLayout,
      renderSectionHeader: header,
      SectionSeparatorComponent: Edge,
      stickySectionHeadersEnabled: true,
      legacyImplementation: false,
      testID: 'list',
    });
    expect(getItemLayout).not.toHaveBeenCalled();
    const own = ['sections', 'renderSectionHeader', 'stickySectionHeadersEnabled', 'getItemLayout'];
    own.push('SectionSeparatorComponent', 'legacyImplementation');
    expect(Object.keys(given()).filter((name) => own.includes(name))).toEqual([]);
    expect(given().testID).toBe('list');
  });
});

describe('SectionList headers', () => {
  it('pins them by default on iOS only', async () => {
    await mount({ renderSectionHeader: header });
    expect(given().stickyHeaderIndices).toEqual([0, 3]);
    vi.resetModules();
    platform.OS = 'android';
    await mount({ renderSectionHeader: header });
    expect(given().stickyHeaderIndices).toBeUndefined();
    await mount({ renderSectionHeader: header, stickySectionHeadersEnabled: true });
    expect(given().stickyHeaderIndices).toEqual([0, 3]);
  });

  it('pins nothing without a header renderer', async () => {
    await mount({ stickySectionHeadersEnabled: true });
    expect(given().stickyHeaderIndices ?? []).toEqual([]);
  });

  it("opens at React Native's index, which counts a header and a footer for every section", async () => {
    await mount({ initialScrollIndex: 5 });
    expect(given().initialScrollIndex).toBe(2);
    await mount({ initialScrollIndex: 5, renderSectionHeader: header });
    expect(given().initialScrollIndex).toBe(4);
    // Past the last row is past the data, which opens at the end.
    await mount({ initialScrollIndex: 99 });
    expect(given().initialScrollIndex).toBe(3);
  });
});

describe('SectionList separators', () => {
  it('draws the item separator between the items of a section only', async () => {
    const { tree } = await mount({ renderSectionHeader: header, ItemSeparatorComponent: Line });
    expect(drawn(tree)).toEqual(['Header A', 'Item 1 | Line', 'Item 2', 'Header B', 'Item 3']);
  });

  it('draws the section separator before the first and after the last item', async () => {
    const { tree } = await mount({ ItemSeparatorComponent: Line, SectionSeparatorComponent: Edge });
    expect(drawn(tree)).toEqual(['Edge | Item 1 | Line', 'Item 2 | Edge', 'Edge | Item 3 | Edge']);
  });

  it('swaps them around an item in an inverted list', async () => {
    const { tree } = await mount({
      inverted: true,
      ItemSeparatorComponent: Line,
      SectionSeparatorComponent: Edge,
    });
    expect(drawn(tree)).toEqual(['Line | Item 1 | Edge', 'Edge | Item 2', 'Edge | Item 3 | Edge']);
  });

  it('puts them beside the item in a horizontal list', async () => {
    const { tree } = await mount({ horizontal: true, ItemSeparatorComponent: Line });
    const beside = tree.root.findAll((node) => String(node.type) === 'View');
    expect(beside[0]?.props.style).toEqual({ flexDirection: 'row', alignSelf: 'flex-start' });
    const plain = await mount({ horizontal: true });
    expect(plain.tree.root.findAll((node) => String(node.type) === 'View')).toEqual([]);
  });

  it("prefers a section's own item separator and takes elements", async () => {
    const own = { ...sections[0], ItemSeparatorComponent: Edge } as Props['sections'][number];
    const { tree } = await mount({
      sections: [own, { title: 'C', data: items('4', '5') }],
      ItemSeparatorComponent: createElement('Element'),
    });
    expect(drawn(tree)).toEqual(['Item 1 | Edge', 'Item 2', 'Item 4 | Element', 'Item 5']);
  });

  it("gives them React Native's props", async () => {
    const { tree } = await mount({ ItemSeparatorComponent: Line, SectionSeparatorComponent: Edge });
    const [a, b] = sections;
    expect(sentTo(tree, 'Line')[0]).toEqual({
      highlighted: false,
      leadingItem: { id: '1' },
      trailingItem: { id: '2' },
      section: a,
      leadingSection: undefined,
      trailingSection: b,
    });
    expect(sentTo(tree, 'Edge')[0]).toMatchObject({
      leadingItem: undefined,
      trailingItem: { id: '1' },
    });
    expect(sentTo(tree, 'Edge')[2]).toMatchObject({ section: b, leadingSection: a });
    expect(sentTo(tree, 'Edge')[1]).toMatchObject({
      leadingItem: { id: '2' },
      trailingItem: undefined,
    });
  });

  it('highlights the separators on both sides of an item', async () => {
    const press: Record<string, CellInfo<Item>['separators']> = {};
    const { tree } = await mount({
      ItemSeparatorComponent: Line,
      SectionSeparatorComponent: Edge,
      renderItem: ({ item, separators }) => {
        press[item.id] = separators;
        return null;
      },
    });
    const lit = (type: string) => sentTo(tree, type).map((props) => props.highlighted);
    act(() => press['1']?.highlight());
    expect([lit('Edge'), lit('Line')]).toEqual([[true, false, false, false], [true]]);
    act(() => press['1']?.unhighlight());
    act(() => press['2']?.highlight());
    expect([lit('Edge'), lit('Line')]).toEqual([[false, true, false, false], [true]]);
    act(() => press['2']?.unhighlight());
    // The row before the first item of a section belongs to another section.
    act(() => press['3']?.highlight());
    expect([lit('Edge'), lit('Line')]).toEqual([[false, false, true, true], [false]]);
  });

  it('sends updateProps to the separator on the named side', async () => {
    const press: Record<string, CellInfo<Item>['separators']> = {};
    const { tree } = await mount({
      ItemSeparatorComponent: Line,
      SectionSeparatorComponent: Edge,
      renderItem: ({ item, separators }) => {
        press[item.id] = separators;
        return null;
      },
    });
    act(() => press['1']?.updateProps('leading', { tint: 'red' }));
    act(() => press['2']?.updateProps('leading', { tint: 'blue' }));
    act(() => press['2']?.updateProps('trailing', { tint: 'green' }));
    expect(sentTo(tree, 'Edge').map((props) => props.tint)).toEqual([
      'red',
      'green',
      undefined,
      undefined,
    ]);
    expect(sentTo(tree, 'Line').map((props) => props.tint)).toEqual(['blue']);
  });
});

describe('SectionList viewability', () => {
  it("names each item's section, its index there and its own key", async () => {
    const onViewableItemsChanged = vi.fn();
    await mount({
      renderSectionHeader: header,
      sections: [sections[0] as never, { ...sections[1], keyExtractor: () => 'sections' } as never],
      keyExtractor: (item) => `own-${item.id}`,
      onViewableItemsChanged,
    });
    const { data } = given();
    const token = (index: number) => ({
      item: data[index],
      key: given().keyExtractor(data[index]),
      index,
      isViewable: true,
      timestamp: 1500,
    });
    const send = given().onViewableItemsChanged as (info: object) => void;
    send({ viewableItems: [token(0), token(2)], changed: [token(4)] });
    expect(onViewableItemsChanged).toHaveBeenCalledWith({
      viewableItems: [
        {
          item: sections[0],
          section: sections[0],
          index: null,
          key: 'a:header',
          isViewable: true,
          timestamp: 1500,
        },
        {
          item: { id: '2' },
          section: sections[0],
          index: 1,
          key: 'own-2',
          isViewable: true,
          timestamp: 1500,
        },
      ],
      changed: [
        {
          item: { id: '3' },
          section: expect.objectContaining({ title: 'B' }),
          index: 0,
          key: 'sections',
          isViewable: true,
          timestamp: 1500,
        },
      ],
    });
  });

  it('names them in every callback of the pairs too', async () => {
    const onViewableItemsChanged = vi.fn();
    const viewabilityConfig = { itemVisiblePercentThreshold: 50 };
    await mount({
      viewabilityConfigCallbackPairs: [
        { viewabilityConfig, onViewableItemsChanged },
        { viewabilityConfig, onViewableItemsChanged: null },
      ],
    });
    const { data } = given();
    const pairs = given().viewabilityConfigCallbackPairs as {
      viewabilityConfig: object;
      onViewableItemsChanged?: (info: object) => void;
    }[];
    expect(pairs.map((pair) => pair.viewabilityConfig)).toEqual([
      viewabilityConfig,
      viewabilityConfig,
    ]);
    expect(pairs[1]?.onViewableItemsChanged).toBeUndefined();
    const token = { item: data[0], key: 'a:1', index: 0, isViewable: true };
    pairs[0]?.onViewableItemsChanged?.({ viewableItems: [token], changed: [] });
    expect(onViewableItemsChanged).toHaveBeenCalledWith({
      viewableItems: [expect.objectContaining({ section: sections[0], index: 0 })],
      changed: [],
    });
  });
});

describe('SectionList ref', () => {
  it('has every method that takes no index and no item', async () => {
    const names = [
      'scrollToOffset',
      'scrollToEnd',
      'scrollToTop',
      'setNativeProps',
      'recordInteraction',
      'cancelScroll',
    ];
    names.push('flashScrollIndicators', 'getScrollResponder', 'getNativeScrollRef');
    names.push('getScrollableNode', 'getAnimatableRef');
    list.methods = Object.fromEntries(
      [...names, 'scrollToIndex'].map((name) => [name, (given: unknown) => [name, given]]),
    );
    const ref = createRef<SectionListRef>();
    await mount({}, ref);
    const handle = ref.current as unknown as Record<string, (given: object) => unknown>;
    const params = {};
    expect(names.map((name) => handle[name]?.(params))).toEqual(
      names.map((name) => [name, params]),
    );
    expect(handle).not.toHaveProperty('scrollToIndex');
    Object.assign(list.methods, { getNativeScrollRef: () => ({ __nativeTag: 42 }) });
    expect(handle.__nativeTag).toBe(42);
  });
});

describe('SectionList scrollToLocation', () => {
  type Sent = { at: (fresh: boolean) => number };
  async function locate(props: Partial<Props>, params: object) {
    const scrollToIndex = vi.fn((_params: Sent) => Promise.resolve());
    list.methods = { scrollToIndex };
    const ref = createRef<SectionListRef>();
    await mount(props, ref);
    await ref.current?.scrollToLocation(params as never);
    const sent = scrollToIndex.mock.calls[0]?.[0];
    return { ...sent, index: sent?.at(true) };
  }

  it('counts the header as item 0 and lands items under the pinned header', async () => {
    const props = { renderSectionHeader: header };
    const item = await locate(props, {
      sectionIndex: 1,
      itemIndex: 1,
      viewOffset: 4,
      animated: false,
    });
    expect(item).toMatchObject({ index: 4, belowHeader: true, viewOffset: 4, animated: false });
    expect(await locate(props, { sectionIndex: 1, itemIndex: 1, animated: null })).toMatchObject({
      animated: true,
    });
    expect(await locate(props, { sectionIndex: 1, itemIndex: 0 })).toMatchObject({
      index: 3,
      belowHeader: false,
    });
  });

  it('finds items without a header renderer', async () => {
    expect(await locate({}, { sectionIndex: 0, itemIndex: 2 })).toMatchObject({ index: 1 });
  });

  it('goes past the data for a place that is not there yet, and names it', async () => {
    expect(await locate({}, { sectionIndex: 7, itemIndex: 0 })).toMatchObject({
      index: 3,
      place: 'section 7, item 0',
    });
  });
});

describe('SectionList with values a condition left out', () => {
  // React Native reads these as absent, so code such as open && renderHeader works there.
  it('takes false for every renderer, separator and handler', async () => {
    const no = false as never;
    const { tree } = await mount({
      sections: [{ ...sections[0], renderItem: no, ItemSeparatorComponent: no, keyExtractor: no }],
      renderSectionHeader: no,
      renderSectionFooter: no,
      ItemSeparatorComponent: no,
      SectionSeparatorComponent: no,
      CellRendererComponent: no,
      keyExtractor: no,
      getItemType: no,
      onViewableItemsChanged: no,
      ListEmptyComponent: no,
    } as Partial<Props>);
    expect(drawn(tree)).toEqual(['Item 1', 'Item 2']);
    expect(given().onViewableItemsChanged).toBeUndefined();
    expect(given().CellRendererComponent).toBeUndefined();
    expect(given().stickyHeaderIndices ?? []).toEqual([]);
  });
});

describe('SectionList cell renderer', () => {
  it('gets the item, or the section for a header and a footer', async () => {
    const Cell = vi.fn((_props: { item: unknown }) => null);
    await mount({ renderSectionHeader: header, CellRendererComponent: Cell as never });
    const Wrapper = given().CellRendererComponent as ComponentType<Record<string, unknown>>;
    act(() => {
      create(
        createElement(
          'List',
          null,
          given()
            .data.slice(0, 2)
            .map((item, index) =>
              createElement(Wrapper, { key: index, item, index, cellKey: 'k' }),
            ),
        ),
      );
    });
    expect(Cell.mock.calls.map(([props]) => props.item)).toEqual([sections[0], { id: '1' }]);
  });
});
