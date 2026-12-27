import { createElement, createRef, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SectionListProps, SectionListRef } from '../SectionList';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-native-worklets', () => ({
  createSerializable: (value: unknown) => value,
  createWorkletRuntime: () => ({}),
  getUISchedulerHolder: () => ({}),
  runOnRuntimeSync: (_runtime: unknown, worklet: () => void) => worklet(),
}));
vi.mock('../specs/NativeFlume', () => ({ default: {} }));
const commands = vi.hoisted(() => ({ scrollToIndex: vi.fn(), scrollToOffset: vi.fn() }));
vi.mock('../specs/FlumeViewNativeComponent', () => ({
  default: 'FlumeView',
  Commands: commands,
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

type Item = { id: string };
type Section = { key?: string; open?: boolean; data: Item[] };
type Props = SectionListProps<Item, Section>;

const items = (...ids: string[]): Item[] => ids.map((id) => ({ id }));
const stable: boolean[] = [];

beforeEach(() => {
  vi.resetModules();
  stable.length = 0;
  const host: Record<string, unknown> = {
    createStore: () => 1,
    measureRows: () => [],
    setData: (...args: unknown[]) => {
      stable.push(args[6] as boolean);
      return [stable.length];
    },
  };
  (globalThis as { __flume?: unknown }).__flume = new Proxy(host, {
    get: (known, name: string) => known[name] ?? (() => undefined),
  });
});

// The list on the real Flume, whose slots only draw a row again when something it shows changed.
async function mount(props: Partial<Props>, ref?: React.Ref<SectionListRef>) {
  const { SectionList } = await import('../SectionList');
  const element = (more: Partial<Props>) =>
    createElement(SectionList<Item, Section>, {
      ref,
      style: { height: 800 },
      sections: [],
      ...props,
      ...more,
    });
  let tree: ReactTestRenderer | undefined;
  act(() => {
    tree = create(element({}), { createNodeMock: () => ({}) });
  });
  const mounted = tree as ReactTestRenderer;
  let current: Partial<Props> = {};
  return {
    tree: mounted,
    update: (more: Partial<Props>) => {
      current = { ...current, ...more };
      act(() => mounted.update(element(current)));
    },
  };
}
// What each row draws, by its key.
const texts = (tree: ReactTestRenderer) =>
  Object.fromEntries(
    tree.root
      .findAll((node) => String(node.type) === 'FlumeSlotView')
      .map((slot) => [
        slot.props.itemKey,
        slot
          .findAll((node) => String(node.type) === 'T')
          .map((node) => node.props.children)
          .join(' | '),
      ]),
  );
const text = (value: string) => createElement('T', null, value);

describe('SectionList on Flume', () => {
  it('draws a renderItem that uses hooks, before and after an update', async () => {
    const Row = ({ item }: { item: Item }) => {
      const [first] = useState(item.id);
      return text(first);
    };
    const a: Section = { key: 'a', data: items('1') };
    const { tree, update } = await mount({ sections: [a], renderItem: Row });
    // The first row shows the same as before, so its slot does not ask renderItem again.
    update({ sections: [a, { key: 'b', data: items('2') }] });
    expect(texts(tree)).toEqual({ 'a:1': '1', 'b:2': '2' });
  });

  it('draws the header again when its section changed in place', async () => {
    const section: Section = { key: 'a', open: false, data: items('1') };
    const other: Section = { key: 'b', data: [] };
    const renderSectionHeader = vi.fn(({ section: shown }: { section: Section }) =>
      text(`${shown.key} ${shown.open} ${shown.data.length}`),
    );
    const { tree, update } = await mount({
      sections: [section, other],
      renderItem: () => null,
      renderSectionHeader,
    });
    section.open = true;
    update({ sections: [section, other] });
    section.data.push({ id: '2' });
    update({ sections: [section, other] });
    expect(texts(tree)).toMatchObject({ 'a:header': 'a true 2', 'b:header': 'b undefined 0' });
    expect(renderSectionHeader.mock.calls.filter(([info]) => info.section === other)).toHaveLength(
      1,
    );
  });

  it('draws only the rows of the section that got an item', async () => {
    const renderItem = vi.fn(({ item }: { item: Item }) => text(item.id));
    const b: Section = { key: 'b', data: items('2', '3') };
    const { update } = await mount({
      sections: [{ key: 'a', data: items('1') }, b],
      renderItem,
      renderSectionHeader: () => null,
    });
    renderItem.mockClear();
    update({ sections: [{ key: 'a', data: items('0', '1') }, b] });
    expect(renderItem.mock.calls.map(([info]) => info.item.id).sort()).toEqual(['0', '1']);
  });

  it('draws again with a new renderer, separator or extraData', async () => {
    const sections = [{ key: 'a', data: items('1', '2') }];
    const { tree, update } = await mount({
      sections,
      renderItem: ({ extraData }) => text(`old ${extraData}`),
      renderSectionHeader: () => text('old header'),
      renderSectionFooter: () => text('old footer'),
      ItemSeparatorComponent: () => text('old line'),
      extraData: 1,
    });
    expect(texts(tree)).toEqual({
      'a:header': 'old header',
      'a:1': 'old 1 | old line',
      'a:2': 'old 1',
      'a:footer': 'old footer',
    });
    update({ ItemSeparatorComponent: () => text('line') });
    update({ renderSectionHeader: () => text('header') });
    update({ renderSectionFooter: () => text('footer') });
    expect(texts(tree)).toMatchObject({
      'a:header': 'header',
      'a:1': 'old 1 | line',
      'a:footer': 'footer',
    });
    update({ extraData: 2 });
    expect(texts(tree)).toMatchObject({ 'a:1': 'old 2 | line', 'a:2': 'old 2' });
    update({ renderItem: () => text('new') });
    expect(texts(tree)).toMatchObject({ 'a:1': 'new | line', 'a:2': 'new' });
  });

  it('keeps the state of an item when its separator comes or goes', async () => {
    const Row = ({ item }: { item: Item }) => {
      const [first] = useState(() => `${item.id} ${Math.random()}`);
      return text(first);
    };
    const sections = [{ key: 'a', data: items('1', '2') }];
    const { tree, update } = await mount({ sections, renderItem: Row });
    const before = texts(tree);
    update({ SectionSeparatorComponent: () => null });
    expect(texts(tree)).toEqual(before);
  });

  it('lets rows animate only when their keys follow them', async () => {
    const renderItem = () => null;
    const { update } = await mount({ sections: [{ data: items('1', '2') }], renderItem });
    update({ sections: [{ data: items('2') }] });
    // A section without a key takes the keys of the one before it when that one leaves.
    update({ sections: [{ data: items('2') }, { data: items('3') }] });
    update({ sections: [{ key: 'a', data: items('2') }] });
    // An item without a key of its own is named by its place.
    update({ sections: [{ key: 'a', data: ['x'] as never }] });
    expect(stable.slice(-4)).toEqual([true, false, true, false]);
  });

  it('scrolls to a section the same handler added', async () => {
    const frames: Array<() => void> = [];
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ref = createRef<SectionListRef>();
    const a: Section = { key: 'a', data: items('1') };
    const { update } = await mount({ sections: [a], renderItem: () => null }, ref);
    commands.scrollToIndex.mockClear();
    void ref.current?.scrollToLocation({ sectionIndex: 1, itemIndex: 2, viewOffset: 3 });
    update({ sections: [a, { key: 'b', data: items('2', '3') }] });
    for (const run of frames.splice(0)) run();
    // Past the data at first, then again on its row.
    expect(commands.scrollToIndex.mock.calls.map((call) => call.slice(2))).toEqual([
      [1, true, 0, 3, true],
      [2, true, 0, 3, true],
    ]);
    expect(warn).not.toHaveBeenCalled();
    void ref.current?.scrollToLocation({ sectionIndex: 5, itemIndex: 0 });
    for (const run of frames.splice(0)) run();
    expect(warn).toHaveBeenCalledWith(
      '[Flume] scrollToLocation: section 5, item 0 is out of range for 3 items',
    );
  });

  it('scrolls again under the headers the same handler pins', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const ref = createRef<SectionListRef>();
    const list = {
      sections: [{ key: 'a', data: items('1', '2') }],
      renderItem: () => null,
      renderSectionHeader: () => null,
    };
    const { update } = await mount({ ...list, stickySectionHeadersEnabled: false }, ref);
    commands.scrollToIndex.mockClear();
    void ref.current?.scrollToLocation({ sectionIndex: 0, itemIndex: 2 });
    update({ ...list, stickySectionHeadersEnabled: true });
    expect(commands.scrollToIndex.mock.calls.map(([, , index]) => index)).toEqual([2, 2]);
    // An offset does not depend on the headers.
    ref.current?.scrollToOffset({ offset: 40 });
    const sent = commands.scrollToOffset.mock.calls.length;
    update({ ...list, stickySectionHeadersEnabled: false });
    expect(commands.scrollToOffset.mock.calls).toHaveLength(sent);
    expect(commands.scrollToIndex.mock.calls).toHaveLength(2);
  });

  it('keeps a scroll on its item while other data arrives', async () => {
    const frames: Array<() => void> = [];
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
    const ref = createRef<SectionListRef>();
    const b: Section = { key: 'b', data: items('3') };
    const { tree, update } = await mount(
      {
        sections: [{ key: 'a', data: items('1', '2') }, b],
        renderItem: () => null,
        renderSectionHeader: () => null,
      },
      ref,
    );
    commands.scrollToIndex.mockClear();
    void ref.current?.scrollToLocation({ sectionIndex: 1, itemIndex: 1 });
    for (const run of frames.splice(0)) run();
    // The same place in the same rows is not sent again.
    update({ sections: [{ key: 'a', data: items('9', '2') }, b] });
    // A new first section moves both the row and the numbers, and the scroll stays with the row.
    update({
      sections: [{ key: 'new', data: [] }, { key: 'a', data: items('1', '2') }, b],
    });
    const sent = () =>
      commands.scrollToIndex.mock.calls.map(([, , index, , , , below]) => [index, below]);
    expect(sent()).toEqual([
      [4, true],
      [5, true],
    ]);
    // Once the scroll ended the list stays where it is.
    const [, id] = commands.scrollToIndex.mock.calls.at(-1) ?? [];
    act(() => {
      tree.root
        .find((node) => String(node.type) === 'FlumeView')
        .props.onScrollCommandEnd({ nativeEvent: { id } });
    });
    update({ sections: [b] });
    expect(sent()).toHaveLength(2);
  });
});
