import { useCallback, useRef, useState } from 'react';
import { Platform, type GestureResponderEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { showNotice } from '../../utils/dialogs';

export function usePullRefresh(loadLocal: () => Promise<void>, sync?: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const running = useRef(false);
  const top = useRef(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const refresh = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setRefreshing(true);
    try {
      await loadLocal();
      if (sync) {
        await sync();
        await loadLocal();
      }
    } catch (error) {
      showNotice('Could not refresh', error instanceof Error ? error.message : 'Try again in a moment.');
    } finally {
      running.current = false;
      setRefreshing(false);
    }
  }, [loadLocal, sync]);

  const webTouch = Platform.OS === 'web' ? {
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => { top.current = event.nativeEvent.contentOffset.y; },
    onTouchStart: (event: GestureResponderEvent) => {
      const { touches } = event.nativeEvent;
      const touch = touches[0];
      start.current = top.current <= 0 && touches.length === 1 ? { x: touch.pageX, y: touch.pageY } : null;
    },
    onTouchEnd: (event: GestureResponderEvent) => {
      const origin = start.current;
      start.current = null;
      const touch = event.nativeEvent.changedTouches[0];
      if (!origin || !touch || top.current > 0) return;
      const distance = touch.pageY - origin.y;
      if (distance > 70 && distance > Math.abs(touch.pageX - origin.x)) void refresh();
    },
    onTouchCancel: () => { start.current = null; },
  } : {};
  return { refreshing, refresh, webTouch };
}
