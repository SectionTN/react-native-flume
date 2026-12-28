import { describe, expect, it } from 'vitest';
import { cell } from '../cell';

describe('cell builders', () => {
  it('view carries style and children', () => {
    const node = cell.view({ flexDirection: 'row', padding: 12 }, [cell.text('a')]);
    expect(node).toEqual({
      type: 'view',
      style: { flexDirection: 'row', padding: 12 },
      children: [{ type: 'text', text: 'a' }],
    });
  });

  it('text keeps options beside the style', () => {
    expect(cell.text('hi', { fontSize: 16 }, { allowFontScaling: false })).toEqual({
      type: 'text',
      text: 'hi',
      style: { fontSize: 16 },
      allowFontScaling: false,
    });
  });

  it('image separates source, resizeMode and tintColor from the style', () => {
    expect(
      cell.image({
        source: 'https://x/a.png',
        width: 40,
        height: 40,
        borderRadius: 20,
        resizeMode: 'cover',
      }),
    ).toEqual({
      type: 'image',
      source: 'https://x/a.png',
      resizeMode: 'cover',
      style: { width: 40, height: 40, borderRadius: 20 },
    });
  });

  it('pressable separates id, pressedOpacity, hitSlop and the ripple from the style', () => {
    const android_ripple = { color: '#ff0000', borderless: true };
    expect(
      cell.pressable({ id: 'like', padding: 8, hitSlop: 10, android_ripple }, [cell.text('Like')]),
    ).toEqual({
      type: 'pressable',
      id: 'like',
      hitSlop: 10,
      android_ripple,
      style: { padding: 8 },
      children: [{ type: 'text', text: 'Like' }],
    });
  });

  it('pressable separates what decides when a touch is a press from the style', () => {
    const times = { pressRetentionOffset: { left: 4 }, delayPressIn: 0, delayLongPress: 800 };
    expect(cell.pressable({ id: 'like', padding: 8, ...times })).toEqual({
      type: 'pressable',
      id: 'like',
      ...times,
      style: { padding: 8 },
    });
  });

  it('every builder takes the accessibility props, apart from the style', () => {
    const says = {
      testID: 'like',
      accessibilityLabel: 'Like',
      accessibilityRole: 'switch',
      accessibilityHint: 'Adds a like',
      accessibilityState: { checked: true },
      accessible: true,
    } as const;
    expect(cell.pressable({ id: 'like', padding: 8, ...says })).toEqual({
      type: 'pressable',
      id: 'like',
      style: { padding: 8 },
      ...says,
    });
    expect(cell.image({ source: 'https://x/a.png', width: 4, ...says })).toEqual({
      type: 'image',
      source: 'https://x/a.png',
      style: { width: 4 },
      ...says,
    });
    expect(cell.text('a', { fontSize: 4 }, says)).toEqual({
      type: 'text',
      text: 'a',
      style: { fontSize: 4 },
      ...says,
    });
    expect(cell.view({ gap: 4 }, [], says)).toEqual({
      type: 'view',
      style: { gap: 4 },
      children: [],
      ...says,
    });
  });

  it('native keeps the props apart from the style', () => {
    expect(cell.native('LottieAnimationView', { width: 1, loop: true }, { width: 40 })).toEqual({
      type: 'native',
      name: 'LottieAnimationView',
      props: { width: 1, loop: true },
      style: { width: 40 },
    });
    expect(cell.native('Spinner')).toEqual({ type: 'native', name: 'Spinner' });
  });

  it('react holds the number of a part, with a place for it and what stands in', () => {
    const like = { part: 3 };
    const waiting = cell.view({ width: 44, height: 44 });
    expect(cell.react(like, { width: 44, height: 44 }, [waiting])).toEqual({
      type: 'react',
      part: 3,
      style: { width: 44, height: 44 },
      children: [waiting],
    });
    expect(cell.react(like)).toEqual({ type: 'react', part: 3 });
  });

  it('spacer is a flex view or a fixed view', () => {
    expect(cell.spacer()).toEqual({ type: 'view', style: { flex: 1 } });
    expect(cell.spacer(8)).toEqual({ type: 'view', style: { flexBasis: 8 } });
  });
});

it('makes a text inside another one a link', () => {
  const mention = cell.text('@bob', { color: 'blue' }, { id: 'bob', suppressHighlighting: true });
  expect(cell.text(['Hi ', mention])).toEqual({
    type: 'text',
    text: [
      'Hi ',
      {
        type: 'text',
        text: '@bob',
        style: { color: 'blue' },
        id: 'bob',
        suppressHighlighting: true,
      },
    ],
  });
});

it('writes a number in a text as words', () => {
  expect(cell.text(['likes: ', 12, null]).text).toEqual(['likes: ', '12', null]);
  expect(cell.text(12).text).toBe('12');
});

it('takes a text the data does not have', () => {
  expect(cell.text(undefined as never).text).toBeUndefined();
});

it('leaves a size given as undefined to the layout, and one left out to the source', () => {
  const fluid = cell.image({ source: 1, width: '100%', height: undefined, aspectRatio: 2 });
  expect(fluid.style).toEqual({ width: '100%', height: 'auto', aspectRatio: 2 });
  expect(cell.image({ source: 1, width: 10 }).style).toEqual({ width: 10 });
});
