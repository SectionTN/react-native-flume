import { useMemo, useState } from 'react';
import { Button, View } from 'react-native';
import { type CellNode, cell, Flume, type SeparatorCellInfo } from 'react-native-flume';

type Photo = { id: string; kind: 'photo' | 'header'; uri: string; caption: string };
type Story = { id: string; uri: string; name: string };

const PHOTOS_PER_SECTION = 30;

// A header before every 30 photos; headers are the sticky rows and take the full width of the grid.
function makePhotos(count = 300): Photo[] {
  const out: Photo[] = [];
  for (let i = 0; i < count; i++) {
    if (i % PHOTOS_PER_SECTION === 0) {
      const section = i / PHOTOS_PER_SECTION + 1;
      out.push({ id: `h${section}`, kind: 'header', uri: '', caption: `Section ${section}` });
    }
    out.push({
      id: `p${i}`,
      kind: 'photo',
      uri: `https://picsum.photos/seed/flume${i}/200/200`,
      caption: `Photo ${i}`,
    });
  }
  return out;
}

function makeStories(count = 20): Story[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `s${i}`,
    uri: `https://i.pravatar.cc/120?img=${(i % 40) + 1}`,
    name: ['Ana', 'Ben', 'Cleo', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal'][i % 8] ?? 'Ivy',
  }));
}

const renderPhoto = (item: Photo): CellNode => {
  'worklet';
  if (item.kind === 'header') {
    return cell.view({ paddingVertical: 8, paddingHorizontal: 4, backgroundColor: '#eeeeee' }, [
      cell.text(item.caption, { fontSize: 14, fontWeight: '700', color: '#111111' }),
    ]);
  }
  return cell.view({ padding: 4 }, [
    cell.image({ source: item.uri, width: '100%', aspectRatio: 1, borderRadius: 8 }),
    cell.text(item.caption, { fontSize: 12, color: '#333333', marginTop: 4 }),
  ]);
};

// One line under each photo, none under a header.
const renderPhotoSeparator = ({ leadingItem }: SeparatorCellInfo<Photo>): CellNode | null => {
  'worklet';
  if (leadingItem.kind === 'header') return null;
  return cell.view({ height: 2, marginHorizontal: 4, backgroundColor: '#0066ff' });
};

const RATIOS = [0.7, 1.4, 1, 0.8, 1.25, 0.66, 1.1];

// A photo in its own shape, for the wall.
const makeShots = (count = 300) =>
  Array.from({ length: count }, (_, i) => {
    const ratio = RATIOS[(i * 5 + (i >> 2)) % RATIOS.length] ?? 1;
    const uri = `https://picsum.photos/seed/flume${i}/300/${Math.round(300 / ratio)}`;
    return { id: `w${i}`, uri, ratio, caption: i % 3 === 0 ? `Photo ${i}` : '' };
  });

const renderShot = (item: ReturnType<typeof makeShots>[number]): CellNode => {
  'worklet';
  const photo = cell.image({
    source: item.uri,
    width: '100%',
    aspectRatio: item.ratio,
    borderRadius: 10,
  });
  if (item.caption === '') return cell.view({}, [photo]);
  const caption = { fontSize: 12, color: '#333333', marginTop: 4, marginLeft: 2 };
  return cell.view({}, [photo, cell.text(item.caption, caption)]);
};

const LINES = ['off', 'native', 'worklet'] as const;
type Lines = (typeof LINES)[number];

const nextLines = (lines: Lines) => LINES[(LINES.indexOf(lines) + 1) % LINES.length] ?? 'off';

const NATIVE_LINE = { size: 1, color: '#999999' };

// Laid out at the strip's height with its own width: a horizontal cell.
const renderStory = (item: Story): CellNode => {
  'worklet';
  return cell.view({ alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 }, [
    cell.image({
      source: item.uri,
      width: 56,
      height: 56,
      borderRadius: 28,
      borderWidth: 2,
      borderColor: '#0066ff',
    }),
    cell.text(item.name, { fontSize: 11, color: '#333333', marginTop: 4 }),
  ]);
};

export default function GridScreen() {
  const [columns, setColumns] = useState(3);
  const [inverted, setInverted] = useState(false);
  const [lines, setLines] = useState<Lines>('off');
  const [gaps, setGaps] = useState(false);
  const [pad, setPad] = useState(8);
  const [wall, setWall] = useState(false);
  const shots = useMemo(() => makeShots(), []);
  const photos = useMemo(() => makePhotos(), []);
  const stories = useMemo(() => makeStories(), []);
  const headers = useMemo(
    () => photos.flatMap((p, i) => (p.kind === 'header' ? [i] : [])),
    [photos],
  );
  return (
    <View style={{ flex: 1 }}>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: 8,
          padding: 8,
        }}
      >
        <Button
          title={`Columns ${columns === 3 ? 2 : 3}`}
          onPress={() => setColumns((c) => (c === 3 ? 2 : 3))}
        />
        <Button title={inverted ? 'Upright' : 'Inverted'} onPress={() => setInverted((v) => !v)} />
        <Button title={`Separators ${nextLines(lines)}`} onPress={() => setLines(nextLines)} />
        <Button title={`Gaps ${gaps ? 'off' : 'on'}`} onPress={() => setGaps((on) => !on)} />
        <Button
          title={`Padding ${pad === 8 ? 24 : 8}`}
          onPress={() => setPad((p) => (p === 8 ? 24 : 8))}
        />
        <Button title={wall ? 'Grid' : 'Wall'} onPress={() => setWall((on) => !on)} />
      </View>
      <Flume
        data={stories}
        keyExtractor={(s) => s.id}
        renderCell={renderStory}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ height: 96 }}
      />
      {wall ? (
        <Flume
          data={shots}
          keyExtractor={(shot) => shot.id}
          renderCell={renderShot}
          numColumns={columns}
          masonry
          inverted={inverted}
          contentContainerStyle={{ padding: pad }}
          columnWrapperStyle={{ gap: 8 }}
          style={{ flex: 1 }}
        />
      ) : (
        <Flume
          data={photos}
          keyExtractor={(p) => p.id}
          getItemType={(p) => p.kind}
          renderCell={renderPhoto}
          numColumns={columns}
          inverted={inverted}
          stickyHeaderIndices={headers}
          separator={lines === 'native' ? NATIVE_LINE : undefined}
          renderSeparatorCell={lines === 'worklet' ? renderPhotoSeparator : null}
          contentContainerStyle={gaps ? { padding: pad, gap: 8 } : { padding: pad }}
          columnWrapperStyle={gaps ? { gap: 8 } : undefined}
          style={{ flex: 1 }}
        />
      )}
    </View>
  );
}
