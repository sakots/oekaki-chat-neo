export type BlendMode = "normal" | "multiply" | "reverse";

export const BLEND_MODES: readonly BlendMode[] = ["normal", "multiply", "reverse"];

export const isBlendMode = (value: unknown): value is BlendMode => BLEND_MODES.some((mode) => mode === value);

/** レイヤーの不透明度の最大値。Java 版と同じ 256 段階で持つ。 */
export const MAX_LAYER_ALPHA = 255;
