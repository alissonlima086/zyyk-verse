import type { AlignmentGroup, SyncCue, SyncRole, TranslationUnit, VerseProject } from '../types/project.ts';
import { selectedVariant, translationLines } from './lyrics.ts';
import { hasActiveTextAnimation, normalizeTextAnimation } from './studioAnimation.ts';

export interface TimelineSnapResult {
  microseconds: number;
  magneticTargetUs: number | null;
}

export const MIN_CUE_GAP_US = 1_000;

export interface CueNeighborLimits {
  minimumStartUs: number;
  maximumEndUs: number;
}

export function compareCues(left: SyncCue, right: SyncCue): number {
  return left.startUs - right.startUs || left.endUs - right.endUs || left.id.localeCompare(right.id);
}

export function sortedCues(cues: SyncCue[]): SyncCue[] {
  return [...cues].sort(compareCues);
}

export function cueNeighborLimits(
  cues: SyncCue[],
  cue: SyncCue,
  durationUs: number,
  gapUs = MIN_CUE_GAP_US,
): CueNeighborLimits {
  let previous: SyncCue | null = null;
  let next: SyncCue | null = null;
  for (const candidate of cues) {
    if (candidate.id === cue.id) continue;
    const order = compareCues(candidate, cue);
    if (order < 0 && (!previous || compareCues(candidate, previous) > 0)) previous = candidate;
    if (order > 0 && (!next || compareCues(candidate, next) < 0)) next = candidate;
  }
  return {
    minimumStartUs: previous ? previous.endUs + gapUs : 0,
    maximumEndUs: next ? next.startUs - gapUs : Math.max(0, Math.round(durationUs)),
  };
}

export function cueContextAtTime(
  cues: SyncCue[],
  seconds: number,
): { current: SyncCue | null; previous: SyncCue | null } {
  const timeUs = seconds * 1_000_000;
  let low = 0;
  let high = cues.length - 1;
  let previous: SyncCue | null = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const cue = cues[middle];
    if (timeUs < cue.startUs) {
      high = middle - 1;
    } else if (timeUs >= cue.endUs) {
      previous = cue;
      low = middle + 1;
    } else {
      return { current: cue, previous: null };
    }
  }
  return { current: null, previous };
}

/**
 * Resolves which visual translation subline is active at `currentTimeSeconds`
 * for `activeCue`. Returns the exact index when `activeCue` targets a dedicated
 * subline, proportionally interpolates across split lines when a single cue is
 * shared by the whole block, or returns `null` if `activeCue` does not belong
 * to `group`/`unit`.
 */
export function activeTranslationSublineIndex(
  group: AlignmentGroup | null | undefined,
  unit: TranslationUnit | null | undefined,
  activeCue: SyncCue | null | undefined,
  currentTimeSeconds: number,
  groupCues?: readonly SyncCue[],
): number | null {
  if (!group || !unit || !activeCue || !group.translationUnitIds.includes(unit.id)) return null;

  const lineIds = unit.lineIds ?? [];
  const directLineIndex = lineIds.findIndex((id) => activeCue.targetIds.includes(id));
  const targetsUnitOrSource = activeCue.targetIds.includes(unit.id)
    || group.sourceSegmentIds.some((id) => activeCue.targetIds.includes(id));
  if (directLineIndex < 0 && !targetsUnitOrSource) return null;

  const lines = translationLines(unit);
  if (lines.length <= 1) return 0;

  if (directLineIndex > 0) return directLineIndex;
  if (directLineIndex === 0) {
    const otherSublineHasCue = groupCues?.some(
      (cue) => cue.id !== activeCue.id && lineIds.slice(1).some((id) => cue.targetIds.includes(id)),
    ) ?? false;
    if (otherSublineHasCue || groupCues === undefined) return 0;
  }

  const durationUs = activeCue.endUs - activeCue.startUs;
  if (durationUs <= 0) return 0;

  const weights = lines.map((line) => Math.max(1, line.trim().length));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const timeUs = currentTimeSeconds * 1_000_000;
  const elapsedRatio = Math.max(0, Math.min(1, (timeUs - activeCue.startUs) / durationUs));
  const targetWeight = elapsedRatio * totalWeight;
  let accumulated = 0;
  for (let index = 0; index < lines.length; index += 1) {
    accumulated += weights[index];
    if (targetWeight < accumulated) return index;
  }
  return lines.length - 1;
}

