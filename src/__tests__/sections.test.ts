import { describe, expect, it } from 'vitest';
import { flattenSections, rowOfFlatIndex, rowOfLocation, type SectionTable } from '../sections';

type Item = { id: string };
type Section = {
  key?: string;
  title?: string;
  data: readonly Item[];
  keyExtractor?: (item: Item, index: number) => string;
};

const flatten = (
  sections: readonly Section[],
  options: Parameters<typeof flattenSections<Item, Section>>[1],
  prev?: SectionTable<Item, Section>,
) => flattenSections<Item, Section>(sections, options, prev);
const items = (...ids: string[]): Item[] => ids.map((id) => ({ id }));
const all = { header: true, footer: true, around: false };
const bare = { header: false, footer: false, around: false };
const keysOf = (table: { rows: readonly { key: string }[] }) => table.rows.map((row) => row.key);

describe('flattenSections', () => {
  const sections: Section[] = [
    { key: 'a', data: items('1', '2') },
    { key: 'b', data: [] },
    { key: 'c', data: items('3') },
  ];

  it('adds a header and a footer row only when asked', () => {
    const table = flatten(sections, all);
    expect(table.rows.map((row) => row.kind)).toEqual([
      'header',
      'item',
      'item',
      'footer',
      'header',
      'footer',
      'header',
      'item',
      'footer',
    ]);
    expect(table.headers).toEqual([0, 4, 6]);
    const plain = flatten(sections, bare);
    expect(keysOf(plain)).toEqual(['a:1', 'a:2', 'c:3']);
    expect(plain.headers).toEqual([]);
  });

  it('keys rows by the section key, then by its index', () => {
    const table = flatten([{ data: items('1') }, { key: 'b', data: items('1') }], all);
    expect(keysOf(table)).toEqual(['0:header', '0:1', '0:footer', 'b:header', 'b:1', 'b:footer']);
  });

  it("uses the section's keyExtractor before the list's", () => {
    const list = (item: Item, index: number) => `list-${item.id}-${index}`;
    const own = (item: Item, index: number) => `own-${item.id}-${index}`;
    const table = flatten(
      [
        { key: 'a', data: items('1', '2'), keyExtractor: own },
        { key: 'b', data: items('3') },
      ],
      { ...bare, keyExtractor: list },
    );
    expect(keysOf(table)).toEqual(['a:own-1-0', 'a:own-2-1', 'b:list-3-0']);
  });

  it('marks the first and the last item of a section and counts items inside it', () => {
    const table = flatten([{ data: items('1', '2', '3') }, { data: items('4') }], all);
    const shown = table.rows.flatMap((row) =>
      row.kind === 'item' ? [[row.item.id, row.index, row.first, row.last]] : [],
    );
    expect(shown).toEqual([
      ['1', 0, true, false],
      ['2', 1, false, false],
      ['3', 2, false, true],
      ['4', 0, true, true],
    ]);
  });

  it('keeps the rows when the same sections come in a new array', () => {
    const first = flatten(sections, all);
    const again = flatten([...sections], all, first);
    expect(again.rows).toBe(first.rows);
    expect(again.headers).toBe(first.headers);
  });

  it('renews only the rows of a section that changed', () => {
    const first = flatten(sections, all);
    const next = flatten(
      [sections[0], sections[1], { ...sections[2], title: 'new' }] as Section[],
      all,
      first,
    );
    expect(next.rows.map((row, index) => row === first.rows[index])).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('renews the rows whose neighbours changed only when separators show them', () => {
    const [a, , c] = sections as [Section, Section, Section];
    for (const around of [false, true]) {
      const options = { ...bare, around };
      const first = flatten([a, c], options);
      const next = flatten([a, { ...c }], options, first);
      expect(next.rows[0] === first.rows[0]).toBe(!around);
      expect(next.rows[2]).not.toBe(first.rows[2]);
    }
    expect(flatten([a, c], { ...bare, around: true }).rows[1]).toMatchObject({
      around: { leadingItem: { id: '1' }, trailingItem: undefined, trailingSection: c },
    });
  });

  it('renews the rows of a section that changed in place', () => {
    const section: Section = { key: 'a', title: 'old', data: items('1') };
    const other: Section = { key: 'b', data: items('2') };
    const first = flatten([section, other], all);
    section.title = 'new';
    const next = flatten([section, other], all, first);
    expect(next.rows.map((row, index) => row === first.rows[index])).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
    ]);
  });

  it('keeps rows by key when sections swap places', () => {
    const [a, , c] = sections as [Section, Section, Section];
    const first = flatten([a, c], bare);
    const next = flatten([c, a], bare, first);
    expect(keysOf(next)).toEqual(['c:3', 'a:1', 'a:2']);
    expect(next.rows[0]).toBe(first.rows[2]);
    expect(next.rows[1]).toBe(first.rows[0]);
  });

  it('skips the items of an empty section and takes none at all', () => {
    expect(flatten([], all).rows).toEqual([]);
    expect(keysOf(flatten([{ data: [] }], all))).toEqual(['0:header', '0:footer']);
  });
});

