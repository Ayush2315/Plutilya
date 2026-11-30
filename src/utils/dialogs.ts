import { Alert, Platform } from 'react-native';

export interface ConfirmDialogRequest {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
}

interface DialogHandlers {
  onNotice: (title: string, message: string) => void;
  onConfirm: (req: ConfirmDialogRequest) => void;
}

let _handlers: DialogHandlers | null = null;

/** Called by ViceFeedbackProvider so notices & confirmations use the in-app Vice UI. */
export function registerDialogHandlers(handlers: DialogHandlers | null): void {
  _handlers = handlers;
}

/**
 * Cross-platform notice banner/alert.
 * Uses the in-app Vice UI when mounted, falling back to browser/native alerts.
 */
export function showNotice(title: string, message: string): void {
  if (_handlers) {
    _handlers.onNotice(title, message);
    return;
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.alert(message ? `${title}: ${message}` : title);
    return;
  }
  Alert.alert(title, message);
}

/**
 * Cross-platform confirmation dialog.
 * Uses the in-app Vice City modal on both Web & Native when mounted!
 */
export function confirmAction(
  title: string,
  message: string,
  onConfirm: () => void | Promise<void>,
  confirmLabel = 'Delete',
): void {
  if (_handlers) {
    _handlers.onConfirm({ title, message, confirmLabel, onConfirm });
    return;
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}`)) {
      void onConfirm();
    }
    return;
  }

  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: confirmLabel,
      style: 'destructive',
      onPress: () => {
        void onConfirm();
      },
    },
  ]);
}
