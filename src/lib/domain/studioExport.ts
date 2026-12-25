import type { SyncCue, SyncRole, TextAnimationConfig, VerseProject } from '../types/project.ts';
import { newId } from './lyrics.ts';
import { cueText, type SubtitleExport, type SubtitleValidationMessages } from './sync.ts';
import {
  detectStudioAnimationPreset,
  hasActiveTextAnimation,
  normalizeTextAnimation,
} from './studioAnimation.ts';

export interface StudioProjectExportOptions {
  title: string;
  width: number;
  height: number;
  fps: number;
  defaultAnimation?: TextAnimationConfig;
  messages?: SubtitleValidationMessages;
}

interface StudioPresetRef {
  preset_id: string;
  preset_version: number;
}

interface StudioEffectInstance {
  instance_id: string;
  definition_id: 'zyyk.block-animation';
  definition_version: 1;
  enabled: true;
  space: 'screen';
  scope: 'self-only';
  parameters: {
    entrance: string;
    entrance_duration_frames: number;
    entrance_easing: string;
    exit: string;
    exit_duration_frames: number;
    exit_easing: string;
    clip_duration_frames: number;
  };
  preset_ref: StudioPresetRef | null;
  preset_snapshot_hash: null;
}

interface StudioTextStyle {
  font_family: string;
  font_size: number;
  font_weight: number;
  color: string;
  align_h: 'left' | 'center' | 'right';
  align_v: 'top' | 'center' | 'bottom';
  letter_spacing: number;
  line_height: number;
  stroke_color: string | null;
  stroke_width: number;
  shadow_color: string | null;
  shadow_blur: number;
  shadow_offset_x: number;
  shadow_offset_y: number;
  bg_color: string | null;
  bg_padding: number;
  bg_radius: number;
  text_case: 'normal' | 'uppercase' | 'lowercase';
}

interface StudioTextItem {
  type: 'text';
  id: string;
  start_frame: number;
  duration_frames: number;
  content: string;
  style: StudioTextStyle;
  pos_x: number;
  pos_y: number;
  opacity: number;
  zyyk_effects?: StudioEffectInstance[];
}

interface StudioTrack {
  id: string;
  name: string;
  track_type: 'text';
  order: number;
  visible: boolean;
  locked: boolean;
  volume: number;
  mute: boolean;
  solo: boolean;
  items: StudioTextItem[];
}

const DEFAULT_MESSAGES: SubtitleValidationMessages = {
  emptyTrack: 'A trilha ainda não possui versos sincronizados.',
  invalidCue: 'Há um cue com duração inválida. Ajuste seus limites antes de exportar.',
};

function createStudioDefaultTextStyle(): StudioTextStyle {
  return {
    font_family: 'Inter',
    font_size: 48,
    font_weight: 700,
    color: '#FFFFFF',
    align_h: 'center',
    align_v: 'center',
    letter_spacing: 0.0,
    line_height: 1.2,
    stroke_color: null,
    stroke_width: 0.0,
    shadow_color: 'rgba(0, 0, 0, 0.85)',
    shadow_blur: 6.0,
    shadow_offset_x: 0.0,
    shadow_offset_y: 2.0,
    bg_color: null,
    bg_padding: 0.0,
    bg_radius: 0.0,
    text_case: 'normal',
  };
}

function buildTextItemEffects(
  itemId: string,
  durationFrames: number,
  animation: TextAnimationConfig,
): StudioEffectInstance[] | undefined {
  if (!hasActiveTextAnimation(animation)) return undefined;
  const presetId = detectStudioAnimationPreset(animation);
  return [
    {
      instance_id: `${itemId}-block-animation`,
      definition_id: 'zyyk.block-animation',
      definition_version: 1,
      enabled: true,
      space: 'screen',
      scope: 'self-only',
      parameters: {
        entrance: animation.entrance,
        entrance_duration_frames: animation.entranceDurationFrames,
        entrance_easing: animation.entranceEasing,
        exit: animation.exit,
        exit_duration_frames: animation.exitDurationFrames,
        exit_easing: animation.exitEasing,
        clip_duration_frames: durationFrames,
      },
      preset_ref: presetId ? { preset_id: presetId, preset_version: 1 } : null,
      preset_snapshot_hash: null,
    },
  ];
}

function setItemDuration(item: StudioTextItem, nextDurationFrames: number): void {
  item.duration_frames = nextDurationFrames;
  if (item.zyyk_effects?.length) {
    item.zyyk_effects[0].parameters.clip_duration_frames = nextDurationFrames;
  }
}

function clampStudioDimension(value: number, max: number, fallback: number): number {
  const numeric = Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.max(1, Math.min(max, numeric));
}

/**
 * Exports a synchronized Verse track as a `.lve.json` project compatible with
 * ZYYK Studio's `Project::validate()`.
 */