describe('places in a section list', () => {
  const sections: Section[] = [
    { data: items('1', '2') },
    { data: [] },
    { data: items('3', '4', '5') },
  ];
  const table = flatten(sections, all);
  const plain = flatten(sections, bare);

  it('counts the header as item 0 and the footer after the last item', () => {
    expect(rowOfLocation(table, 0, 0)).toBe(0);
    expect(rowOfLocation(table, 0, 1)).toBe(1);
    expect(rowOfLocation(table, 0, 3)).toBe(3);
    expect(rowOfLocation(table, 1, 0)).toBe(4);
    expect(rowOfLocation(table, 2, 1)).toBe(7);
  });

  it('takes the next row for a header or a footer that has none', () => {
    expect(rowOfLocation(plain, 0, 0)).toBe(0);
    expect(rowOfLocation(plain, 0, 1)).toBe(0);
    expect(rowOfLocation(plain, 0, 3)).toBe(2);
    expect(rowOfLocation(plain, 1, 0)).toBe(2);
    expect(rowOfLocation(plain, 2, 3)).toBe(4);
    // Nothing comes after the last footer, so the last row stands for it.
    expect(rowOfLocation(plain, 2, 4)).toBe(4);
  });

  it("goes on into the next or the previous section past an end, as React Native's sum does", () => {
    expect(rowOfLocation(table, 0, 4)).toBe(4);
    expect(rowOfLocation(table, 1, -1)).toBe(3);
    expect(rowOfLocation(plain, 2, -1)).toBe(2);
  });

  it('knows no row outside the list', () => {
    expect(rowOfLocation(table, 3, 0)).toBeUndefined();
    expect(rowOfLocation(table, -1, 0)).toBeUndefined();
    expect(rowOfLocation(table, 0, -1)).toBeUndefined();
    expect(rowOfLocation(table, 2, 5)).toBeUndefined();
    expect(rowOfLocation(flatten([{ data: [] }], bare), 0, 0)).toBeUndefined();
  });

  it("reads React Native's flat index, which counts a header and a footer for each section", () => {
    expect([0, 1, 3, 4, 5, 6, 7, 10].map((index) => rowOfFlatIndex(table, index))).toEqual([
      0, 1, 3, 4, 5, 6, 7, 10,
    ]);
    expect([0, 1, 2, 3, 4, 6, 7, 9].map((index) => rowOfFlatIndex(plain, index))).toEqual([
      0, 0, 1, 2, 2, 2, 2, 4,
    ]);
    expect(rowOfFlatIndex(table, 11)).toBeUndefined();
  });

  it('breaks the lines at the headers, the footers and the last item of a section', () => {
    const table = (header: boolean, footer: boolean) =>
      flattenSections<Item, Section>(
        [
          { key: 'a', data: [{ id: '1' }, { id: '2' }, { id: '3' }] },
          { key: 'b', data: [] },
          { key: 'c', data: [{ id: '4' }, { id: '5' }] },
        ],
        { header, footer, around: false },
      );
    // Header, 1, 2, 3, header, header, 4, 5.
    expect(table(true, false).breaks).toEqual([0, 3, 4, 5, 7]);
    expect(table(false, false).breaks).toEqual([2, 4]);
    // 1, 2, 3, footer, footer, 4, 5, footer.
    expect(table(false, true).breaks).toEqual([2, 3, 4, 6, 7]);
  });
});
