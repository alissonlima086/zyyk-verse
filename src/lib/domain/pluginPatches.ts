import type { SyncRole, TextAnimationConfig, VerseProject } from '../types/project.ts';
import { cueText, sortedCues } from './sync.ts';
import {
  MAX_ANIMATION_DURATION_FRAMES,
  MIN_ANIMATION_DURATION_FRAMES,
  TEXT_ANIMATION_ENTRANCES,
  TEXT_ANIMATION_EXITS,
  hasActiveTextAnimation,
  normalizeTextAnimation,
} from './studioAnimation.ts';

export interface AppSettings {
  studioIntegrationEnabled: boolean;
}

export interface LuaPluginInfo {
  id: string;
  name: string;
  description: string;
  events: string[];
  enabled: boolean;
  code: string;
  syntaxError: string | null;
}

export interface LuaPluginListResponse {
  pluginsDir: string;
  plugins: LuaPluginInfo[];
}

export interface SaveLuaPluginInput {
  id?: string | null;
  code: string;
  enabled?: boolean | null;
}

export type LuaEventName = 'cue.animation.entrance.changed' | 'cue.animation.exit.changed';

export interface LuaCueSnapshot {
  id: string;
  startUs: number;
  endUs: number;
  text: string;
  animation?: TextAnimationConfig | null;
}

export interface LuaEventContext {
  cue: LuaCueSnapshot;
  previousCue?: LuaCueSnapshot | null;
  nextCue?: LuaCueSnapshot | null;
  cueIndex: number;
  totalCues: number;
}

export interface LuaEventPayload {
  type: LuaEventName;
  trackRole: SyncRole;
  cueId: string;
  previousValue?: unknown;
  newValue?: unknown;
}

export interface RunLuaEventRequest {
  event: LuaEventPayload;
  context: LuaEventContext;
}

export type LuaAnimationPatchField =
  | 'entrance'
  | 'exit'
  | 'entranceDurationFrames'
  | 'exitDurationFrames';

export interface LuaAnimationPatch {
  target: string;
  field: LuaAnimationPatchField;
  value: string | number;
  pluginId?: string;
  pluginName?: string;
}

export interface LuaPluginError {
  pluginId: string;
  pluginName: string;
  message: string;
}

export interface RunLuaEventResponse {
  patches: LuaAnimationPatch[];
  errors: LuaPluginError[];
}

const ALLOWED_FIELDS: ReadonlySet<string> = new Set<LuaAnimationPatchField>([
  'entrance',
  'exit',
  'entranceDurationFrames',
  'exitDurationFrames',
]);

