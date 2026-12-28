export const workspaceSize = {
  divider: 6,
  arrangement: 170,
  part: 260,
  piano: 80,
  editorWidth: 280,
};

export function constrainPane(
  preferred: number,
  available: number,
  minimum: number,
  maximum: number,
  reserved: number,
): {
  min: number;
  max: number;
  value: number;
} {
  const max = Math.max(minimum, Math.min(maximum, available - reserved));
  return { min: minimum, max, value: Math.max(minimum, Math.min(max, preferred)) };
}
