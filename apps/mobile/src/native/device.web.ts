import type { Device } from './device.types';
import { samplePhoto, sampleSpeech } from '../demo/samples';

/**
 * The preview's phone: a browser page may use neither the camera nor the
 * microphone, so both are played with samples, and nothing is stored.
 */
const kept = new Map<string, string>();
const sealed = new Map<string, string>();
const connection = new Set<(online: boolean) => void>();
export const previewConnection = (online: boolean) => connection.forEach((c) => c(online));

export const device: Device = {
  feel: () => {},
  secret: {
    get: async (key) => kept.get(key) ?? null,
    set: async (key, value) => void kept.set(key, value),
    remove: async (key) => void kept.delete(key),
  },
  sealed: (name) => ({ read: async () => sealed.get(name) ?? null, write: async (text) => void sealed.set(name, text), clear: async () => void sealed.delete(name) }),
  biometrics: { available: async () => true, ask: async () => true },
  photo: async () => ({ uri: samplePhoto, name: `photo-${Date.now()}.png` }),
  async listen(lang, heard, ended) {
    const words = sampleSpeech[lang].split(' ');
    let n = 0;
    const timer = setInterval(() => {
      heard(words.slice(0, ++n).join(' '));
      if (n >= words.length) stop();
    }, 170);
    const stop = () => {
      clearInterval(timer);
      ended();
    };
    return stop;
  },
  onConnection(changed) {
    connection.add(changed);
    return () => void connection.delete(changed);
  },
  protectScreen: () => {},
  setDirection: () => false,
  restart: () => {},
  uuid: () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)),
};
