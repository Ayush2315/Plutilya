import { Platform, Share } from 'react-native';
import { showNotice } from './dialogs';

/**
 * Returns a WhatsApp deep-link URL pre-filled with the given message.
 */
export function getWhatsAppShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

/**
 * Opens a pre-filled WhatsApp Web/App share link in a new browser tab.
 */
export function openWhatsAppWeb(message: string): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.open(getWhatsAppShareUrl(message), '_blank', 'noopener,noreferrer');
  }
}

/**
 * Cross-platform text share helper:
 * - Native: uses React Native Share sheet
 * - Web: uses Web Share API on mobile browsers, or copies to clipboard + shows Vice toast on desktop
 */
export async function shareText(
  message: string,
  title = 'Plutilya',
): Promise<void> {
  if (Platform.OS !== 'web') {
    await Share.share({ message, title });
    return;
  }

  const isMobileWeb =
    typeof navigator !== 'undefined' &&
    /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

  if (
    isMobileWeb &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      await navigator.share({ title, text: message });
      return;
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(message);
      showNotice('Copied to Clipboard', 'Paste straight into WhatsApp or SMS!');
      return;
    } catch {
      // Fall through to WhatsApp link
    }
  }

  openWhatsAppWeb(message);
  showNotice('Opening WhatsApp', 'Ready to send your Plutilya bill summary.');
}
