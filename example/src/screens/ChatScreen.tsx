import { LegendList } from '@legendapp/list/react-native';
import { FlashList } from '@shopify/flash-list';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type HostInstance,
  Keyboard,
  KeyboardAvoidingView,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';
import { Flume, type FlumeRef, type PressInfo } from 'react-native-flume';
import {
  accentColor,
  type Chat,
  dayIndices,
  makeChats,
  makeRenderCell,
  makeRenderSeparatorCell,
} from '../chat';
import { ChatBubble, TypingIndicator } from '../chatRows';
import { useScrollStatus } from '../scrollStatus';

function blockJs(ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Busy loop: the list must keep binding while the JS thread is stuck here.
  }
}

// A seeded Fisher-Yates, so a shuffle is reproducible from its seed.
function shuffle<T>(items: readonly T[], seed: number): T[] {
  const out = items.slice();
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = Math.floor((s / 2147483648) * (i + 1));
    const swapped = out[i] as T;
    out[i] = out[j] as T;
    out[j] = swapped;
  }
  return out;
}

function newChat(n: number, text = `New message ${n}`): Chat {
  return {
    id: `new${n}`,
    kind: 'message',
    text,
    time: '12:00',
    avatar: `https://i.pravatar.cc/80?img=${(n % 20) + 21}`,
  };
}

// Adds lines to one message by key, the way a streamed reply grows.
function grow(chats: readonly Chat[], id: string, lines: string[]): Chat[] {
  const index = chats.findIndex((c) => c.id === id);
  const target = chats[index];
  if (target === undefined) return chats.slice();
  const out = chats.slice();
  out[index] = { ...target, text: [target.text, ...lines].join('\n') };
  return out;
}

// Newest first, whatever the mode. The counters live with the list so queued presses never reuse an id.
type ListState = { chats: Chat[]; seed: number; added: number; older: number; streamed: number };

const cycle = <T,>(all: readonly T[], value: T): T =>
  all[(all.indexOf(value) + 1) % all.length] ?? value;

const IMPLS = ['Flume', 'FlashList', 'LegendList'] as const;
type Impl = (typeof IMPLS)[number];
// Inverted keeps the newest at index 0. Upright opens at its end with the newest last, and
// from bottom adds startRenderingFromBottom (alignItemsAtEnd on LegendList).
const MODES = ['inverted', 'upright', 'from bottom'] as const;
type Mode = (typeof MODES)[number];
const ROWS = ['worklet', 'React'] as const;
type Rows = (typeof ROWS)[number];
const LINES = ['native', 'worklet', 'both'] as const;
type Lines = (typeof LINES)[number];

const NATIVE_LINE = { size: 1, color: '#dddddd', insetStart: 64 };
const FOLLOW_THRESHOLD = 0.2;
// FlashList's top threshold, in points.
const TOP_THRESHOLD = 10;

const toast = (message: string) => {
  if (Platform.OS === 'android') ToastAndroid.show(message, ToastAndroid.SHORT);
};

const keyOf = (c: Chat) => c.id;
const typeOf = (c: Chat) => c.kind;
const renderBubble = ({ item }: { item: Chat }) => <ChatBubble item={item} />;

type Scroller = {
  scrollToEnd(params?: { animated?: boolean }): unknown;
  scrollToIndex(params: { index: number }): unknown;
  scrollToOffset(params: { offset: number }): unknown;
};

// What the readout shows, written by the list's events and read on a timer so the screen never re-renders per frame.
type Metrics = { offset: number; content: number; viewport: number };

function Readout({ metrics, inverted }: { metrics: Metrics; inverted: boolean }) {
  const [shown, setShown] = useState('');
  useEffect(() => {
    const timer = setInterval(() => {
      const { offset, content, viewport } = metrics;
      // The distance to the visual bottom, where the newest message sits.
      const distance = inverted ? offset : content - offset - viewport;
      setShown(
        `to end ${distance.toFixed(1)}, list ${viewport.toFixed(1)}, content ${content.toFixed(1)}`,
      );
    }, 250);
    return () => clearInterval(timer);
  }, [metrics, inverted]);
  return <Text style={{ fontSize: 12, color: '#555555' }}>{shown}</Text>;
}

