import { useRouter } from 'expo-router';
import { AuthGateView } from '../src/components/auth/AuthGateView';

export default function AuthScreen() {
  const router = useRouter();
  return (
    <AuthGateView
      allowBack
      onDone={() => {
        if (router.canGoBack()) {
          router.back();
        } else {
          router.replace('/(tabs)/dashboard');
        }
      }}
    />
  );
}
