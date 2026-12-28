import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SectionListProps } from '../SectionList';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-native-worklets', () => ({
  createSerializable: (value: unknown) => value,
  createWorkletRuntime: () => ({}),
  getUISchedulerHolder: () => ({}),
  runOnRuntimeSync: (_runtime: unknown, worklet: () => void) => worklet(),
}));
vi.mock('../specs/NativeFlume', () => ({ default: {} }));
vi.mock('../specs/FlumeViewNativeComponent', () => ({
  default: 'FlumeView',
  Commands: {},
}));
vi.mock('../specs/FlumeSlotViewNativeComponent', () => ({ default: 'FlumeSlotView' }));
vi.mock('react-native', () => ({
  Dimensions: { get: () => ({ width: 360, height: 800 }) },
  Keyboard: { addListener: () => ({ remove() {} }) },
  I18nManager: { isRTL: false },
  Image: { resolveAssetSource: () => null },
  PixelRatio: { getFontScale: () => 1 },
  Platform: { OS: 'ios' },
  View: 'View',
}));

type Item = { id: string; size?: string };
type Section = { key?: string; title?: string; onOpen?: () => void; data: Item[] };
type Props = SectionListProps<Item, Section>;
type Cell = (item: unknown) => unknown;

const measured: unknown[] = [];
const separated: unknown[] = [];
const setData = vi.fn((..._args: unknown[]) => [1]);
// The same as setData, for the rows it had.
const changeItems = (
  id: number,
  indices: number[],
  keys: string[],
  items: unknown[],
  ...rest: unknown[]
) => setData(id, keys, [], [], indices, items, true, ...rest);
const setCell = vi.fn();
const setCellKinds = vi.fn();
const setSeparatorCell = vi.fn();
const setStickyHeaderIndices = vi.fn();
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  measured.length = 0;
  separated.length = 0;
  const host: Record<string, unknown> = {
    createStore: () => 1,
    measureRows: (trees: unknown[], separators: unknown[] | null) => {
      measured.push(...trees);
      separated.push(...(separators ?? []));
      return trees.flatMap(() => [100, 20]);
    },
    setData,
    changeItems,
    setCell,
    setCellKinds,
    setSeparatorCell,
    setStickyHeaderIndices,
  };
  (globalThis as { __flume?: unknown }).__flume = new Proxy(host, {
    get: (known, name: string) => known[name] ?? (() => undefined),
  });
});

async function mount(props: Partial<Props>) {
  const { SectionList } = await import('../SectionList');
  const element = (more: Partial<Props>) =>
    createElement(SectionList<Item, Section>, {
      style: { height: 800 },
      sections: [],
      ...props,
      ...more,
    });
  let tree: ReactTestRenderer | undefined;
  act(() => {
    tree = create(element({}), { createNodeMock: () => ({ measureLayout: frame360 }) });
  });
  const mounted = tree as ReactTestRenderer;
  return {
    tree: mounted,
    view: () => mounted.root.find((node) => String(node.type) === 'FlumeView').props,
    sizer: () => mounted.root.findAll((node) => String(node.type) === 'View')[0]?.props.style,
    drawn: () =>
      mounted.root
        .findAll((node) => String(node.type) === 'T')
        .map((node) => node.props.children)
        .sort(),
    update: (more: Partial<Props>) => act(() => mounted.update(element(more))),
  };
}
// A frame 360 wide whose parent gives it no height.
function frame360(_from: unknown, done: (x: number, y: number, w: number, h: number) => void) {
  done(0, 0, 360, 0);
}
const lastItems = () => setData.mock.calls.at(-1)?.[5] as unknown[];
const drawnByCell = () => lastItems().map(setCell.mock.calls.at(-1)?.[1] as Cell);
const kinds = () => setCellKinds.mock.calls.map((call) => call.slice(1));

const one: Item = { id: '1' };
const two: Item = { id: '2' };
const three: Item = { id: '3' };
const a: Section = { key: 'a', title: 'A', data: [one, two] };
const itemCell = (item: Item) => ({ cell: item.id }) as never;
const headerCell = (section: object) => ({ header: section }) as never;

