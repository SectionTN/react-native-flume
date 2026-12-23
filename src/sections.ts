import { defaultKey, hasOwnKey } from './data';

type KeyOf<ItemT> = (item: ItemT, index: number) => string;

// What flattening reads of a section. The rest of it goes to the renderers untouched.
export type SectionShape<ItemT> = {
  readonly data: readonly ItemT[];
  readonly key?: string;
  readonly keyExtractor?: KeyOf<ItemT>;
};

// A section as it was drawn last, since an app can change one in place and hand it over again.
type Shape = { fields: Record<string, unknown>; count: number };

// The neighbours a separator component gets as props.
export type Around<ItemT, SectionT> = {
  leadingItem: ItemT | undefined;
  trailingItem: ItemT | undefined;
  leadingSection: SectionT | undefined;
  trailingSection: SectionT | undefined;
};

export type SectionItemRow<ItemT, SectionT> = {
  kind: 'item';
  key: string;
  section: SectionT;
  shape: Shape;
  item: ItemT;
  // Inside its section.
  index: number;
  first: boolean;
  last: boolean;
  // The key of the item before it in the section, whose separator its highlight reaches.
  before: string | undefined;
  around: Around<ItemT, SectionT> | undefined;
};

export type SectionEdgeRow<SectionT> = {
  kind: 'header' | 'footer';
  key: string;
  section: SectionT;
  shape: Shape;
};

export type SectionRow<ItemT, SectionT> =
  | SectionItemRow<ItemT, SectionT>
  | SectionEdgeRow<SectionT>;

export type SectionTable<ItemT, SectionT> = {
  rows: readonly SectionRow<ItemT, SectionT>[];
  // The header rows, ascending.
  headers: readonly number[];
  // Each section's first row and its item count.
  starts: readonly number[];
  counts: readonly number[];
  shapes: ReadonlyMap<SectionT, Shape>;
  // Whether every key belongs to what it names, not to a place another row can take.
  stable: boolean;
  header: boolean;
  footer: boolean;
};

export type SectionOptions<ItemT> = {
  header: boolean;
  footer: boolean;
  // Whether a separator shows its neighbours, which then belong to the row.
  around: boolean;
  keyExtractor?: KeyOf<ItemT>;
};

function sameAround<ItemT, SectionT>(
  a: Around<ItemT, SectionT> | undefined,
  b: Around<ItemT, SectionT> | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.leadingItem === b.leadingItem &&
    a.trailingItem === b.trailingItem &&
    a.leadingSection === b.leadingSection &&
    a.trailingSection === b.trailingSection
  );
}

function sameRow<ItemT, SectionT>(
  a: SectionRow<ItemT, SectionT>,
  b: SectionRow<ItemT, SectionT>,
): boolean {
  if (a.section !== b.section || a.shape !== b.shape) return false;
  if (a.kind !== 'item' || b.kind !== 'item') return a.kind === b.kind;
  return (
    a.item === b.item &&
    a.index === b.index &&
    a.first === b.first &&
    a.last === b.last &&
    a.before === b.before &&
    sameAround(a.around, b.around)
  );
}

function shapeOf(section: { readonly data: readonly unknown[] }, before: Shape | undefined): Shape {
  const fields = section as Record<string, unknown>;
  const names = Object.keys(section);
  const same =
    before !== undefined &&
    before.count === section.data.length &&
    names.length === Object.keys(before.fields).length &&
    names.every((name) => before.fields[name] === fields[name]);
  return same ? before : { fields: { ...fields }, count: section.data.length };
}

const sameNumbers = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

