import { View, StyleSheet } from 'react-native';
import { Utensils, ShoppingBag, Car, Sparkles } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';

interface CategoryIconProps {
  category: string;
  size?: 'sm' | 'md' | 'lg';
}

const DIMENSIONS = {
  sm: { box: 32, icon: 16, radius: 8 },
  md: { box: 40, icon: 19, radius: 10 },
  lg: { box: 48, icon: 22, radius: 12 },
};

export function CategoryIcon({ category, size = 'md' }: CategoryIconProps) {
  const { theme, getCatTheme } = useTheme();
  const catTheme = getCatTheme(category);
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
          backgroundColor: catTheme.color,
          borderColor: theme.ctaBorder,
        },
      ]}
    >
      <IconComp size={dim.icon} color={catTheme.iconInk} strokeWidth={2.4} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
});
