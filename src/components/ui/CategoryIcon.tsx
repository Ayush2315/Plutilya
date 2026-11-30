import { View, StyleSheet } from 'react-native';
import { Utensils, ShoppingBag, Car, Sparkles } from 'lucide-react-native';
import { getCategoryTheme } from '../../theme/theme';

interface CategoryIconProps {
  category: string;
  size?: 'sm' | 'md' | 'lg';
}

const DIMENSIONS = {
  sm: { box: 32, icon: 16, radius: 10 },
  md: { box: 40, icon: 19, radius: 12 },
  lg: { box: 48, icon: 22, radius: 14 },
};

export function CategoryIcon({ category, size = 'md' }: CategoryIconProps) {
  const theme = getCategoryTheme(category);
  const dim = DIMENSIONS[size];
  const key = category.toLowerCase();

  const IconComp =
    key === 'food'
      ? Utensils
      : key === 'shopping'
        ? ShoppingBag
        : key === 'travel'
          ? Car
          : Sparkles;

  return (
    <View
      style={[
        styles.box,
        {
          width: dim.box,
          height: dim.box,
          borderRadius: dim.radius,
          backgroundColor: theme.bg,
          borderColor: `${theme.color}33`,
        },
      ]}
    >
      <IconComp size={dim.icon} color={theme.color} strokeWidth={2.2} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
});
