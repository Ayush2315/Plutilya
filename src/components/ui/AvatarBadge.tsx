import { View, Text, StyleSheet } from 'react-native';

const AVATAR_PALETTE = [
  '#7C5CFC',
  '#F59E0B',
  '#06B6D4',
  '#10B981',
  '#A855F7',
  '#EC4899',
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function getColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

interface AvatarBadgeProps {
  name: string;
  size?: number;
}

export function AvatarBadge({ name, size = 38 }: AvatarBadgeProps) {
  const color = getColor(name);
  const initials = getInitials(name);

  return (
    <View
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: `${color}22`,
          borderColor: `${color}55`,
        },
      ]}
    >
      <Text style={[styles.initials, { color, fontSize: Math.round(size * 0.36) }]}>
        {initials}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  initials: {
    fontWeight: '800',
    letterSpacing: 0.4,
  },
});