export function createTimelineTicks(duration: number, zoom: number): number[] {
  if (!duration) return [];
  const desired = Math.max(6, Math.round(10 * zoom));
  const rough = duration / desired;
  const power = 10 ** Math.floor(Math.log10(Math.max(rough, 0.1)));
  const step = [1, 2, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough) ?? 10 * power;
  const ticks: number[] = [];
  for (let time = 0; time <= duration; time += step) ticks.push(time);
  return ticks;
}

export function moveCueWithinNeighbors(
  cues: SyncCue[],
  cue: SyncCue,
  desiredStartUs: number,
  durationUs: number,
  gapUs = MIN_CUE_GAP_US,
): { startUs: number; endUs: number } {
  const lengthUs = Math.max(0, cue.endUs - cue.startUs);
  const limits = cueNeighborLimits(cues, cue, durationUs, gapUs);
  const maximumStartUs = Math.max(limits.minimumStartUs, limits.maximumEndUs - lengthUs);
  const startUs = Math.max(limits.minimumStartUs, Math.min(maximumStartUs, Math.round(desiredStartUs)));
  return { startUs, endUs: startUs + lengthUs };
}

export function snapTimelineMicroseconds(
  rawMicroseconds: number,
  durationMicroseconds: number,
  contentWidthPixels: number,
  framesPerSecond: number,
  magneticTargets: number[],
  magneticDistancePixels = 8,
): TimelineSnapResult {
  const duration = Math.max(0, Math.round(durationMicroseconds));
  const clamped = Math.max(0, Math.min(duration, rawMicroseconds));
  const frameUs = 1_000_000 / Math.max(1, framesPerSecond);
  const frameAligned = Math.max(0, Math.min(duration, Math.round(clamped / frameUs) * frameUs));
  const thresholdUs = contentWidthPixels > 0
    ? (duration / contentWidthPixels) * Math.max(0, magneticDistancePixels)
    : 0;
  let nearest: number | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of magneticTargets) {
    if (!Number.isFinite(candidate)) continue;
    const target = Math.max(0, Math.min(duration, Math.round(candidate)));
    const distance = Math.abs(clamped - target);
    if (distance <= thresholdUs && distance < nearestDistance) {
      nearest = target;
      nearestDistance = distance;
    }
  }
  return {
    microseconds: Math.round(nearest ?? frameAligned),
    magneticTargetUs: nearest,
  };
}

export function formatClock(seconds: number, milliseconds = false): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const fraction = Math.floor((safe % 1) * 1000);
  const base = hours > 0
    ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return milliseconds ? `${base}.${String(fraction).padStart(3, '0')}` : base;
}

