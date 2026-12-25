// The phone, for the tests: what the app asks of it is kept in memory, and each request is counted.
jest.mock('../native/device', () => {
  const kept = new Map<string, string>();
  const connection = new Set();
  const phone = {
    canLock: false,
    kept,
    connection,
    device: {
      feel: jest.fn(),
      secret: { get: async (k: string) => kept.get(k) ?? null, set: async (k: string, v: string) => void kept.set(k, v), remove: async (k: string) => void kept.delete(k) },
      sealed: (name: string) => ({ read: async () => kept.get(name) ?? null, write: async (text: string) => void kept.set(name, text), clear: async () => void kept.delete(name) }),
      biometrics: { available: async () => phone.canLock, ask: async () => false },
      photo: async () => ({ uri: 'data:image/jpeg;base64,AA==', name: 'photo.jpg' }),
      listen: async () => null,
      onConnection: (changed: unknown) => {
        connection.add(changed);
        return () => connection.delete(changed);
      },
      protectScreen: jest.fn(),
      setDirection: () => false,
      restart: jest.fn(),
      uuid: () => `00000000-0000-4000-8000-${String(Math.random()).slice(2, 14).padEnd(12, '0')}`,
    },
  };
  return phone;
});
jest.mock('expo-camera', () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: true }, jest.fn()] }));
jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual('react-native-safe-area-context/jest/mock').default }));
// Animations run outside act(): their steps are not what the tests look at.
const { error } = console;
console.error = (...args: unknown[]) => (String(args[0]).includes('not wrapped in act') ? undefined : error(...args));
