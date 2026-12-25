import '@expo/metro-runtime';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';

// Written out, not read from config.ts, so that the build can see it: the invented data never enters the real app.
if (process.env.EXPO_PUBLIC_PREVIEW === '1') {
  registerRootComponent((require('./src/demo/preview') as typeof import('./src/demo/preview')).Preview);
} else {
  void SplashScreen.preventAutoHideAsync().catch(() => {});
  registerRootComponent((require('./src/App') as typeof import('./src/App')).App);
}