function subtitleTime(microseconds: number, decimalSeparator: ',' | '.'): string {
  const milliseconds = Math.max(0, Math.round(microseconds / 1000));
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const seconds = Math.floor((milliseconds % 60_000) / 1000);
  const millis = milliseconds % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}${decimalSeparator}${String(millis).padStart(3, '0')}`;
}

export function cueText(project: VerseProject, cue: SyncCue, role: SyncRole): string {
  if (role === 'source') {
    return cue.targetIds
      .map((id) => project.sourceSegments.find((segment) => segment.id === id)?.text.trim() ?? '')
      .filter(Boolean)
      .join('\n');
  }
  return cue.targetIds
    .map((id) => {
      const unit = project.translations.find((candidate) => candidate.id === id || candidate.lineIds?.includes(id));
      if (!unit) return '';
      const lineIndex = unit.lineIds?.indexOf(id) ?? -1;
      return lineIndex >= 0
        ? (translationLines(unit)[lineIndex] ?? '').trim()
        : selectedVariant(unit)?.text.trim() ?? '';
    })
    .filter(Boolean)
    .join('\n');
}

export type SubtitleFormat = 'srt' | 'vtt' | 'lrc';
export type ExportTrackTarget = SyncRole | 'original-from-translation';

export interface SubtitleValidationMessages {
  emptyTrack: string;
  invalidCue: string;
}

export interface SubtitleExport {
  contents: string;
  totalCueCount: number;
  exportedCueCount: number;
  omittedCueCount: number;
}

const defaultSubtitleValidationMessages: SubtitleValidationMessages = {
  emptyTrack: 'A trilha ainda não possui versos sincronizados.',
  invalidCue: 'Há um cue com duração inválida. Ajuste seus limites antes de exportar.',
};

/**
 * Derives one cue per original verse group from its synchronized translation cues,
 * spanning from the earliest translation start to the latest translation end.
 */
export function derivedOriginalCuesFromTranslation(project: VerseProject): SyncCue[] {
  const translationTrack = project.syncTracks?.find((candidate) => candidate.role === 'translation');
  if (!translationTrack?.cues.length) return [];

  const sourceById = new Map(project.sourceSegments.map((segment) => [segment.id, segment]));
  const translationById = new Map(project.translations.map((unit) => [unit.id, unit]));
  const cuesByTargetId = new Map<string, SyncCue[]>();
  for (const cue of translationTrack.cues) {
    for (const id of cue.targetIds) {
      const list = cuesByTargetId.get(id);
      if (list) list.push(cue);
      else cuesByTargetId.set(id, [cue]);
    }
  }

  const derived: SyncCue[] = [];
  for (const group of project.alignmentGroups) {
    const lineSourceIds = group.sourceSegmentIds.filter((id) => {
      const segment = sourceById.get(id);
      return segment?.kind === 'line' && segment.text.trim().length > 0;
    });
    if (!lineSourceIds.length) continue;

    const groupCueSet = new Set<SyncCue>();
    for (const unitId of group.translationUnitIds) {
      const unit = translationById.get(unitId);
      if (!unit) continue;
      for (const targetId of [unit.id, ...(unit.lineIds ?? [])]) {
        for (const cue of cuesByTargetId.get(targetId) ?? []) {
          groupCueSet.add(cue);
        }
      }
    }
    if (groupCueSet.size === 0) continue;

    const groupCues = [...groupCueSet];
    let firstCue = groupCues[0];
    let lastCue = groupCues[0];
    for (const cue of groupCues) {
      if (cue.startUs < firstCue.startUs || (cue.startUs === firstCue.startUs && cue.endUs < firstCue.endUs)) {
        firstCue = cue;
      }
      if (cue.endUs > lastCue.endUs || (cue.endUs === lastCue.endUs && cue.startUs > lastCue.startUs)) {
        lastCue = cue;
      }
    }

    let animation: SyncCue['animation'];
    if (firstCue.animation || lastCue.animation) {
      const firstAnim = normalizeTextAnimation(firstCue.animation);
      const lastAnim = normalizeTextAnimation(lastCue.animation);
      const composed = {
        entrance: firstAnim.entrance,
        entranceDurationFrames: firstAnim.entranceDurationFrames,
        entranceEasing: firstAnim.entranceEasing,
        exit: lastAnim.exit,
        exitDurationFrames: lastAnim.exitDurationFrames,
        exitEasing: lastAnim.exitEasing,
      };
      if (hasActiveTextAnimation(composed)) animation = composed;
    }

    derived.push({
      id: `derived-source-${group.id}`,
      targetIds: lineSourceIds,
      startUs: firstCue.startUs,
      endUs: lastCue.endUs,
      textMode: 'source',
      ...(animation ? { animation } : {}),
    });
  }

  return sortedCues(derived);
}

/**
 * Resolves and validates ordered `(cue, text)` pairs for subtitle or Studio export.
 */
export function resolveExportEntries(
  project: VerseProject,
  target: ExportTrackTarget,
  messages: SubtitleValidationMessages = defaultSubtitleValidationMessages,
): Array<{ cue: SyncCue; text: string }> {
  if (target === 'original-from-translation') {
    const translationTrack = project.syncTracks?.find((candidate) => candidate.role === 'translation');
    if (!translationTrack?.cues.length) throw new Error(messages.emptyTrack);
    if (translationTrack.cues.some((cue) => cue.endUs <= cue.startUs)) {
      throw new Error(messages.invalidCue);
    }
    const cues = derivedOriginalCuesFromTranslation(project);
    if (!cues.length) throw new Error(messages.emptyTrack);
    return cues.map((cue) => ({ cue, text: cueText(project, cue, 'source') }));
  }

  const track = project.syncTracks?.find((candidate) => candidate.role === target);
  if (!track?.cues.length) throw new Error(messages.emptyTrack);
  if (track.cues.some((cue) => cue.endUs <= cue.startUs)) {
    throw new Error(messages.invalidCue);
  }
  return [...track.cues]
    .sort((a, b) => a.startUs - b.startUs || a.endUs - b.endUs || a.id.localeCompare(b.id))
    .map((cue) => ({ cue, text: cueText(project, cue, target) }));
}

export function createSubtitleExport(
  project: VerseProject,
  target: ExportTrackTarget,
  format: SubtitleFormat,
  messages: SubtitleValidationMessages = defaultSubtitleValidationMessages,
): SubtitleExport {
  const entries = resolveExportEntries(project, target, messages);
  const exportable = entries.filter((entry) => entry.text);
  const blocks = exportable.map(({ cue, text }, index) => {
    if (format === 'srt') return `${index + 1}\n${subtitleTime(cue.startUs, ',')} --> ${subtitleTime(cue.endUs, ',')}\n${text}`;
    if (format === 'vtt') return `${subtitleTime(cue.startUs, '.')} --> ${subtitleTime(cue.endUs, '.')}\n${text}`;
    return `${lrcTime(cue.startUs)}${text.replace(/\n+/g, ' / ')}`;
  });
  const body = blocks.length ? `${blocks.join(format === 'lrc' ? '\n' : '\n\n')}\n` : '';
  const lrcHeader = [
    `[ti:${lrcMetadata(project.metadata.title)}]`,
    project.metadata.artist ? `[ar:${lrcMetadata(project.metadata.artist)}]` : '',
    project.metadata.album ? `[al:${lrcMetadata(project.metadata.album)}]` : '',
    '[by:ZYYK Verse]',
  ].filter(Boolean).join('\n');
  return {
    contents: format === 'vtt' ? `WEBVTT\n\n${body}` : format === 'lrc' ? `${lrcHeader}\n\n${body}` : body,
    totalCueCount: entries.length,
    exportedCueCount: exportable.length,
    omittedCueCount: entries.length - exportable.length,
  };
}

function lrcTime(microseconds: number): string {
  const centiseconds = Math.max(0, Math.round(microseconds / 10_000));
  const minutes = Math.floor(centiseconds / 6_000);
  const seconds = Math.floor((centiseconds % 6_000) / 100);
  const fraction = centiseconds % 100;
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(fraction).padStart(2, '0')}]`;
}

function lrcMetadata(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replaceAll(']', ')').trim();
}

export function projectToSrt(
  project: VerseProject,
  target: ExportTrackTarget,
  messages: SubtitleValidationMessages = defaultSubtitleValidationMessages,
): string {
  return createSubtitleExport(project, target, 'srt', messages).contents;
}
