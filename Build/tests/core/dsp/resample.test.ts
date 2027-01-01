import { resampleAudio } from "../../../src/core/dsp/resample";
import { elementAt } from "../../../src/core/validation";

describe("resampleAudio", () => {
  it("preserves identical-rate audio and channel layout", () => {
    const audio = { sampleRate: 44100, channels: 2 as const, data: [new Float32Array([0.25, -0.5]), new Float32Array([-0.25, 0.5])] };
    const result = resampleAudio(audio, 44100);
    expect(result.sampleRate).toBe(44100);
    expect(result.channels).toBe(2);
    expect(Array.from(elementAt(result.data, 0))).toEqual([0.25, -0.5]);
    expect(Array.from(elementAt(result.data, 1))).toEqual([-0.25, 0.5]);
  });

  it("preserves DC and amplitude when changing sample rate", () => {
    const audio = { sampleRate: 8000, channels: 1 as const, data: [new Float32Array(800).fill(0.4)] };
    const result = resampleAudio(audio, 44100, 4410);
    expect(elementAt(result.data, 0).length).toBe(4410);
    for (const sample of elementAt(result.data, 0)) expect(sample).toBeCloseTo(0.4, 5);
  });

  it("preserves a sine frequency across downsampling and suppresses aliasing above the target Nyquist", () => {
    const sampleRate = 48000;
    const frames = 4800;
    const tone = (frequency: number): Float32Array => {
      const data = new Float32Array(frames);
      for (let i = 0; i < frames; i++) data[i] = Math.sin((2 * Math.PI * frequency * i) / sampleRate) * 0.8;
      return data;
    };
    const amplitudeAt = (samples: Float32Array, frequency: number, targetRate: number): number => {
      let sinSum = 0;
      let cosSum = 0;
      for (let i = 0; i < samples.length; i++) {
        const phase = (2 * Math.PI * frequency * i) / targetRate;
        const sample = elementAt(samples, i);
        sinSum += sample * Math.sin(phase);
        cosSum += sample * Math.cos(phase);
      }
      return (2 * Math.hypot(sinSum, cosSum)) / samples.length;
    };
    const downsampled = elementAt(resampleAudio({ sampleRate, channels: 1, data: [tone(1000)] }, 8000, 800).data, 0);
    expect(amplitudeAt(downsampled, 1000, 8000)).toBeCloseTo(0.8, 2);
    expect(amplitudeAt(downsampled, 2000, 8000)).toBeLessThan(0.01);

    const aliased = elementAt(resampleAudio({ sampleRate, channels: 1, data: [tone(6000)] }, 8000, 800).data, 0);
    expect(amplitudeAt(aliased, 2000, 8000)).toBeLessThan(0.02);
  });

  it("truncates or zero-pads to an explicit frame count", () => {
    const audio = { sampleRate: 8000, channels: 1 as const, data: [new Float32Array([0.5, 0.5, 0.5, 0.5])] };
    expect(Array.from(elementAt(resampleAudio(audio, 8000, 2).data, 0))).toEqual([0.5, 0.5]);
    expect(Array.from(elementAt(resampleAudio(audio, 8000, 6).data, 0))).toEqual([0.5, 0.5, 0.5, 0.5, 0, 0]);
  });

  it("rejects unsupported sample rates", () => {
    expect(() => resampleAudio({ sampleRate: 44100, channels: 1, data: [new Float32Array(4)] }, 100)).toThrow(RangeError);
  });
});
