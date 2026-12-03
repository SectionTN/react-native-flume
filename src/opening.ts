import type { FlumeProps } from './types';

// Where a list opens: an index placed by FlatList's viewPosition and viewOffset (dp, subtracted), the end, or an offset.
export type Opening =
  | { kind: 'none' }
  | { kind: 'index'; index: number; viewPosition: number; viewOffset: number }
  | { kind: 'end' }
  | { kind: 'offset'; offset: number };

type OpeningProps = Pick<FlumeProps<unknown>, 'initialScrollIndex' | 'initialScrollIndexParams'>;

// FlashList adds initialScrollIndexParams.viewOffset to the offset, so it is negated into FlatList's sign.
export function openingOf(props: OpeningProps, _dataLength: number): Opening {
  const initial = props.initialScrollIndex;
  if (initial == null) return { kind: 'none' };
  if (typeof initial === 'number') {
    const added = props.initialScrollIndexParams?.viewOffset ?? 0;
    return { kind: 'index', index: initial, viewPosition: 0, viewOffset: added === 0 ? 0 : -added };
  }
  return {
    kind: 'index',
    index: initial.index,
    viewPosition: initial.viewPosition ?? 0,
    viewOffset: initial.viewOffset ?? 0,
  };
}
