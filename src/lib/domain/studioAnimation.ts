import type {
  StudioAspectPreset,
  StudioExportDefaults,
  TextAnimationConfig,
  TextAnimationEasing,
  TextAnimationEntrance,
  TextAnimationExit,
} from '../types/project.ts';

export const TEXT_ANIMATION_ENTRANCES = [
  'none',
  'fade',
  'from-bottom',
  'from-top',
  'from-left',
  'from-right',
  'scale',
  'pop',
  'rotate-cw',
  'rotate-ccw',
] as const satisfies readonly TextAnimationEntrance[];

export const TEXT_ANIMATION_EXITS = [
  'none',
  'fade',
  'to-bottom',
  'to-top',
  'to-left',
  'to-right',
  'scale',
  'pop',
  'rotate-cw',
  'rotate-ccw',
] as const satisfies readonly TextAnimationExit[];

export const TEXT_ANIMATION_EASINGS = [
  'linear',
  'cubic-in',
  'cubic-out',
  'cubic-in-out',
] as const satisfies readonly TextAnimationEasing[];

export const DEFAULT_ANIMATION_DURATION_FRAMES = 12;
export const MIN_ANIMATION_DURATION_FRAMES = 1;
export const MAX_ANIMATION_DURATION_FRAMES = 120;

export type StudioAnimationPresetId =
  | 'zyyk.block-animation.pop-fade'
  | 'zyyk.block-animation.slide-vertical'
  | 'zyyk.block-animation.zoom-dynamic';

export interface StudioAnimationPreset {
  id: StudioAnimationPresetId;
  config: TextAnimationConfig;
}

export const STUDIO_ANIMATION_PRESETS: readonly StudioAnimationPreset[] = [
  {
    id: 'zyyk.block-animation.pop-fade',
    config: {
      entrance: 'pop',
      entranceDurationFrames: DEFAULT_ANIMATION_DURATION_FRAMES,
      entranceEasing: 'cubic-out',
      exit: 'fade',
      exitDurationFrames: DEFAULT_ANIMATION_DURATION_FRAMES,
      exitEasing: 'linear',
    },
  },
  {
    id: 'zyyk.block-animation.slide-vertical',
    config: {
      entrance: 'from-bottom',
      entranceDurationFrames: DEFAULT_ANIMATION_DURATION_FRAMES,
      entranceEasing: 'cubic-out',
      exit: 'to-top',
      exitDurationFrames: DEFAULT_ANIMATION_DURATION_FRAMES,
      exitEasing: 'cubic-in',
    },
  },
  {
    id: 'zyyk.block-animation.zoom-dynamic',
    config: {
      entrance: 'scale',
      entranceDurationFrames: DEFAULT_ANIMATION_DURATION_FRAMES,
      entranceEasing: 'cubic-out',
      exit: 'scale',
      exitDurationFrames: DEFAULT_ANIMATION_DURATION_FRAMES,
      exitEasing: 'cubic-in',
    },
  },
] as const;

export interface StudioAspectPresetDefinition {
  id: Exclude<StudioAspectPreset, 'custom'>;
  ratio: string;
  width: number;
  height: number;
}

export const STUDIO_ASPECT_PRESETS: readonly StudioAspectPresetDefinition[] = [
  { id: '16:9', ratio: '16:9', width: 1920, height: 1080 },
  { id: '16:9-4k', ratio: '16:9', width: 3840, height: 2160 },
  { id: '9:16', ratio: '9:16', width: 1080, height: 1920 },
  { id: '21:9', ratio: '21:9', width: 2560, height: 1080 },
  { id: '1:1', ratio: '1:1', width: 1080, height: 1080 },
  { id: '4:5', ratio: '4:5', width: 1080, height: 1350 },
] as const;

export const STUDIO_FPS_OPTIONS = [24, 30, 60] as const;

function clampDurationFrames(value: unknown, fallback = DEFAULT_ANIMATION_DURATION_FRAMES): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.max(MIN_ANIMATION_DURATION_FRAMES, Math.min(MAX_ANIMATION_DURATION_FRAMES, numeric));
}

function isAllowedValue<T extends string>(allowed: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

/**
 * Creates a neutral block animation configuration with default durations and easings.
 */
export function createDefaultTextAnimation(): TextAnimationConfig {
  return {
    entrance: 'none',
    entranceDurationFrames: DEFAULT_ANIMATION_DURATION_FRAMES,
    entranceEasing: 'cubic-out',
    exit: 'none',
    exitDurationFrames: DEFAULT_ANIMATION_DURATION_FRAMES,
    exitEasing: 'cubic-in',
  };
}

/**
 * Normalizes a partial animation configuration against the allowed `zyyk.block-animation@1` bounds.
 */
export function normalizeTextAnimation(partial?: Partial<TextAnimationConfig> | null): TextAnimationConfig {
  const defaults = createDefaultTextAnimation();
  if (!partial) return defaults;
  return {
    entrance: isAllowedValue(TEXT_ANIMATION_ENTRANCES, partial.entrance) ? partial.entrance : defaults.entrance,
    entranceDurationFrames: clampDurationFrames(partial.entranceDurationFrames, defaults.entranceDurationFrames),
    entranceEasing: isAllowedValue(TEXT_ANIMATION_EASINGS, partial.entranceEasing)
      ? partial.entranceEasing
      : defaults.entranceEasing,
    exit: isAllowedValue(TEXT_ANIMATION_EXITS, partial.exit) ? partial.exit : defaults.exit,
    exitDurationFrames: clampDurationFrames(partial.exitDurationFrames, defaults.exitDurationFrames),
    exitEasing: isAllowedValue(TEXT_ANIMATION_EASINGS, partial.exitEasing)
      ? partial.exitEasing
      : defaults.exitEasing,
  };
}

/**
 * Returns the matching official ZYYK Studio preset ID, or `null` when custom/neutral.
 */
export function detectStudioAnimationPreset(
  config?: Partial<TextAnimationConfig> | null,
): StudioAnimationPresetId | null {
  if (!config) return null;
  const normalized = normalizeTextAnimation(config);
  for (const preset of STUDIO_ANIMATION_PRESETS) {
    const target = preset.config;
    if (
      normalized.entrance === target.entrance
      && normalized.entranceDurationFrames === target.entranceDurationFrames
      && normalized.entranceEasing === target.entranceEasing
      && normalized.exit === target.exit
      && normalized.exitDurationFrames === target.exitDurationFrames
      && normalized.exitEasing === target.exitEasing
    ) {
      return preset.id;
    }
  }
  return null;
}

/**
 * Returns a fresh `TextAnimationConfig` copy for an official ZYYK Studio preset.
 */
export function applyStudioAnimationPreset(presetId: StudioAnimationPresetId): TextAnimationConfig {
  const found = STUDIO_ANIMATION_PRESETS.find((preset) => preset.id === presetId);
  return normalizeTextAnimation(found?.config);
}

/**
 * Returns `true` when at least one entrance or exit animation is active.
 */
export function hasActiveTextAnimation(config?: Partial<TextAnimationConfig> | null): boolean {
  if (!config) return false;
  const normalized = normalizeTextAnimation(config);
  return normalized.entrance !== 'none' || normalized.exit !== 'none';
}

/**
 * Returns default ZYYK Studio export settings matching the Studio launcher defaults.
 */
export function createDefaultStudioExportDefaults(): StudioExportDefaults {
  return {
    aspectPreset: '16:9',
    width: 1920,
    height: 1080,
    fps: 60,
  };
}
