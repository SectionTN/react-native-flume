import { Pressable, Text } from 'react-native';

// A small button of a tab's toolbar, filled while what it stands for is on.
export function Chip({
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
