import { memo } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { type Chat, END_MARK, MARK_HEIGHT, TYPING_MARK } from './chat';

// React twin of the chat worklet cell, for the React rows of Flume, FlashList and LegendList.
export const ChatBubble = memo(function ChatBubble({ item }: { item: Chat }) {
  if (item.kind === 'day') {
    return (
      <View style={styles.day}>
        <View style={styles.chip}>
          <Text style={styles.dayText}>{item.text}</Text>
        </View>
      </View>
    );
  }
  return (
    <View style={styles.bubble}>
      <View style={styles.row}>
        <Image source={{ uri: item.avatar }} style={styles.avatar} />
        {item.kind === 'voice' ? (
          <View style={styles.voice}>
            <Text style={styles.play}>▶</Text>
            <View style={styles.track} />
            <Text style={styles.time}>{item.duration ?? ''}</Text>
          </View>
        ) : (
          <View style={styles.body}>
            <Text style={styles.message}>{item.text}</Text>
            <Text style={styles.time}>{item.time}</Text>
          </View>
        )}
        <Pressable style={styles.like}>
          <Text style={styles.accent}>Like</Text>
        </Pressable>
      </View>
      {item.last ? <View style={styles.endMark} /> : null}
    </View>
  );
});

// The typing indicator sits at the visual bottom as a list component, with its own mark under it.
export function TypingIndicator() {
  return (
    <View style={styles.bubble}>
      <Text style={styles.typing}>Someone is typing...</Text>
      <View style={styles.typingMark} />
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: { backgroundColor: '#ffffff' },
  row: { flexDirection: 'row', padding: 12, gap: 12, alignItems: 'center' },
  avatar: { width: 40, height: 40, borderRadius: 20 },
  voice: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  play: { fontSize: 18, color: '#0066ff' },
  track: { flex: 1, height: 4, borderRadius: 2, backgroundColor: '#dddddd' },
  body: { flex: 1 },
  message: { fontSize: 16, color: '#111111' },
  time: { fontSize: 12, color: '#666666' },
  like: { padding: 8 },
  accent: { color: '#0066ff', fontWeight: '600' },
  day: { alignItems: 'center', paddingVertical: 6, backgroundColor: '#f2f2f2' },
  chip: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, backgroundColor: '#dddddd' },
  dayText: { fontSize: 12, fontWeight: '600', color: '#666666' },
  typing: { paddingHorizontal: 16, paddingVertical: 10, fontSize: 14, color: '#666666' },
  endMark: { height: MARK_HEIGHT, backgroundColor: END_MARK },
  typingMark: { height: MARK_HEIGHT, backgroundColor: TYPING_MARK },
});
