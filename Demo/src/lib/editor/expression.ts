export type Expression = "intensity" | "modulation" | "velocity";

export const expressions: readonly { key: Expression; name: string; maximum: number; fallback: number; unit: string }[] = [
  { key: "intensity", name: "Intensity", maximum: 200, fallback: 100, unit: "%" },
  { key: "modulation", name: "Modulation", maximum: 100, fallback: 0, unit: "" },
  { key: "velocity", name: "Velocity", maximum: 127, fallback: 100, unit: "/ 127" },
];

export function expressionValueAt(y: number, height: number, maximum: number): number {
  if (height <= 0) return 0;
  return Math.round(Math.max(0, Math.min(maximum, (1 - y / height) * maximum)));
}
