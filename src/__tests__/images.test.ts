import { beforeEach, expect, it, vi } from 'vitest';

const required = vi.hoisted(() => [] as { uri: string; width?: number; height?: number }[]);

vi.mock('react-native', () => ({
  Image: {
    resolveAssetSource: (number: number) => {
      const source = required[number - 1];
      if (source?.uri === 'broken') throw new Error('no such asset');
      return source ?? null;
    },
  },
}));

beforeEach(() => {
  vi.resetModules();
  required.length = 0;
});

it('tells native once about each image the app has required', async () => {
  const { sendImages } = await import('../images');
  const addImages = vi.fn();
  required.push({ uri: 'star', width: 24, height: 20 }, { uri: 'file:///click.mp3' });
  sendImages({ addImages });
  sendImages({ addImages });
  expect(addImages.mock.calls).toEqual([
    [
      [
        [1, 'star', 24, 20],
        [2, 'file:///click.mp3', 0, 0],
      ],
    ],
  ]);
  required.push({ uri: 'moon', width: 8, height: 8 });
  sendImages({ addImages });
  expect(addImages).toHaveBeenLastCalledWith([[3, 'moon', 8, 8]]);
});

it('goes past an image that cannot be resolved', async () => {
  const { sendImages } = await import('../images');
  const addImages = vi.fn();
  required.push({ uri: 'star' }, { uri: 'broken' }, { uri: 'moon' });
  sendImages({ addImages });
  sendImages({ addImages });
  expect(addImages.mock.calls).toEqual([[[[1, 'star', 0, 0]]], [[[3, 'moon', 0, 0]]]]);
});