// Labels never change length and the first row has fixed widths, so scripted taps keep their places.
function Chip({
  title,
  onPress,
  on = false,
  wide = false,
}: {
  title: string;
  onPress: () => void;
  on?: boolean;
  wide?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: wide ? '23%' : undefined,
        alignItems: 'center',
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: '#0066ff',
        backgroundColor: on ? '#0066ff' : pressed ? '#d6e6ff' : 'transparent',
      })}
    >
      <Text numberOfLines={1} style={{ fontSize: 13, color: on ? '#ffffff' : '#0066ff' }}>
        {title}
      </Text>
    </Pressable>
  );
}

export default function ChatScreen() {
  const ref = useRef<FlumeRef>(null);
  const otherRef = useRef<Scroller>(null);
  const [scrolled, track] = useScrollStatus();
  const [impl, setImpl] = useState<Impl>('Flume');
  const [mode, setMode] = useState<Mode>('inverted');
  const [rows, setRows] = useState<Rows>('worklet');
  const [follow, setFollow] = useState(true);
  const [topFollow, setTopFollow] = useState(false);
  const [typing, setTyping] = useState(false);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [dark, setDark] = useState(false);
  const [mounted, setMounted] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [draft, setDraft] = useState('');
  const [top, setTop] = useState(0);
  const root = useRef<HostInstance>(null);
  const metrics = useRef<Metrics>({ offset: 0, content: 0, viewport: 0 }).current;
  const [list, setList] = useState<ListState>(() => ({
    chats: makeChats(),
    seed: 1,
    added: 0,
    older: 0,
    streamed: 0,
  }));
  const inverted = mode === 'inverted';
  const renderCell = useMemo(() => makeRenderCell(dark), [dark]);
  // Native hairlines from the separator prop, a worklet that draws each one next to its rows, or both.
  const [lines, setLines] = useState<Lines>('native');
  // Flume animates rows on data changes by default. Off holds every change still.
  const [animate, setAnimate] = useState(true);
  const [columns, setColumns] = useState(1);
  const renderSeparatorCell = useMemo(() => makeRenderSeparatorCell(dark), [dark]);
  // The newest message carries the end mark. Upright lists show the newest last.
  const shown = useMemo(() => {
    const marked = list.chats.map((c, i) => (i === 0 ? { ...c, last: true } : c));
    return inverted ? marked : marked.reverse();
  }, [list.chats, inverted]);
  const sticky = useMemo(() => dayIndices(shown), [shown]);

  // One line every 50 ms on the message that was newest when Stream was pressed.
  useEffect(() => {
    if (streaming === null) return;
    const timer = setInterval(() => {
      setList((s) => ({
        ...s,
        chats: grow(s.chats, streaming, [`streamed line ${s.streamed + 1}`]),
        streamed: s.streamed + 1,
      }));
    }, 50);
    return () => clearInterval(timer);
  }, [streaming]);

  const onPress = ({ item, id }: PressInfo<Chat>) =>
    toast(id === 'like' ? `like ${item.id}` : `open ${item.id}`);
  const onLongPress = ({ item }: PressInfo<Chat>) => toast(`long ${item.id}`);
  const onRefresh = () => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 1000);
  };
  // Older messages join the end of the newest-first array: the visual top in every mode.
  // Three batches, then the history is complete and a pull from the oldest end can refresh.
  const loadOlder = () => {
    setList((s) => {
      if (s.older >= 3) return s;
      toast(`older loaded ${s.older + 1}`);
      return {
        ...s,
        chats: [...s.chats, ...makeChats(100, 1000 + s.older * 100)],
        older: s.older + 1,
      };
    });
  };
  const send = (text?: string) =>
    setList((s) => ({ ...s, chats: [newChat(s.added, text), ...s.chats], added: s.added + 1 }));
  const scroller = (): Scroller | null => (impl === 'Flume' ? ref.current : otherRef.current);
  const scroll = (name: string, result: unknown) => {
    if (result instanceof Promise) track(name, result as Promise<void>);
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const n = e.nativeEvent;
    metrics.offset = n.contentOffset.y;
    metrics.content = n.contentSize.height;
    metrics.viewport = n.layoutMeasurement.height;
  };
  const onContentSizeChange = (_width: number, height: number) => {
    metrics.content = height;
  };
  const onLayout = (e: LayoutChangeEvent) => {
    metrics.viewport = e.nativeEvent.layout.height;
  };
  const events = { onScroll, onContentSizeChange, onLayout };
  // The typing indicator is the list component at the visual bottom: the header when inverted.
  const header = typing && inverted ? TypingIndicator : undefined;
  const footer = typing && !inverted ? TypingIndicator : undefined;
  const listKey = `${impl}-${mode}-${rows}-${columns}`;

  const renderList = () => {
    if (impl === 'FlashList') {
      return (
        <FlashList
          key={listKey}
          ref={otherRef as never}
          data={shown}
          renderItem={renderBubble}
          keyExtractor={keyOf}
          getItemType={typeOf}
          inverted={inverted}
          initialScrollIndex={mode === 'upright' ? shown.length - 1 : undefined}
          maintainVisibleContentPosition={{
            autoscrollToBottomThreshold: follow ? FOLLOW_THRESHOLD : undefined,
            autoscrollToTopThreshold: topFollow ? TOP_THRESHOLD : undefined,
            startRenderingFromBottom: mode === 'from bottom',
          }}
          ListHeaderComponent={header}
          ListFooterComponent={footer}
          {...events}
        />
      );
    }
    if (impl === 'LegendList') {
      if (inverted) {
        return (
          <Text style={{ padding: 16, color: '#555555' }}>
            LegendList has no inverted prop. Pick upright or from bottom.
          </Text>
        );
      }
      return (
        <LegendList
          key={listKey}
          ref={otherRef as never}
          data={shown}
          renderItem={renderBubble}
          keyExtractor={keyOf}
          getItemType={typeOf}
          recycleItems
          maintainVisibleContentPosition
          alignItemsAtEnd={mode === 'from bottom'}
          initialScrollAtEnd
          maintainScrollAtEnd={follow}
          ListFooterComponent={footer}
          style={{ flex: 1 }}
          {...events}
        />
      );
    }
    const cells =
      rows === 'worklet'
        ? {
            renderCell,
            renderSeparatorCell: lines === 'native' ? null : renderSeparatorCell,
          }
        : { renderItem: renderBubble };
    return (
      <Flume
        key={listKey}
        ref={ref}
        data={shown}
        keyExtractor={keyOf}
        getItemType={typeOf}
        {...cells}
        inverted={inverted}
        initialScrollAtEnd={mode === 'upright'}
        stickyHeaderIndices={sticky}
        separator={lines === 'worklet' ? undefined : NATIVE_LINE}
        maintainVisibleContentPosition={{
          autoscrollToBottomThreshold: follow ? FOLLOW_THRESHOLD : undefined,
          autoscrollToTopThreshold: topFollow ? TOP_THRESHOLD : undefined,
          startRenderingFromBottom: mode === 'from bottom',
        }}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        refreshing={refreshing}
        refreshControl={{ tintColor: accentColor(dark) }}
        onRefresh={onRefresh}
        onEndReached={inverted ? loadOlder : undefined}
        onStartReached={inverted ? undefined : loadOlder}
        onPress={onPress}
        onLongPress={onLongPress}
        itemAnimations={animate}
        numColumns={columns}
        style={{ flex: 1 }}
        {...events}
      />
    );
  };

  return (
    <View
      ref={root}
      style={{ flex: 1 }}
      onLayout={() => root.current?.measureInWindow((_x, y) => setTop(y))}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="padding"
        // KeyboardAvoidingView compares its own frame with the keyboard's screen position.
        keyboardVerticalOffset={top}
      >
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: 6,
            padding: 6,
          }}
        >
          <Chip wide title={impl} onPress={() => setImpl((v) => cycle(IMPLS, v))} />
          <Chip wide title={mode} onPress={() => setMode((v) => cycle(MODES, v))} />
          <Chip
            wide
            title={impl === 'Flume' ? rows : 'React'}
            onPress={() => impl === 'Flume' && setRows((v) => cycle(ROWS, v))}
          />
          <Chip wide title="Follow" on={follow} onPress={() => setFollow((f) => !f)} />
          <Chip title="New message" onPress={() => send()} />
          <Chip
            title="Stream"
            on={streaming !== null}
            onPress={() => setStreaming((s) => (s === null ? (list.chats[0]?.id ?? null) : null))}
          />
          <Chip
            title="Burst"
            onPress={() =>
              setList((s) => {
                const id = s.chats[0]?.id;
                if (id === undefined) return s;
                const lines = Array.from({ length: 20 }, (_, i) => `burst line ${i + 1}`);
                return { ...s, chats: grow(s.chats, id, lines) };
              })
            }
          />
          <Chip title="Typing" on={typing} onPress={() => setTyping((t) => !t)} />
          <Chip title="Block JS 3 s" onPress={() => blockJs(3000)} />
          <Chip title="To end" onPress={() => scroll('To end', scroller()?.scrollToEnd())} />
          <Chip
            title="To 500"
            onPress={() => scroll('To 500', scroller()?.scrollToIndex({ index: 500 }))}
          />
          <Chip
            title="To top"
            onPress={() => scroll('To top', scroller()?.scrollToOffset({ offset: 0 }))}
          />
          <Chip
            title="Newest"
            // The visual bottom: offset 0 when inverted, the content end otherwise.
            onPress={() =>
              scroll(
                'Newest',
                inverted ? scroller()?.scrollToOffset({ offset: 0 }) : scroller()?.scrollToEnd(),
              )
            }
          />
          <Chip
            title="Shuffle"
            onPress={() =>
              setList((s) => ({ ...s, chats: shuffle(s.chats, s.seed), seed: s.seed + 1 }))
            }
          />
          <Chip
            title="Remove first"
            onPress={() => setList((s) => ({ ...s, chats: s.chats.slice(1) }))}
          />
          <Chip title="Mounted" on={mounted} onPress={() => setMounted((m) => !m)} />
          <Chip title="Theme" on={dark} onPress={() => setDark((d) => !d)} />
          <Chip title="Animate" on={animate} onPress={() => setAnimate((a) => !a)} />
          <Chip title={`Lines ${lines}`} onPress={() => setLines((v) => cycle(LINES, v))} />
          <Chip
            title="2 columns"
            on={columns === 2}
            onPress={() => setColumns((c) => (c === 1 ? 2 : 1))}
          />
          <Chip title="Top 10" on={topFollow} onPress={() => setTopFollow((t) => !t)} />
        </View>
        <View style={{ paddingHorizontal: 12, paddingBottom: 4 }}>
          <Text style={{ fontSize: 12, color: '#555555' }}>{scrolled}</Text>
          <Readout metrics={metrics} inverted={inverted} />
        </View>
        {mounted ? renderList() : <View style={{ flex: 1 }} />}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8 }}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Message"
            onSubmitEditing={() => {
              // Return on an empty field hides the keyboard, so a capture can close it.
              if (draft.trim() === '') return Keyboard.dismiss();
              send(draft.trim());
              setDraft('');
            }}
            submitBehavior="submit"
            style={{
              flex: 1,
              borderWidth: 1,
              borderColor: '#cccccc',
              borderRadius: 18,
              paddingHorizontal: 14,
              paddingVertical: 8,
              fontSize: 16,
            }}
          />
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