function isOneOf<T extends string>(allowed: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function validatePatchValue(
  field: LuaAnimationPatchField,
  value: unknown,
): TextAnimationConfig[LuaAnimationPatchField] | null {
  switch (field) {
    case 'entrance':
      return isOneOf(TEXT_ANIMATION_ENTRANCES, value) ? value : null;
    case 'exit':
      return isOneOf(TEXT_ANIMATION_EXITS, value) ? value : null;
    case 'entranceDurationFrames':
    case 'exitDurationFrames':
      return typeof value === 'number'
        && Number.isInteger(value)
        && value >= MIN_ANIMATION_DURATION_FRAMES
        && value <= MAX_ANIMATION_DURATION_FRAMES
        ? value
        : null;
  }
}

function resolvePatchTargetCueId(target: string, context?: LuaEventContext | null): string | null {
  if (target === 'cue') return context?.cue.id ?? null;
  if (target === 'previousCue') return context?.previousCue?.id ?? null;
  if (target === 'nextCue') return context?.nextCue?.id ?? null;
  return target;
}

export function createDefaultAppSettings(): AppSettings {
  return { studioIntegrationEnabled: false };
}

export function normalizeAppSettings(raw?: Partial<AppSettings> | null): AppSettings {
  return {
    studioIntegrationEnabled: Boolean(raw?.studioIntegrationEnabled),
  };
}

/**
 * Builds the `LuaEventContext` expected by Rust `run_lua_event` for `cueId` on `trackRole`.
 */
export function buildCueAnimationEventContext(
  project: VerseProject,
  trackRole: SyncRole,
  cueId: string,
): LuaEventContext | null {
  const track = project.syncTracks?.find((candidate) => candidate.role === trackRole);
  if (!track) return null;

  const ordered = sortedCues(track.cues);
  const cueIndex = ordered.findIndex((candidate) => candidate.id === cueId);
  if (cueIndex < 0) return null;

  const snapshot = (index: number): LuaCueSnapshot | null => {
    const cue = ordered[index];
    if (!cue) return null;
    return {
      id: cue.id,
      startUs: cue.startUs,
      endUs: cue.endUs,
      text: cueText(project, cue, trackRole),
      animation: cue.animation ? normalizeTextAnimation(cue.animation) : null,
    };
  };

  return {
    cue: snapshot(cueIndex)!,
    previousCue: snapshot(cueIndex - 1),
    nextCue: snapshot(cueIndex + 1),
    cueIndex,
    totalCues: ordered.length,
  };
}

/**
 * Validates and applies Lua animation patches to cues on `trackRole`.
 * Supports named targets (`cue`, `previousCue`, `nextCue`) when `context` is provided,
 * as well as explicit cue IDs.
 */
export function applyLuaAnimationPatches(
  project: VerseProject,
  trackRole: SyncRole,
  patches: readonly LuaAnimationPatch[],
  context?: LuaEventContext | null,
): { appliedCount: number; touchedCueIds: string[] } {
  const track = project.syncTracks?.find((candidate) => candidate.role === trackRole);
  if (!track || !patches.length) return { appliedCount: 0, touchedCueIds: [] };

  const cueById = new Map(track.cues.map((cue) => [cue.id, cue]));
  const touched = new Set<string>();

  for (const patch of patches) {
    if (!patch || typeof patch.target !== 'string' || !ALLOWED_FIELDS.has(patch.field)) continue;
    const resolvedId = resolvePatchTargetCueId(patch.target, context);
    if (!resolvedId) continue;
    const targetCue = cueById.get(resolvedId);
    if (!targetCue) continue;

    const validatedValue = validatePatchValue(patch.field, patch.value);
    if (validatedValue === null) continue;

    const current = normalizeTextAnimation(targetCue.animation);
    if (current[patch.field] === validatedValue) continue;

    targetCue.animation = {
      ...current,
      [patch.field]: validatedValue,
    };
    touched.add(targetCue.id);
  }

  const touchedCueIds = [...touched];
  return { appliedCount: touchedCueIds.length, touchedCueIds };
}

export type AnimationInspectorField =
  | 'preset'
  | 'entrance'
  | 'entranceDurationFrames'
  | 'exit'
  | 'exitDurationFrames';

export interface DispatchedLuaAnimationEvent {
  type: LuaEventName;
  previousValue: unknown;
  newValue: unknown;
}

/**
 * Determines which Lua cue animation events should fire after an inspector change.
 * Duration updates emit their corresponding entrance/exit event with the animation
 * type as `previousValue`/`newValue` so plugins inspecting either `event.newValue` or
 * `ctx.cue.animation.*DurationFrames` stay synchronized.
 */
export function collectCueAnimationLuaEvents(
  field: AnimationInspectorField,
  previousConfig: TextAnimationConfig,
  nextConfig: TextAnimationConfig,
): DispatchedLuaAnimationEvent[] {
  const events: DispatchedLuaAnimationEvent[] = [];

  const entranceChanged =
    (field === 'preset'
      && (previousConfig.entrance !== nextConfig.entrance
        || previousConfig.entranceDurationFrames !== nextConfig.entranceDurationFrames))
    || (field === 'entrance' && previousConfig.entrance !== nextConfig.entrance)
    || (field === 'entranceDurationFrames'
      && previousConfig.entranceDurationFrames !== nextConfig.entranceDurationFrames);

  if (entranceChanged) {
    events.push({
      type: 'cue.animation.entrance.changed',
      previousValue: previousConfig.entrance,
      newValue: nextConfig.entrance,
    });
  }

  const exitChanged =
    (field === 'preset'
      && (previousConfig.exit !== nextConfig.exit
        || previousConfig.exitDurationFrames !== nextConfig.exitDurationFrames))
    || (field === 'exit' && previousConfig.exit !== nextConfig.exit)
    || (field === 'exitDurationFrames'
      && previousConfig.exitDurationFrames !== nextConfig.exitDurationFrames);

  if (exitChanged) {
    events.push({
      type: 'cue.animation.exit.changed',
      previousValue: previousConfig.exit,
      newValue: nextConfig.exit,
    });
  }

  return events;
}

export interface BatchLuaCueChange {
  cueId: string;
  animation: TextAnimationConfig | undefined;
}

export interface BatchLuaPluginResult {
  status: 'applied' | 'no-changes' | 'no-cues' | 'no-active-plugins';
  changedCues: BatchLuaCueChange[];
  errors: LuaPluginError[];
}

function sameNormalizedAnimation(
  a: TextAnimationConfig | undefined,
  b: TextAnimationConfig | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.entrance === b.entrance
    && a.entranceDurationFrames === b.entranceDurationFrames
    && a.entranceEasing === b.entranceEasing
    && a.exit === b.exit
    && a.exitDurationFrames === b.exitDurationFrames
    && a.exitEasing === b.exitEasing
  );
}

