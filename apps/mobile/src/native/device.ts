import { reloadAppAsync } from 'expo';
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Network from 'expo-network';
import * as ScreenCapture from 'expo-screen-capture';
import * as SecureStore from 'expo-secure-store';
import { ExpoSpeechRecognitionModule as Speech } from 'expo-speech-recognition';
import { I18nManager, Platform } from 'react-native';
import type { Device } from './device.types';

const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const KEY = 'trustline.sealing.key';

const toBase64 = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};

async function sealingKey(make: boolean) {
  const held = await SecureStore.getItemAsync(KEY, options);
  if (held) return AESEncryptionKey.import(held, 'base64');
  if (!make) return null;
  const key = await AESEncryptionKey.generate(256);
  await SecureStore.setItemAsync(KEY, await key.encoded('base64'), options);
  return key;
}

export const device: Device = {
  feel(kind) {
    if (kind === 'tap') void Haptics.selectionAsync();
    else void Haptics.notificationAsync(kind === 'success' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
  },
  secret: {
    get: (key) => SecureStore.getItemAsync(key, options),
    set: (key, value) => SecureStore.setItemAsync(key, value, options),
    remove: (key) => SecureStore.deleteItemAsync(key, options),
  },
  sealed(name) {
    const file = () => new File(Paths.document, `${name}.bin`);
    return {
      async read() {
        const f = file();
        const key = f.exists ? await sealingKey(false) : null;
        if (!key) return null;
        const bytes = await aesDecryptAsync(AESSealedData.fromCombined(await f.text()), key, { output: 'bytes' });
        return new TextDecoder().decode(bytes);
      },
      async write(text) {
        const sealed = await aesEncryptAsync(toBase64(text), (await sealingKey(true))!);
        const f = file();
        if (!f.exists) f.create();
        f.write(await sealed.combined('base64'));
      },
      async clear() {
        const f = file();
        if (f.exists) f.delete();
      },
    };
  },
  biometrics: {
    // A face, a fingerprint, or only the phone's own code.
    available: async () => (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE,
    ask: async (reason, cancel) => (await LocalAuthentication.authenticateAsync({ promptMessage: reason, cancelLabel: cancel })).success,
  },
  async photo(from) {
    const asked = from === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : { granted: true };
    if (!asked.granted) return null;
    const picked = await (from === 'camera' ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync)({ mediaTypes: ['images'], exif: false, quality: 1 });
    const asset = picked.canceled ? null : picked.assets[0];
    if (!asset) return null;
    // Kept in memory only. The picker and the resizing each leave a copy in the app's own cache, the first with its
    // location: both go, whatever happens. The person's own photo is not touched.
    const copies = [asset.uri];
    try {
      const context = ImageManipulator.manipulate(asset.uri);
      if (Math.max(asset.width, asset.height) > 1600) context.resize(asset.width >= asset.height ? { width: 1600 } : { height: 1600 });
      const saved = await (await context.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
      copies.push(saved.uri);
      return { uri: `data:image/jpeg;base64,${saved.base64}`, name: `photo-${Date.now()}.jpg` };
    } finally {
      for (const uri of copies) {
        try {
          if (uri.startsWith(Paths.cache.uri)) new File(uri).delete();
        } catch {
          // Already gone.
        }
      }
    }
  },
  async listen(lang, heard, ended) {
    // On the phone only: what a member of staff says about an incident is not sent to a speech company.
    if (!Speech.isRecognitionAvailable() || !Speech.supportsOnDeviceRecognition()) return null;
    if (!(await Speech.requestPermissionsAsync()).granted) return null;
    const subscriptions = [
      Speech.addListener('result', (e) => heard(e.results[0]?.transcript ?? '')),
      Speech.addListener('end', () => finish()),
      Speech.addListener('error', () => finish()),
    ];
    const finish = () => {
      subscriptions.splice(0).forEach((s) => s.remove());
      ended();
    };
    Speech.start({ lang: { en: 'en-GB', ar: 'ar-SA', fr: 'fr-FR' }[lang], interimResults: true, continuous: true, requiresOnDeviceRecognition: true });
    return () => Speech.stop();
  },
  onConnection(changed) {
    const say = (s: Network.NetworkState) => changed(s.isConnected !== false && s.isInternetReachable !== false);
    void Network.getNetworkStateAsync().then(say, () => {});
    const subscription = Network.addNetworkStateListener(say);
    return () => subscription.remove();
  },
  protectScreen() {
    // Android hides the switcher's picture together with screenshots; iOS has its own cover.
    if (Platform.OS === 'android') void ScreenCapture.preventScreenCaptureAsync();
    else void ScreenCapture.enableAppSwitcherProtectionAsync();
  },
  setDirection(rtl) {
    if (I18nManager.isRTL === rtl) return false;
    I18nManager.allowRTL(rtl);
    I18nManager.forceRTL(rtl);
    return true;
  },
  restart: () => void reloadAppAsync(),
  uuid: randomUUID,
};