// One row per header, item and footer. A row that shows the same as before stays the same object, so its cell does
// not render again.
export function flattenSections<ItemT, SectionT extends SectionShape<ItemT>>(
  sections: readonly SectionT[],
  options: SectionOptions<ItemT>,
  prev?: SectionTable<ItemT, SectionT>,
): SectionTable<ItemT, SectionT> {
  const { header, footer, around, keyExtractor } = options;
  const rows: SectionRow<ItemT, SectionT>[] = [];
  const headers: number[] = [];
  const starts: number[] = [];
  const counts: number[] = [];
  const shapes = new Map<SectionT, Shape>();
  // A section without a key is named by its place, which another one takes when their number changes.
  let stable =
    prev === undefined ||
    prev.starts.length === sections.length ||
    sections.every((section) => Boolean(section.key));
  let byKey: Map<string, SectionRow<ItemT, SectionT>> | undefined;
  let same = prev !== undefined;
  const add = (row: SectionRow<ItemT, SectionT>) => {
    let before = prev?.rows[rows.length];
    if (prev !== undefined && before?.key !== row.key) {
      byKey ??= new Map(prev.rows.map((old) => [old.key, old]));
      before = byKey.get(row.key);
    }
    const kept = before !== undefined && sameRow(before, row) ? before : row;
    if (kept !== prev?.rows[rows.length]) same = false;
    rows.push(kept);
  };
  sections.forEach((section, sectionIndex) => {
    const { data } = section;
    const count = data.length;
    const name = section.key || String(sectionIndex);
    const keyOf = section.keyExtractor || keyExtractor || defaultKey;
    const shape = shapeOf(section, prev?.shapes.get(section));
    shapes.set(section, shape);
    let before: string | undefined;
    starts.push(rows.length);
    counts.push(count);
    if (header) {
      headers.push(rows.length);
      add({ kind: 'header', key: `${name}:header`, section, shape });
    }
    for (let index = 0; index < count; index++) {
      const item = data[index] as ItemT;
      const key = `${name}:${keyOf(item, index)}`;
      if (keyOf === defaultKey && !hasOwnKey(item)) stable = false;
      add({
        kind: 'item',
        key,
        section,
        shape,
        item,
        index,
        first: index === 0,
        last: index === count - 1,
        before,
        around: around
          ? {
              leadingItem: data[index - 1],
              trailingItem: data[index + 1],
              leadingSection: sections[sectionIndex - 1],
              trailingSection: sections[sectionIndex + 1],
            }
          : undefined,
      });
      before = key;
    }
    if (footer) add({ kind: 'footer', key: `${name}:footer`, section, shape });
  });
  const kept = same && prev?.rows.length === rows.length ? prev : undefined;
  return {
    rows: kept?.rows ?? rows,
    headers: prev !== undefined && sameNumbers(prev.headers, headers) ? prev.headers : headers,
    starts,
    counts,
    shapes,
    stable,
    header,
    footer,
  };
}

type Places = Pick<SectionTable<unknown, unknown>, 'starts' | 'counts' | 'header'> & {
  rows: { readonly length: number };
};

// A section's own row, where item 0 is the header and the one after its last item the footer. One without a row takes
// the row after it.
function rowIn(table: Places, section: number, item: number): number | undefined {
  if (table.rows.length === 0) return undefined;
  const start = table.starts[section] ?? 0;
  const row = item === 0 ? start : start + Number(table.header) + item - 1;
  return Math.min(row, table.rows.length - 1);
}

// The index React Native's list would have, with a header and a footer for every section.
export function rowOfFlatIndex(table: Places, index: number): number | undefined {
  let rest = index;
  for (let section = 0; section < table.counts.length && rest >= 0; section++) {
    const size = (table.counts[section] ?? 0) + 2;
    if (rest < size) return rowIn(table, section, rest);
    rest -= size;
  }
  return undefined;
}

// React Native's location, which it adds up to a flat index, so an item past an end is one of the next section.
export function rowOfLocation(
  table: Places,
  sectionIndex: number,
  itemIndex: number,
): number | undefined {
  if (table.counts[sectionIndex] === undefined) return undefined;
  let index = itemIndex;
  for (let section = 0; section < sectionIndex; section++)
    index += (table.counts[section] ?? 0) + 2;
  return rowOfFlatIndex(table, index);
}