/**
 * Runs enabled Lua plugins across all cues on `trackRole` in chronological order,
 * mutating `workingProject` incrementally so downstream cues observe earlier patches,
 * and returns the net set of cue animation changes relative to the initial state.
 */
export async function applyLuaPluginsToProjectBatch(
  workingProject: VerseProject,
  trackRole: SyncRole,
  plugins: readonly LuaPluginInfo[],
  runEvent: (request: RunLuaEventRequest) => Promise<RunLuaEventResponse>,
): Promise<BatchLuaPluginResult> {
  const enabledPlugins = plugins.filter((plugin) => plugin.enabled);
  if (enabledPlugins.length === 0) {
    return { status: 'no-active-plugins', changedCues: [], errors: [] };
  }

  const track = workingProject.syncTracks?.find((candidate) => candidate.role === trackRole);
  if (!track || track.cues.length === 0) {
    return { status: 'no-cues', changedCues: [], errors: [] };
  }

  const subscribedEvents = (
    ['cue.animation.exit.changed', 'cue.animation.entrance.changed'] as const
  ).filter((evType) =>
    enabledPlugins.some((plugin) => plugin.events.includes('*') || plugin.events.includes(evType)),
  );
  if (subscribedEvents.length === 0) {
    return { status: 'no-changes', changedCues: [], errors: [] };
  }

  const initialAnimations = new Map<string, TextAnimationConfig | undefined>();
  for (const cue of track.cues) {
    initialAnimations.set(
      cue.id,
      hasActiveTextAnimation(cue.animation) ? normalizeTextAnimation(cue.animation) : undefined,
    );
  }

  const errors: LuaPluginError[] = [];
  for (const cue of sortedCues(track.cues)) {
    for (const evType of subscribedEvents) {
      const context = buildCueAnimationEventContext(workingProject, trackRole, cue.id);
      if (!context) continue;
      const normalized = normalizeTextAnimation(cue.animation);
      const val = evType === 'cue.animation.exit.changed' ? normalized.exit : normalized.entrance;
      const response = await runEvent({
        event: {
          type: evType,
          trackRole,
          cueId: cue.id,
          previousValue: val,
          newValue: val,
        },
        context,
      });
      errors.push(...response.errors);
      if (response.patches.length > 0) {
        applyLuaAnimationPatches(workingProject, trackRole, response.patches, context);
      }
    }
  }

  const changedCues: BatchLuaCueChange[] = [];
  for (const cue of track.cues) {
    const finalAnimation = hasActiveTextAnimation(cue.animation)
      ? normalizeTextAnimation(cue.animation)
      : undefined;
    if (!sameNormalizedAnimation(initialAnimations.get(cue.id), finalAnimation)) {
      changedCues.push({ cueId: cue.id, animation: finalAnimation });
    }
  }

  return {
    status: changedCues.length > 0 ? 'applied' : 'no-changes',
    changedCues,
    errors,
  };
}
