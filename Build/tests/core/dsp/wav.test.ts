import { decodeWav, encodeWav } from "../../../src/core/dsp/wav";
import type { AudioChunk } from "../../../src/core/types";
import { elementAt } from "../../../src/core/validation";

describe("encodeWav", () => {
  it("preserves independent stereo channels without doubling their gain", () => {
    const view = new DataView(
      encodeWav([
        { data: [new Float32Array([0.25, -0.5]), new Float32Array([-0.25, 0.5])], sampleRate: 44100, startSample: 0, channels: 2 },
      ]),
    );
    expect([44, 46, 48, 50].map((offset) => view.getInt16(offset, true))).toEqual([8192, -8192, -16384, 16384]);
  });

  it("rejects chunks with inconsistent channel lengths", () => {
    expect(() =>
      encodeWav([{ data: [new Float32Array(2), new Float32Array(1)], sampleRate: 44100, startSample: 0, channels: 2 }]),
    ).toThrow();
  });

  it("rejects mixed sample rates instead of silently changing timing", () => {
    expect(() =>
      encodeWav([
        { data: [new Float32Array(2)], sampleRate: 44100, startSample: 0, channels: 1 },
        { data: [new Float32Array(2)], sampleRate: 48000, startSample: 2, channels: 1 },
      ]),
    ).toThrow();
  });

  it("returns a valid RIFF/WAVE header", () => {
    const chunks: AudioChunk[] = [{ data: [new Float32Array(100).fill(0.5)], sampleRate: 44100, startSample: 0, channels: 1 }];
    const wav = encodeWav(chunks);
    const view = new DataView(wav);
    expect(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))).toBe("RIFF");
    expect(String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11))).toBe("WAVE");
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint16(34, true)).toBe(16);
  });

  it("produces correct data chunk size for mono", () => {
    const chunks: AudioChunk[] = [{ data: [new Float32Array(100)], sampleRate: 44100, startSample: 0, channels: 1 }];
    const wav = encodeWav(chunks);
    const view = new DataView(wav);
    expect(view.getUint32(40, true)).toBe(100 * 2);
    expect(wav.byteLength).toBe(44 + 200);
  });

  it("handles stereo output", () => {
    const chunks: AudioChunk[] = [{ data: [new Float32Array(100), new Float32Array(100)], sampleRate: 44100, startSample: 0, channels: 2 }];
    const wav = encodeWav(chunks);
    const view = new DataView(wav);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(40, true)).toBe(100 * 2 * 2);
  });

  it("applies gain", () => {
    const chunks: AudioChunk[] = [{ data: [new Float32Array([0.5])], sampleRate: 44100, startSample: 0, channels: 1 }];
    const wavNormal = encodeWav(chunks, 1);
    const wavHalf = encodeWav(chunks, 0.5);
    const vNormal = new DataView(wavNormal).getInt16(44, true);
    const vHalf = new DataView(wavHalf).getInt16(44, true);
    expect(Math.abs(vHalf)).toBeLessThan(Math.abs(vNormal));
  });

  it("handles empty chunk list without crashing", () => {
    const wav = encodeWav([], 1);
    expect(wav.byteLength).toBe(44);
  });

  it("clamps values to [-1, 1]", () => {
    const chunks: AudioChunk[] = [{ data: [new Float32Array([2.0, -2.0])], sampleRate: 44100, startSample: 0, channels: 1 }];
    const wav = encodeWav(chunks, 1);
    const view = new DataView(wav);
    const s0 = view.getInt16(44, true);
    const s1 = view.getInt16(46, true);
    expect(s0).toBeLessThanOrEqual(32767);
    expect(s0).toBeGreaterThanOrEqual(-32768);
    expect(s1).toBeLessThanOrEqual(32767);
    expect(s1).toBeGreaterThanOrEqual(-32768);
  });
});

