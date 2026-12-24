import type {
  AlignmentGroup,
  ParsedLyrics,
  SourceSegment,
  TranslationUnit,
  TranslationVariant,
  VerseProject,
} from '../types/project.ts';

export function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `verse-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function createEmptyProject(title = 'Sem título'): VerseProject {
  const now = new Date().toISOString();
  return {
    format: 'zyyk-verse-project',
    version: 1,
    revision: 0,
    metadata: {
      id: newId(),
      title,
      artist: '',
      album: '',
      createdAt: now,
      updatedAt: now,
    },
    languages: { source: 'en', target: 'pt-BR' },
    sourceSegments: [],
    translations: [],
    alignmentGroups: [],
    audio: null,
    syncTracks: [],
  };
}

export function createEmptyTranslation(): TranslationUnit {
  return {
    id: newId(),
    lineIds: [newId()],
    variants: [],
    selectedVariantId: null,
    status: 'pending',
    notes: '',
  };
}

export function createVariant(text = ''): TranslationVariant {
  const now = new Date().toISOString();
  return { id: newId(), text, notes: '', createdAt: now, updatedAt: now };
}

export function parseLyricsLocally(raw: string): ParsedLyrics {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const sourceSegments: SourceSegment[] = [];
  const translations: TranslationUnit[] = [];
  const alignmentGroups: AlignmentGroup[] = [];
  let pendingBreak = false;
  let lineCount = 0;
  let sectionCount = 0;

  const pushSection = (label: string | null) => {
    const source: SourceSegment = { id: newId(), kind: 'section', text: '', label };
    sourceSegments.push(source);
    alignmentGroups.push({ id: newId(), sourceSegmentIds: [source.id], translationUnitIds: [] });
    sectionCount += 1;
  };

  for (const rawLine of normalized.split('\n')) {
    const line = rawLine.trimEnd();
    if (!line.trim()) {
      pendingBreak = sourceSegments.length > 0;
      continue;
    }
    const trimmed = line.trim();
    const explicitSection = trimmed.startsWith('[') && trimmed.endsWith(']') && trimmed.length > 2
      ? trimmed.slice(1, -1).trim()
      : null;
    if (pendingBreak && !explicitSection) pushSection(null);
    pendingBreak = false;
    if (explicitSection) {
      pushSection(explicitSection);
      continue;
    }
    const source: SourceSegment = { id: newId(), kind: 'line', text: line, label: null };
    const translation = createEmptyTranslation();
    sourceSegments.push(source);
    translations.push(translation);
    alignmentGroups.push({
      id: newId(),
      sourceSegmentIds: [source.id],
      translationUnitIds: [translation.id],
    });
    lineCount += 1;
  }
  return { sourceSegments, translations, alignmentGroups, lineCount, sectionCount };
}

export function selectedVariant(unit: TranslationUnit | null | undefined): TranslationVariant | null {
  if (!unit?.selectedVariantId) return null;
  return unit.variants.find((variant) => variant.id === unit.selectedVariantId) ?? null;
}

export function translationLines(unit: TranslationUnit | null | undefined): string[] {
  return selectedVariant(unit)?.text.split('\n') ?? [''];
}

function groupOriginalText(
  group: AlignmentGroup,
  sourceById: Map<string, SourceSegment>,
): string {
  return group.sourceSegmentIds
    .map((id) => sourceById.get(id))
    .filter((segment): segment is SourceSegment => segment?.kind === 'line')
    .map((segment) => segment.text.trim())
    .join('\n');
}

function findEquivalentUnits(
  project: VerseProject,
  sourceUnitId: string,
): { sourceUnit: TranslationUnit; candidates: TranslationUnit[] } | null {
  const sourceById = new Map(project.sourceSegments.map((segment) => [segment.id, segment]));
  const translationById = new Map(project.translations.map((unit) => [unit.id, unit]));
  const sourceGroup = project.alignmentGroups.find((group) => group.translationUnitIds.includes(sourceUnitId));
  const sourceUnit = translationById.get(sourceUnitId);
  if (!sourceGroup || !sourceUnit) return null;
  const originalText = groupOriginalText(sourceGroup, sourceById);
  if (!originalText) return null;

  const candidates: TranslationUnit[] = [];
  for (const group of project.alignmentGroups) {
    if (group.id === sourceGroup.id) continue;
    if (groupOriginalText(group, sourceById) !== originalText) continue;
    const candidate = group.translationUnitIds.map((id) => translationById.get(id)).find(Boolean);
    if (candidate) candidates.push(candidate);
  }
  return { sourceUnit, candidates };
}

function syncUnitLineIds(project: VerseProject, unit: TranslationUnit): void {
  const lineCount = Math.max(1, translationLines(unit).length);
  unit.lineIds ??= [];
  while (unit.lineIds.length < lineCount) unit.lineIds.push(newId());
  const removedIds = unit.lineIds.length > lineCount ? unit.lineIds.splice(lineCount) : [];

  const translationTrack = project.syncTracks?.find((track) => track.role === 'translation');
  if (!translationTrack) return;

  if (lineCount > 1) {
    const legacyCue = translationTrack.cues.find((cue) => cue.targetIds.includes(unit.id));
    if (legacyCue) {
      legacyCue.targetIds = legacyCue.targetIds.map((id) => (id === unit.id ? unit.lineIds[0] : id));
    }
  }
  if (removedIds.length > 0) {
    const removedSet = new Set(removedIds);
    translationTrack.cues = translationTrack.cues
      .map((cue) => (cue.targetIds.some((id) => removedSet.has(id))
        ? { ...cue, targetIds: cue.targetIds.filter((id) => !removedSet.has(id)) }
        : cue))
      .filter((cue) => cue.targetIds.length > 0);
  }
}

function applyTranslationCopy(
  project: VerseProject,
  target: TranslationUnit,
  sourceText: string,
  sourceStatus: TranslationUnit['status'],
): void {
  let variant = selectedVariant(target);
  if (!variant) {
    variant = createVariant();
    target.variants.push(variant);
    target.selectedVariantId = variant.id;
  }
  variant.text = sourceText;
  variant.updatedAt = new Date().toISOString();
  target.status = sourceStatus;
  syncUnitLineIds(project, target);
}

/**
 * Returns equivalent translation units (matching trimmed original lines) whose
 * selected translation text differs from `sourceUnitId`.
 */
export function findDivergentDuplicateUnits(
  project: VerseProject,
  sourceUnitId: string,
): TranslationUnit[] {
  const match = findEquivalentUnits(project, sourceUnitId);
  if (!match) return [];
  const sourceText = selectedVariant(match.sourceUnit)?.text ?? '';
  return match.candidates.filter((candidate) => (selectedVariant(candidate)?.text ?? '') !== sourceText);
}

/**
 * Keeps non-completed translations aligned to an exactly repeated original in lockstep.
 * Units already marked as `completed` are preserved so later edits do not silently
 * overwrite reviewed repetitions.
 */
export function syncExactDuplicateTranslations(
  project: VerseProject,
  sourceUnitId: string,
): TranslationUnit[] {
  const match = findEquivalentUnits(project, sourceUnitId);
  if (!match) return [];
  const sourceText = selectedVariant(match.sourceUnit)?.text ?? '';
  const changed: TranslationUnit[] = [];
  for (const candidate of match.candidates) {
    if (candidate.status === 'completed') continue;
    applyTranslationCopy(project, candidate, sourceText, match.sourceUnit.status);
    changed.push(candidate);
  }
  return changed;
}

/**
 * Explicitly propagates the selected translation (and lineIds structure) from
 * `sourceUnitId` to all divergent equivalent units, including completed ones.
 */
export function propagateTranslationToDuplicates(
  project: VerseProject,
  sourceUnitId: string,
): number {
  const match = findEquivalentUnits(project, sourceUnitId);
  if (!match) return 0;
  const sourceText = selectedVariant(match.sourceUnit)?.text ?? '';
  let updated = 0;
  for (const candidate of match.candidates) {
    if ((selectedVariant(candidate)?.text ?? '') === sourceText) continue;
    applyTranslationCopy(project, candidate, sourceText, match.sourceUnit.status);
    updated += 1;
  }
  return updated;
}

export function cloneProject(project: VerseProject): VerseProject {
  // Svelte 5 wraps `$state` objects in deeply reactive proxies. The browser's
  // structuredClone rejects those proxies with a DataCloneError, which used to
  // break import, undo/redo and save as soon as they received the live project.
  // The project format is deliberately JSON-only, so a JSON round-trip is the
  // appropriate boundary between reactive UI state and persistent snapshots.
  return JSON.parse(JSON.stringify(project)) as VerseProject;
}
