import { api } from '../api/client';

/** Every open readout and profile shares one request per pointer sample. */
const consumers = new Map();

export function registerSampler(id, consumer) {
  consumers.set(id, consumer);
  return () => {
    if (consumers.get(id) === consumer) consumers.delete(id);
  };
}

export function decodeCut(text) {
  const binary = atob(text), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

/** Returns callbacks so a rejected (superseded) sample never reaches a view. */
export async function sampleCursor(position, signal) {
  const jobs = [];
  for (const consumer of consumers.values()) {
    const item = consumer.request(position);
    if (item) jobs.push({ consumer, item });
  }
  if (!jobs.length) return [];
  const result = await api.cursor({
    items: jobs.slice(0, 16).map(({ item }) => ({
      image_id: item.image_id, product: item.product, x: item.x, y: item.y, cuts: item.cuts || [],
    })),
  }, signal);
  return result.items.map((sample, i) => () => {
    const { consumer, item } = jobs[i];
    if (consumers.get(consumer.id) === consumer) consumer.accept(sample, item);
  });
}
export const applySamples = callbacks => callbacks.forEach(callback => callback());