describe("decodeWav", () => {
  function buildWav(options: {
    format?: number;
    channels?: number;
    sampleRate?: number;
    bits?: number;
    extraChunks?: string[];
    write: (view: DataView, dataOffset: number) => number;
  }): ArrayBuffer {
    const format = options.format ?? 1;
    const channels = options.channels ?? 1;
    const sampleRate = options.sampleRate ?? 44100;
    const bits = options.bits ?? 16;
    const blockAlign = channels * (bits / 8);
    const extras = options.extraChunks ?? [];
    const buffer = new ArrayBuffer(1024);
    const view = new DataView(buffer);
    const writeStr = (offset: number, text: string): void => {
      for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    view.setUint32(4, buffer.byteLength - 8, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, format, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bits, true);
    let offset = 36;
    for (const chunk of extras) {
      writeStr(offset, chunk);
      view.setUint32(offset + 4, chunk.length, true);
      offset += 8 + chunk.length + (chunk.length % 2);
    }
    writeStr(offset, "data");
    const dataOffset = offset + 8;
    const size = options.write(view, dataOffset);
    view.setUint32(offset + 4, size, true);
    return buffer.slice(0, dataOffset + size + (size % 2));
  }

  it("round-trips stereo 16-bit PCM through encodeWav", () => {
    const original: AudioChunk = {
      data: [new Float32Array([0, 0.5, -0.5]), new Float32Array([-0.25, 1, -1])],
      sampleRate: 48000,
      startSample: 0,
      channels: 2,
    };
    const decoded = decodeWav(encodeWav([original]));
    expect(decoded.sampleRate).toBe(48000);
    expect(decoded.channels).toBe(2);
    expect(Array.from(elementAt(decoded.data, 0))).toEqual([0, 0.5, -0.5]);
    expect(Array.from(elementAt(decoded.data, 1))).toEqual([-0.25, 32767 / 32768, -1]);
  });

  it("decodes 8-bit unsigned, 24-bit signed, and 32-bit float PCM", () => {
    const eight = buildWav({
      bits: 8,
      write: (view, offset) => {
        view.setUint8(offset, 0);
        view.setUint8(offset + 1, 128);
        view.setUint8(offset + 2, 255);
        return 3;
      },
    });
    expect(Array.from(elementAt(decodeWav(eight).data, 0))).toEqual([-1, 0, 127 / 128]);

    const twentyFour = buildWav({
      bits: 24,
      write: (view, offset) => {
        view.setUint8(offset, 0x00);
        view.setUint8(offset + 1, 0x00);
        view.setUint8(offset + 2, 0x80);
        view.setUint8(offset + 3, 0xff);
        view.setUint8(offset + 4, 0xff);
        view.setUint8(offset + 5, 0x7f);
        return 6;
      },
    });
    expect(Array.from(elementAt(decodeWav(twentyFour).data, 0))).toEqual([-1, 1 - 1 / 8388608]);

    const float = buildWav({
      format: 3,
      bits: 32,
      write: (view, offset) => {
        view.setFloat32(offset, 0.25, true);
        view.setFloat32(offset + 4, -0.75, true);
        return 8;
      },
    });
    expect(Array.from(elementAt(decodeWav(float).data, 0))).toEqual([0.25, -0.75]);
  });

  it("skips unknown chunks, including odd-sized ones, before the data chunk", () => {
    const wav = buildWav({
      extraChunks: ["JUNK", "LIST"],
      write: (view, offset) => {
        view.setInt16(offset, 16384, true);
        return 2;
      },
    });
    expect(Array.from(elementAt(decodeWav(wav).data, 0))).toEqual([0.5]);
  });

  it("rejects truncated headers, unsupported formats, and channel counts", () => {
    expect(() => decodeWav(new ArrayBuffer(12))).toThrow();
    expect(() =>
      decodeWav(
        buildWav({
          format: 6,
          write: () => 0,
        }),
      ),
    ).toThrow();
    expect(() =>
      decodeWav(
        buildWav({
          channels: 3,
          write: () => 0,
        }),
      ),
    ).toThrow();
  });
});