describe('SectionList with worklet cells', () => {
  it('sends the item itself to native, not the row', async () => {
    await mount({ sections: [a], renderCell: itemCell });
    expect(lastItems()).toHaveLength(2);
    expect(lastItems()[0]).toBe(one);
    expect(drawnByCell()).toEqual([{ cell: '1' }, { cell: '2' }]);
  });

  it('sends an item again only when the item changed', async () => {
    const { update } = await mount({ sections: [a], renderCell: itemCell });
    // The second item is no longer the last of its section, which only its row knows.
    update({ sections: [{ ...a, data: [one, two, three] }] });
    expect(lastItems()).toEqual([three]);
    const changed = { id: '1' };
    update({ sections: [{ ...a, data: [changed, two, three] }] });
    expect(lastItems()).toEqual([changed]);
    expect(lastItems()[0]).toBe(changed);
  });

  it('draws React headers and footers between worklet items', async () => {
    const { drawn } = await mount({
      sections: [a],
      renderCell: itemCell,
      renderSectionHeader: ({ section }) => createElement('T', null, section.title),
      renderSectionFooter: () => createElement('T', null, 'end'),
    });
    expect(kinds()).toEqual([[true, [], 'native:']]);
    expect(drawn()).toEqual(['A', 'end']);
    expect(lastItems()).toEqual([one, two]);
  });

  it('gives a worklet header its section without the data and the functions', async () => {
    const section = {
      ...a,
      onOpen: () => {},
      renderItem: () => null,
      keyExtractor: (item: Item) => item.id,
    };
    await mount({
      sections: [section],
      renderCell: itemCell,
      renderSectionHeaderCell: headerCell,
      renderSectionFooterCell: (footer) => ({ footer: footer.title }) as never,
    });
    expect(drawnByCell()).toEqual([{ header: { key: 'a', title: 'A' } }, { footer: 'A' }]);
  });

  it('sends a header again only when it can show something else', async () => {
    const { update } = await mount({
      sections: [a],
      renderCell: itemCell,
      renderSectionHeaderCell: headerCell,
    });
    update({ sections: [{ ...a, onOpen: () => {}, data: [one, two, three] }] });
    expect(lastItems()).toEqual([three]);
    update({ sections: [{ ...a, title: 'B', data: [one, two, three] }] });
    expect(drawnByCell()).toEqual([{ header: { key: 'a', title: 'B' } }]);
  });

  it('draws worklet headers over React items of every type', async () => {
    const big: Item = { id: '4', size: 'big' };
    const { drawn, update } = await mount({
      sections: [a],
      renderItem: ({ item, type }) => createElement('T', null, `${type} ${item.id}`),
      getItemType: (item) => item.size,
      renderSectionHeaderCell: headerCell,
    });
    expect(kinds()).toEqual([[true, [], 'native:']]);
    expect(lastItems()).toHaveLength(1);
    expect(drawn()).toEqual(['default 1', 'default 2']);
    update({ sections: [{ ...a, data: [one, two, big] }] });
    // A new type is React by its name, so the list keeps its rows and sends nothing again.
    expect(kinds()).toHaveLength(1);
    expect(lastItems()).toEqual([]);
    expect(drawn()).toEqual(['big 4', 'default 1', 'default 2']);
  });

  it('draws the items of a section that brings its own renderItem with React', async () => {
    const own: Section = { key: 'b', data: [three] };
    const { drawn } = await mount({
      sections: [
        a,
        { ...own, renderItem: ({ item }) => createElement('T', null, `own ${item.id}`) },
      ],
      renderCell: itemCell,
    });
    expect(lastItems()).toEqual([one, two]);
    expect(drawn()).toEqual(['own 3']);
  });

  it('keeps the native rows when a section with its own renderItem comes and goes', async () => {
    const own: Section = { key: 'b', data: [three] };
    const drawn = { ...own, renderItem: () => null };
    const { update } = await mount({ sections: [a], renderCell: itemCell });
    update({ sections: [a, drawn] });
    expect(lastItems()).toEqual([]);
    update({ sections: [a, { ...drawn, data: [] }] });
    expect(lastItems()).toEqual([]);
    expect(kinds()).toHaveLength(1);
    // The same section drawn natively sends its item, whose type is another one.
    update({ sections: [a, own] });
    expect(lastItems()).toEqual([three]);
  });

  it('measures the items and the headers of a list without a height', async () => {
    await mount({
      sections: [a],
      style: undefined,
      horizontal: true,
      renderCell: itemCell,
      renderSectionHeaderCell: headerCell,
    });
    expect(measured).toEqual([{ header: { key: 'a', title: 'A' } }, { cell: '1' }, { cell: '2' }]);
  });

  it('sends the headers of two sections with the same key once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const sections = [a, { ...a, title: 'B' }];
    const { update } = await mount({
      sections,
      renderCell: itemCell,
      renderSectionHeaderCell: headerCell,
    });
    const sent = setData.mock.calls.length;
    update({ sections: [...sections] });
    expect(setData.mock.calls).toHaveLength(sent);
  });

  it('leaves React elements out of what a worklet header gets', async () => {
    const icon = createElement('T');
    const section = { ...a, icon } as Section;
    await mount({ sections: [section], renderCell: itemCell, renderSectionHeaderCell: headerCell });
    expect(drawnByCell()[0]).toEqual({ header: { key: 'a', title: 'A' } });
  });

  it('tells which section has its header pinned', async () => {
    const b: Section = { key: 'b', title: 'B', data: [three] };
    const onStickyHeaderChange = vi.fn();
    const { view } = await mount({
      sections: [a, b],
      renderCell: itemCell,
      renderSectionHeaderCell: headerCell,
      stickySectionHeadersEnabled: true,
      onStickyHeaderChange,
    });
    for (const [index, key] of [
      [0, 'a:header'],
      [3, 'b:header'],
      [-1, ''],
    ])
      act(() => view().onStickyChange({ nativeEvent: { index, key } }));
    expect(onStickyHeaderChange.mock.calls).toEqual([
      [{ section: a, index: 0 }],
      [{ section: b, index: 1 }],
    ]);
  });

  it('reports a press with the item and its place in the section', async () => {
    const onPress = vi.fn();
    const onLongPress = vi.fn();
    const onSectionPress = vi.fn();
    const { view } = await mount({
      sections: [a],
      renderCell: itemCell,
      renderSectionHeaderCell: headerCell,
      onPress,
      onLongPress,
      onSectionPress,
    });
    act(() => view().onCellPress({ nativeEvent: { index: 2, key: 'a:2', id: '' } }));
    expect(onPress).toHaveBeenCalledWith({ item: two, index: 1, section: a, id: undefined });
    act(() => view().onCellLongPress({ nativeEvent: { index: 1, key: 'a:1', id: 'like' } }));
    expect(onLongPress).toHaveBeenCalledWith({ item: one, index: 0, section: a, id: 'like' });
    act(() => view().onCellPress({ nativeEvent: { index: 0, key: 'a:header', id: 'all' } }));
    expect(onSectionPress).toHaveBeenCalledWith({ section: a, part: 'header', id: 'all' });
    expect(onPress).toHaveBeenCalledTimes(1);
    act(() => view().onCellLongPress({ nativeEvent: { index: 0, key: 'a:header', id: '' } }));
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('makes rows pressable for the headers alone', async () => {
    const list = { sections: [a], renderCell: itemCell, renderSectionHeaderCell: headerCell };
    expect((await mount({ ...list, onSectionPress: () => {} })).view().rowsPressable).toBe(true);
    expect((await mount(list)).view().rowsPressable).toBe(false);
  });

  it('sends the rows that end a section', async () => {
    const list = { sections: [a, { key: 'b', data: [three] }], renderCell: itemCell };
    const breaks = () => setData.mock.calls.at(-1)?.[9];
    const { update } = await mount({ ...list, separator: { size: 1, color: 'gray' } });
    expect(breaks()).toEqual([1, 2]);
    update({ sections: [{ ...a, data: [one, two, { id: '9' }] }] });
    expect(breaks()).toEqual([2]);
    const separatorCell = () => null;
    await mount({ ...list, renderSeparatorCell: separatorCell });
    expect(breaks()).toEqual([1, 2]);
    expect(setSeparatorCell.mock.calls.at(-1)?.[1]).toBe(separatorCell);
  });

  // The marks reach native before a changed prop does, so a line that goes would show under the headers first.
  it('sends nothing more when the lines are turned on or off', async () => {
    const { update } = await mount({ sections: [a], renderCell: itemCell });
    expect(setData.mock.calls.at(-1)?.[9]).toEqual([1]);
    update({ separator: { size: 1, color: 'gray' } });
    update({ separator: undefined });
    expect(setData).toHaveBeenCalledTimes(1);
    expect(setStickyHeaderIndices).not.toHaveBeenCalled();
  });

  it('counts only the lines it draws in the height of a list without one', async () => {
    const list = {
      sections: [
        { ...a, data: [one, two, three] },
        { key: 'b', data: [{ id: '4' }] },
      ],
      style: undefined,
      separator: { size: 4, color: 'gray' },
    };
    const { view } = await mount({ ...list, renderCell: itemCell });
    expect(view().fitLength).toBe(4 * 20 + 2 * 4);
    const react = await mount({
      ...list,
      renderItem: ({ item }) => createElement('T', null, item.id),
    });
    expect(react.sizer()).toEqual({ height: 2 * 4 });
  });

  it('measures no separator after the last item of a section', async () => {
    await mount({
      sections: [a, { key: 'b', data: [three] }],
      style: undefined,
      renderCell: itemCell,
      renderSeparatorCell: () => 'line' as never,
    });
    expect(separated).toEqual(['line', null, null]);
  });

  it('says nothing about separator components when native lines are given', async () => {
    await mount({
      sections: [a],
      renderCell: itemCell,
      ItemSeparatorComponent: () => null,
      separator: { size: 1, color: 'gray' },
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('says what it leaves out', async () => {
    await mount({
      sections: [a],
      renderCell: itemCell,
      renderItem: () => null,
      renderSectionHeader: () => null,
      ItemSeparatorComponent: () => null,
      renderSectionHeaderCell: headerCell,
    });
    const said = warn.mock.calls.map(([message]) => message);
    expect(said).toContain('[Flume] renderItem is ignored when renderCell is given');
    expect(said).toContain(
      '[Flume] separator components draw on React rows only, give renderSeparatorCell or separator for the items renderCell draws',
    );
    expect(said).toContain(
      '[Flume] renderSectionHeader is ignored when renderSectionHeaderCell is given',
    );
  });
});

describe('React parts in a section list', () => {
  type PartProps = { item?: Item; index?: number; section: Section };
  const Like = ({ item, index, section }: PartProps) =>
    createElement('Like', { id: item?.id, index, title: section.title });

  it('get the item and its section, and keep their view from one render to the next', async () => {
    const { tree, update } = await mount({
      sections: [{ key: 'a', title: 'A', data: [{ id: '1' }, { id: '2' }] }],
      renderCell: (() => ({ type: 'view' })) as Props['renderCell'],
      renderSectionHeaderCell: (() => ({ type: 'view' })) as Props['renderSectionHeaderCell'],
    });
    const { cellPart } = await import('../parts');
    const like = cellPart(Like);
    const native = () => tree.root.find((node) => String(node.type) === 'FlumeView');
    const keys = (setData.mock.calls[0] as unknown[]).find(Array.isArray) as string[];
    const slot = (id: number, index: number) => ({
      slot: id,
      kind: 5 + like.part,
      key: keys[index],
      index,
      bound: true,
      minMain: 0,
      placeWidth: 44,
      placeHeight: 30,
    });
    await act(async () =>
      native().props.onSlotsChanged({
        nativeEvent: { slots: [slot(1, 0), slot(2, 2)], jsSeen: 0, cellWidth: -1, width: -1 },
      }),
    );
    expect(native().props.partOver).toBeUndefined();
    const likes = () => tree.root.findAll((node) => String(node.type) === 'Like');
    expect(likes().map((like) => like.props)).toEqual([
      { id: undefined, index: undefined, title: 'A' },
      { id: '2', index: 1, title: 'A' },
    ]);
    const before = likes()[1]?.parent?.instance;
    const mountedAs = likes()[1]?.parent?.type;
    await act(async () => update({ extraData: 1 }));
    expect(likes()[1]?.parent?.type).toBe(mountedAs);
    expect(likes()[1]?.parent?.instance).toBe(before);
  });
});
