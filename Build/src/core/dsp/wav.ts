import type { AudioChunk } from "../types";
import { mixAudioChunks } from "../audio";
import { elementAt, finiteInRange, integerInRange } from "../validation";

const HEADER_BYTES = 44;
const BYTES_PER_SAMPLE = 2;
const MAX_RIFF_SIZE = 0xffffffff;
const MAX_SAMPLE_RATE = 192000;
const FORMAT_PCM = 1;
const FORMAT_IEEE_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xfffe;

export interface DecodedAudio {
  sampleRate: number;
  channels: 1 | 2;
  data: Float32Array[];
}

function readStr(view: DataView, offset: number, length: number): string {
  let result = "";
  for (let i = 0; i < length; i++) result += String.fromCharCode(view.getUint8(offset + i));
  return result;
}

function sampleFromInt(value: number, bits: number): number {
  return value / (bits === 8 ? 128 : 2 ** (bits - 1));
}

export function decodeWav(source: ArrayBuffer | Uint8Array): DecodedAudio {
  const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
  if (bytes.byteLength < 12) throw new TypeError("WAV is shorter than the RIFF header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readStr(view, 0, 4) !== "RIFF" || readStr(view, 8, 4) !== "WAVE") throw new TypeError("Not a RIFF/WAVE file");

  let fmtOffset = -1;
  let fmtSize = 0;
  let dataOffset = -1;
  let dataSize = 0;
  for (let offset = 12; offset + 8 <= bytes.byteLength; ) {
    const id = readStr(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > bytes.byteLength) throw new RangeError("WAV chunk extends past the end of the file");
    if (id === "fmt " && fmtOffset < 0) {
      fmtOffset = start;
      fmtSize = size;
    } else if (id === "data" && dataOffset < 0) {
      dataOffset = start;
      dataSize = size;
    }
    offset = start + size + (size % 2);
  }
  if (fmtOffset < 0 || fmtSize < 16) throw new TypeError("WAV is missing a valid fmt chunk");
  if (dataOffset < 0) throw new TypeError("WAV is missing a data chunk");

  let format = view.getUint16(fmtOffset, true);
  if (format === FORMAT_EXTENSIBLE) {
    if (fmtSize < 40) throw new TypeError("WAVE_FORMAT_EXTENSIBLE fmt chunk is too short");
    format = view.getUint16(fmtOffset + 24, true);
  }
  if (format !== FORMAT_PCM && format !== FORMAT_IEEE_FLOAT) throw new TypeError("Unsupported WAV encoding");
  const channels = view.getUint16(fmtOffset + 2, true);
  if (channels !== 1 && channels !== 2) throw new TypeError("WAV must be mono or stereo");
  const sampleRate = view.getUint32(fmtOffset + 4, true);
  integerInRange(sampleRate, "WAV sampleRate", 8000, MAX_SAMPLE_RATE);
  const byteRate = view.getUint32(fmtOffset + 8, true);
  const blockAlign = view.getUint16(fmtOffset + 12, true);
  const bits = view.getUint16(fmtOffset + 14, true);
  const expectedBits = format === FORMAT_IEEE_FLOAT ? [32] : [8, 16, 24, 32];
  if (!expectedBits.includes(bits)) throw new TypeError("Unsupported WAV bit depth");
  if (blockAlign !== (channels * bits) / 8 || byteRate !== sampleRate * blockAlign) {
    throw new TypeError("WAV fmt chunk has inconsistent block alignment or byte rate");
  }

  const frames = Math.floor(dataSize / blockAlign);
  const data = Array.from({ length: channels }, () => new Float32Array(frames));
  const bytesPerSample = bits / 8;
  for (let frame = 0; frame < frames; frame++) {
    const frameStart = dataOffset + frame * blockAlign;
    for (let channel = 0; channel < channels; channel++) {
      const pos = frameStart + channel * bytesPerSample;
      let value: number;
      if (format === FORMAT_IEEE_FLOAT) {
        value = view.getFloat32(pos, true);
        if (!Number.isFinite(value)) throw new TypeError("WAV contains a non-finite sample");
      } else if (bits === 8) {
        value = sampleFromInt(view.getUint8(pos) - 128, 8);
      } else if (bits === 16) {
        value = sampleFromInt(view.getInt16(pos, true), 16);
      } else if (bits === 24) {
        const raw = view.getUint8(pos) | (view.getUint8(pos + 1) << 8) | (view.getUint8(pos + 2) << 16);
        value = sampleFromInt(raw & 0x800000 ? raw - 0x1000000 : raw, 24);
      } else {
        value = sampleFromInt(view.getInt32(pos, true), 32);
      }
      elementAt(data, channel)[frame] = value;
    }
  }
  return { sampleRate, channels, data };
}

export function encodeWav(chunks: AudioChunk[], gain = 1): ArrayBuffer {
  finiteInRange(gain, "gain", 0);
  const mixed = mixAudioChunks(chunks, 1);
  const { sampleRate, channels, data } = mixed;
  const frames = elementAt(data, 0).length;
  const dataBytes = frames * channels * BYTES_PER_SAMPLE;
  integerInRange(dataBytes + HEADER_BYTES - 8, "RIFF size", 0, MAX_RIFF_SIZE);
  integerInRange(sampleRate * channels * BYTES_PER_SAMPLE, "WAV byte rate", 1, MAX_RIFF_SIZE);
  const buffer = new ArrayBuffer(HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);

  function writeStr(offset: number, str: string): void {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  }

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * BYTES_PER_SAMPLE, true);
  view.setUint16(32, channels * BYTES_PER_SAMPLE, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = HEADER_BYTES;
  for (let i = 0; i < frames; i++) {
    for (const channel of data) {
      const sample = Math.max(-1, Math.min(1, elementAt(channel, i) * gain));
      view.setInt16(offset, Math.round(sample * (sample < 0 ? 0x8000 : 0x7fff)), true);
      offset += BYTES_PER_SAMPLE;
    }
  }
  return buffer;
}