export function createStudioProjectExport(
  project: VerseProject,
  role: SyncRole,
  options: StudioProjectExportOptions,
): SubtitleExport {
  const messages = options.messages ?? DEFAULT_MESSAGES;
  const track = project.syncTracks.find((candidate) => candidate.role === role);
  if (!track?.cues.length) throw new Error(messages.emptyTrack);
  if (track.cues.some((cue) => cue.endUs <= cue.startUs)) {
    throw new Error(messages.invalidCue);
  }

  const width = clampStudioDimension(options.width, 7680, 1920);
  const height = clampStudioDimension(options.height, 4320, 1080);
  const fps = clampStudioDimension(options.fps, 240, 60);

  const entries = [...track.cues]
    .sort((left, right) => left.startUs - right.startUs || left.endUs - right.endUs || left.id.localeCompare(right.id))
    .map((cue) => ({ cue, text: cueText(project, cue, role) }));
  const exportable = entries.filter((entry) => entry.text.length > 0);

  const converted = exportable
    .map(({ cue, text }) => {
      const startFrame = Math.max(0, Math.round((cue.startUs / 1_000_000) * fps));
      const endFrame = Math.max(startFrame + 1, Math.round((cue.endUs / 1_000_000) * fps));
      return {
        cue,
        text,
        startFrame,
        durationFrames: endFrame - startFrame,
      };
    })
    .sort((left, right) => (
      left.startFrame - right.startFrame
      || left.durationFrames - right.durationFrames
      || left.cue.id.localeCompare(right.cue.id)
    ));

  const tracks: StudioTrack[] = [
    {
      id: `track-${newId()}`,
      name: 'TEXT 1',
      track_type: 'text',
      order: 0,
      visible: true,
      locked: false,
      volume: 1.0,
      mute: false,
      solo: false,
      items: [],
    },
  ];

  const seenItemIds = new Set<string>();
  const allocateItemId = (cue: SyncCue): string => {
    const base = `text-${cue.id}`;
    if (!seenItemIds.has(base)) {
      seenItemIds.add(base);
      return base;
    }
    const fallback = `text-${newId()}`;
    seenItemIds.add(fallback);
    return fallback;
  };

  for (const entry of converted) {
    const itemId = allocateItemId(entry.cue);
    const animation = normalizeTextAnimation(entry.cue.animation ?? options.defaultAnimation);
    const zyykEffects = buildTextItemEffects(itemId, entry.durationFrames, animation);
    const item: StudioTextItem = {
      type: 'text',
      id: itemId,
      start_frame: entry.startFrame,
      duration_frames: entry.durationFrames,
      content: entry.text,
      style: createStudioDefaultTextStyle(),
      pos_x: 0.5,
      pos_y: 0.8,
      opacity: 1.0,
      ...(zyykEffects ? { zyyk_effects: zyykEffects } : {}),
    };

    let placed = false;
    for (const targetTrack of tracks) {
      const previous = targetTrack.items.at(-1);
      if (!previous) {
        targetTrack.items.push(item);
        placed = true;
        break;
      }
      const previousEnd = previous.start_frame + previous.duration_frames;
      if (previousEnd <= item.start_frame) {
        targetTrack.items.push(item);
        placed = true;
        break;
      }
      if (previousEnd === item.start_frame + 1 && previous.duration_frames > 1) {
        setItemDuration(previous, previous.duration_frames - 1);
        targetTrack.items.push(item);
        placed = true;
        break;
      }
    }

    if (!placed) {
      tracks.push({
        id: `track-${newId()}`,
        name: `TEXT ${tracks.length + 1}`,
        track_type: 'text',
        order: tracks.length,
        visible: true,
        locked: false,
        volume: 1.0,
        mute: false,
        solo: false,
        items: [item],
      });
    }
  }

  let maxEndFrame = 0;
  for (const targetTrack of tracks) {
    for (const item of targetTrack.items) {
      maxEndFrame = Math.max(maxEndFrame, item.start_frame + item.duration_frames);
    }
  }

  const now = new Date().toISOString();
  const studioProject = {
    format: 'lyric-video-editor',
    version: 2,
    revision: 0,
    metadata: {
      id: project.metadata.id?.trim() ? project.metadata.id : newId(),
      title: options.title.trim() || project.metadata.title.trim() || 'ZYYK Verse',
      created_at: now,
      updated_at: now,
    },
    settings: {
      width,
      height,
      fps,
      fps_ratio: { num: fps, den: 1 },
      duration_frames: Math.max(fps * 120, maxEndFrame),
      sample_rate: 48000,
      master_volume: 1.0,
    },
    media_assets: [],
    tracks,
    custom_fonts: [],
    markers: [],
  };

  return {
    contents: `${JSON.stringify(studioProject, null, 2)}\n`,
    totalCueCount: entries.length,
    exportedCueCount: exportable.length,
    omittedCueCount: entries.length - exportable.length,
  };
}
