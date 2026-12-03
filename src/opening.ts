import { INITIAL_SLOTS } from './slots';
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

// The rows rendered before native asks, placed where the opening row lands, with the row each screen edge cuts.
export function openingWindow(
  opening: Opening,
  dataLength: number,
): { start: number; count: number } {
  if (opening.kind === 'end')
    return { start: Math.max(0, dataLength - INITIAL_SLOTS), count: INITIAL_SLOTS };
  if (opening.kind !== 'index') return { start: 0, count: INITIAL_SLOTS };
  const count = INITIAL_SLOTS + 2;
  const before = Math.round(opening.viewPosition * (INITIAL_SLOTS - 1)) + 1;
  const start = Math.min(Math.max(0, dataLength - count), Math.max(0, opening.index - before));
  return { start, count };
}
