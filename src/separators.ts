import {
  type ComponentType,
  createElement,
  isValidElement,
  memo,
  type ReactElement,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import type { SeparatorProps, Separators } from './types';

export type SeparatorUpdate = (props: Record<string, unknown>) => void;

export type SeparatorLinks = {
  register(key: string, update: SeparatorUpdate): () => void;
  highlight(key: string, on: boolean): void;
  update(key: string, select: 'leading' | 'trailing', props: object): void;
};

type DataKeys = { readonly keys: readonly string[]; readonly index: ReadonlyMap<string, number> };

// FlatList's separators routing by key: a row reaches its own separator and the one of the row before it, read from
// the latest data when called. A key can have a row and a sticky copy, so each key holds a set.
export function createSeparatorLinks(data: { readonly current: DataKeys }): SeparatorLinks {
  const updates = new Map<string, Set<SeparatorUpdate>>();
  const send = (key: string | undefined, props: Record<string, unknown>) => {
    if (key === undefined) return;
    for (const update of updates.get(key) ?? []) update(props);
  };
  const before = (key: string): string | undefined => {
    const index = data.current.index.get(key);
    return index === undefined || index === 0 ? undefined : data.current.keys[index - 1];
  };
  return {
    register(key, update) {
      const set = updates.get(key) ?? new Set<SeparatorUpdate>();
      updates.set(key, set);
      set.add(update);
      return () => {
        set.delete(update);
        if (set.size === 0 && updates.get(key) === set) updates.delete(key);
      };
    },
    highlight(key, on) {
      send(key, { highlighted: on });
      send(before(key), { highlighted: on });
    },
    update(key, select, props) {
      send(select === 'leading' ? before(key) : key, { ...props });
    },
  };
}

export type SeparatorOf = ComponentType<SeparatorProps<unknown>> | ReactElement;

type SeparatorCellProps = {
  component: ComponentType<SeparatorProps<unknown>>;
  itemKey: string;
  links: SeparatorLinks;
  leadingItem: unknown;
  trailingItem: unknown;
};

// Holds what highlight and updateProps sent, so they re-render the separator alone.
const SeparatorCell = memo(function SeparatorCell(props: SeparatorCellProps): ReactElement {
  const { component, itemKey, links, leadingItem, trailingItem } = props;
  const [sent, setSent] = useState<Record<string, unknown>>({});
  useLayoutEffect(
    () => links.register(itemKey, (update) => setSent((current) => ({ ...current, ...update }))),
    [links, itemKey],
  );
  return createElement(component, { leadingItem, trailingItem, highlighted: false, ...sent });
});

export function separatorAfter(
  separator: SeparatorOf,
  row: Omit<SeparatorCellProps, 'component'>,
): ReactElement {
  return isValidElement(separator)
    ? separator
    : createElement(SeparatorCell, {
        component: separator as ComponentType<SeparatorProps<unknown>>,
        ...row,
      });
}

// What renderItem gets to reach the separators around its row.
export function useSeparators(links: SeparatorLinks, itemKey: string): Separators {
  return useMemo(
    () => ({
      highlight: () => links.highlight(itemKey, true),
      unhighlight: () => links.highlight(itemKey, false),
      updateProps: (select, newProps) => links.update(itemKey, select, newProps),
    }),
    [links, itemKey],
  );
}

// FlashList's horizontal cell: the row keeps its height and the separator stretches to it.
export const SIDE_BY_SIDE = { flexDirection: 'row', alignSelf: 'flex-start' } as const;
