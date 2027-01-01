import { elementAt, integerInRange } from "../validation";
import type { DecodedAudio } from "./wav";

const KERNEL_RADIUS = 16;
const MIN_SAMPLE_RATE = 8000;
const MAX_SAMPLE_RATE = 192000;

function kernel(t: number, cutoff: number, radius: number): number {
  if (Math.abs(t) >= radius) return 0;
  const window = 0.42 + 0.5 * Math.cos((Math.PI * t) / radius) + 0.08 * Math.cos((2 * Math.PI * t) / radius);
  if (t === 0) return cutoff;
  const piT = Math.PI * t;
  return (Math.sin(piT * cutoff) / piT) * window;
}

export function resampleAudio(audio: DecodedAudio, sampleRate: number, frameCount?: number): DecodedAudio {
  integerInRange(audio.sampleRate, "source sampleRate", MIN_SAMPLE_RATE, MAX_SAMPLE_RATE);
  integerInRange(sampleRate, "target sampleRate", MIN_SAMPLE_RATE, MAX_SAMPLE_RATE);
  integerInRange(audio.channels, "channels", 1, 2);
  if (audio.data.length !== audio.channels) throw new RangeError("Audio channel count does not match its data");
  const inputFrames = elementAt(audio.data, 0).length;
  for (const channel of audio.data) {
    if (channel.length !== inputFrames) throw new RangeError("Audio channels must have equal lengths");
  }
  const ratio = audio.sampleRate / sampleRate;
  const naturalFrames = ratio === 1 ? inputFrames : Math.round(inputFrames / ratio);
  const frames = frameCount === undefined ? naturalFrames : integerInRange(frameCount, "frame count", 0, Number.MAX_SAFE_INTEGER);
  const data = audio.data.map(() => new Float32Array(frames));

  if (ratio === 1) {
    for (const [index, channel] of audio.data.entries()) {
      elementAt(data, index).set(channel.subarray(0, Math.min(frames, channel.length)));
    }
    return { sampleRate, channels: audio.channels, data };
  }

  const cutoff = Math.min(1, 1 / ratio);
  const radius = KERNEL_RADIUS * Math.max(1, ratio);
  for (let i = 0; i < Math.min(frames, naturalFrames); i++) {
    const position = (i + 0.5) * ratio - 0.5;
    const first = Math.max(0, Math.ceil(position - radius));
    const last = Math.min(inputFrames - 1, Math.floor(position + radius));
    let weightSum = 0;
    const weights = new Float64Array(last - first + 1);
    for (let k = first; k <= last; k++) {
      const weight = kernel(position - k, cutoff, radius);
      weights[k - first] = weight;
      weightSum += weight;
    }
    if (Math.abs(weightSum) < 1e-9) continue;
    for (const [channelIndex, channel] of audio.data.entries()) {
      let sum = 0;
      for (let k = first; k <= last; k++) {
        const sourceIndex = Math.max(0, Math.min(inputFrames - 1, k));
        sum += elementAt(channel, sourceIndex) * elementAt(weights, k - first);
      }
      const output = elementAt(data, channelIndex);
      output[i] = sum / weightSum;
    }
  }
  return { sampleRate, channels: audio.channels, data };
}
