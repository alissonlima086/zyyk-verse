<script lang="ts">
  import { onMount } from 'svelte';
  import {
    cloneProject,
    createEmptyProject,
    createEmptyTranslation,
    createVariant,
    findDivergentDuplicateUnits,
    newId,
    parseLyricsLocally,
    propagateTranslationToDuplicates,
    selectedVariant,
    syncExactDuplicateTranslations,
    translationLines,
  } from '#lib/domain/lyrics.ts';
  import {
    activeTranslationSublineIndex,
    cueNeighborLimits,
    cueContextAtTime,
    createSubtitleExport,
    createTimelineTicks,
    formatClock,
    snapTimelineMicroseconds,
    sortedCues,
    type ExportTrackTarget,
    type SubtitleFormat,
  } from '#lib/domain/sync.ts';
  import Icon from '#lib/components/ui/Icon.svelte';
  import Menu from '#lib/components/ui/Menu.svelte';
  import ModalShell from '#lib/components/ui/ModalShell.svelte';
  import SegmentedControl from '#lib/components/ui/SegmentedControl.svelte';
  import SettingsModal from '#lib/components/settings/SettingsModal.svelte';
  import CueAnimationInspector, {
    type AnimationChangeDetail,
    type CueSublineOption,
  } from '#lib/components/studio/CueAnimationInspector.svelte';
  import StudioExportFields from '#lib/components/export/StudioExportFields.svelte';
  import {
    createDefaultStudioExportDefaults,
    hasActiveTextAnimation,
    normalizeTextAnimation,
  } from '#lib/domain/studioAnimation.ts';
  import { createStudioProjectExport } from '#lib/domain/studioExport.ts';
  import {
    applyLuaAnimationPatches,
    buildCueAnimationEventContext,
    createDefaultAppSettings,
    type AppSettings,
    type LuaEventName,
    type LuaPluginInfo,
  } from '#lib/domain/pluginPatches.ts';
  import { loadAppSettings, saveAppSettings } from '#lib/services/appConfigBackend.ts';
  import {
    chooseLuaExportPath,
    chooseLuaImportPath,
    deleteLuaPlugin,
    exportLuaPlugin,
    importLuaPlugin,
    listLuaPlugins,
    runLuaEvent,
    saveLuaPlugin,
    toggleLuaPlugin,
  } from '#lib/services/pluginBackend.ts';
  import {
    chooseAudioFile,
    chooseExportPath,
    chooseVaultFolder,
    createVaultFolder,
    createVaultProject,
    decodeProjectAudio,
    deleteVaultEntry,
    importProjectAudio,
    listVault,
    loadWaveformCache,
    moveVaultEntry,
    openProject,
    parseLyrics,
    renameVaultEntry,
    resolveProjectAudio,
    saveWaveformCache,
    saveProject,
    writeExportFile,
  } from '#lib/services/projectBackend.ts';
  import { audioEngine, normalizeVolume } from '#lib/services/audioEngine.ts';
  import { normalizeLocale, supportedLocales, translate, type Locale, type TranslationParams } from '#lib/i18n.ts';
  import { insertVaultEntry, moveVaultEntryInTree, removeVaultEntry, renameVaultEntryInTree, vaultCreatePlacement } from '#lib/domain/vault.ts';
  import {
    createHistoryEntry,
    restoreHistoryEntry,
    sameProjectContent,
    trimHistory,
    type ProjectHistoryEntry,
  } from '#lib/domain/history.ts';
  import type {
    AlignmentGroup,
    ProgressStatus,
    SourceSegment,
    StudioExportDefaults,
    SyncCue,
    SyncRole,
    SyncTrack,
    TextAnimationConfig,
    TextAnimationEntrance,
    TextAnimationExit,
    TranslationUnit,
    VaultEntry,
    VerseProject,
  } from '#lib/types/project.ts';

  type ExportFormatOption = SubtitleFormat | 'studio';

  let locale = $state<Locale>('pt-BR');
  const t = (key: Parameters<typeof translate>[1], params?: TranslationParams) => translate(locale, key, params);
  let project = $state<VerseProject>(createEmptyProject(t('newSong')));
  let filePath = $state<string | null>(null);
  let dirty = $state(false);
  let saving = $state(false);
  let vaultOpen = $state(true);
  let detailsOpen = $state(false);
  let showImport = $state(false);
  let showExport = $state(false);
  let showSettings = $state(false);
  let appSettings = $state<AppSettings>(createDefaultAppSettings());
  let luaPlugins = $state<LuaPluginInfo[]>([]);
  let luaPluginsDir = $state('');
  let exportFormat = $state<ExportFormatOption>('srt');
  let exportContent = $state<ExportTrackTarget>('translation');
  let studioExportTitle = $state('');
  let exportPath = $state('');
  let exportFailure = $state('');
  let exporting = $state(false);
  let importText = $state('');
  let importTitle = $state(t('newSong'));
  let importError = $state('');
  let selectedGroupId = $state<string | null>(null);
  let selectedSublineIndex = $state(0);
  let lastSelectedGroupId: string | null = null;
  let editingKey: string | null = null;
  let editingStartVersion = 0;
  let editingTranslationUnit: TranslationUnit | null = null;
  // History snapshots are immutable. Keeping them raw avoids Svelte wrapping
  // every field of every historical project in reactive proxies.
  let undoStack = $state.raw<ProjectHistoryEntry[]>([]);
  let redoStack = $state.raw<ProjectHistoryEntry[]>([]);
  let toast = $state('');
  let vaultPath = $state<string | null>(null);
  let vaultEntries = $state<VaultEntry[]>([]);
  let vaultReady = $state(false);
  let vaultSearch = $state('');
  let selectedFolderPath = $state<string | null>(null);
  let expandedFolderPaths = $state<string[]>([]);
  let renameTarget = $state<VaultEntry | null>(null);
  let renameName = $state('');
  let draggedVaultPath = $state<string | null>(null);
  let audioUrl = $state('');
  let audioDropActive = $state(false);
  let newMenuOpen = $state(false);
  let createMode = $state<'project' | 'folder' | null>(null);
  let createName = $state('');
  let vaultDragActive = $state(false);
  let vaultDropTarget = $state<string | null>(null);
  let audioError = $state('');
  let contextMenu = $state<{ x: number; y: number; entry: VaultEntry | null } | null>(null);
  let dragStart: { x: number; y: number; path: string } | null = null;
  let suppressVaultClick = false;
  let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  let saveRequested = false;
  let activeSave: Promise<boolean> | null = null;
  let changeVersion = 0;
  let playbackAnimationFrame: number | null = null;
  let lastPlaybackPaint = 0;
  let visualTime = 0;
  const TIMELINE_FPS = 30;
  const REACTIVE_CLOCK_INTERVAL_MS = 1000 / TIMELINE_FPS;
  const FRAME_US = Math.round(1_000_000 / TIMELINE_FPS);
  let timelineContent: HTMLDivElement;
  let playheadElement: HTMLDivElement;
  let timelineRenderWidth = 0;
  let audioDuration = $state(0);
  let currentTime = $state(0);
  let audioPlaying = $state(false);
  let playbackRequested = $state(false);
  let audioReady = $state(false);
  let waveformPeaks = $state<number[]>([]);
  let waveformLoading = $state(false);
  let audioLoadGeneration = 0;
  let audioLoadAbort: AbortController | null = null;
  let textareaResizeFrame: number | null = null;
  const pendingTextareaResizes = new Set<HTMLTextAreaElement>();
  let timelineZoom = $state(1);
  let editorZoom = $state(1);
  let audioVolume = $state(1);
  const syncRole: SyncRole = 'translation';
  let draggingCue: {
    cue: SyncCue;
    boundary: 'start' | 'end' | 'move';
    grabOffsetUs?: number;
    pointerStartX?: number;
    started?: boolean;
    timelineLeft: number;
    timelineWidth: number;
    snapTargets: number[];
    minimumStartUs: number;
    maximumEndUs: number;
  } | null = null;
  let scrubbingPlayhead = $state(false);
  let scrubTargetTime: number | null = null;
  let scrubResumePlayback = false;
  let snapGuideUs = $state<number | null>(null);
  let lastAutoScrolledCueId: string | null = null;
  let lastResizedPlayheadGroupId: string | null = null;

  const completedCount = $derived(project.translations.filter((unit) => unit.status === 'completed').length);
  const canUndo = $derived(undoStack.length > 0);
  const canRedo = $derived(redoStack.length > 0);
  const undoLabel = $derived(undoStack.at(-1)?.label ?? t('change'));
  const redoLabel = $derived(redoStack.at(-1)?.label ?? t('change'));
  const progress = $derived(project.translations.length ? Math.round((completedCount / project.translations.length) * 100) : 0);
  const sourceIndex = $derived.by(() => new Map(project.sourceSegments.map((segment) => [segment.id, segment])));
  const translationIndex = $derived.by(() => new Map(project.translations.map((unit) => [unit.id, unit])));
  const groupByTarget = $derived.by(() => {
    const index = new Map<string, AlignmentGroup>();
    for (const group of project.alignmentGroups) {
      for (const id of [...group.sourceSegmentIds, ...group.translationUnitIds]) index.set(id, group);
      for (const unitId of group.translationUnitIds) {
        for (const lineId of translationIndex.get(unitId)?.lineIds ?? []) index.set(lineId, group);
      }
    }
    return index;
  });
  const cueByTarget = $derived.by(() => {
    const index: Record<SyncRole, Map<string, SyncCue>> = { source: new Map(), translation: new Map() };
    for (const track of project.syncTracks ?? []) {
      for (const cue of track.cues) for (const id of cue.targetIds) index[track.role].set(id, cue);
    }
    return index;
  });
  const lineLabels = $derived.by(() => {
    const labels = new Map<string, string>();
    let count = 0;
    for (const group of project.alignmentGroups) {
      const size = group.sourceSegmentIds.filter((id) => sourceIndex.get(id)?.kind === 'line').length;
      if (!size) continue;
      const first = count + 1;
      count += size;
      labels.set(group.id, size > 1 ? `${String(first).padStart(2, '0')}–${String(count).padStart(2, '0')}` : String(count).padStart(2, '0'));
    }
    return labels;
  });
  const importPreview = $derived.by(() => {
    if (!importText.trim()) return { lineCount: 0, sectionCount: 0 };
    const parsed = parseLyricsLocally(importText);
    return { lineCount: parsed.lineCount, sectionCount: parsed.sectionCount };
  });
  const studioExportDefaults = $derived<StudioExportDefaults>(
    project.studioExportDefaults ?? createDefaultStudioExportDefaults(),
  );
  const exportSummary = $derived.by(() => {
    if (!showExport) return { result: null, error: '' };
    const messages = {
      emptyTrack: t('emptySyncTrack'),
      invalidCue: t('invalidCue'),
    };
    try {
      if (exportFormat === 'studio') {
        return {
          result: createStudioProjectExport(project, exportContent, {
            title: studioExportTitle.trim() || project.metadata.title || t('untitled'),
            width: studioExportDefaults.width,
            height: studioExportDefaults.height,
            fps: studioExportDefaults.fps,
            defaultAnimation: studioExportDefaults.defaultAnimation,
            messages,
          }),
          error: '',
        };
      }
      return {
        result: createSubtitleExport(project, exportContent, exportFormat, messages),
        error: '',
      };
    } catch (error) {
      return { result: null, error: String(error instanceof Error ? error.message : error) };
    }
  });
  const exportPreview = $derived(exportSummary.result?.contents.slice(0, 1_600) ?? '');
  const selectedGroup = $derived(project.alignmentGroups.find((group) => group.id === selectedGroupId) ?? null);
  const selectedUnit = $derived(translationFor(selectedGroup));
  const selectedGroupSyncedSublines = $derived.by<CueSublineOption[]>(() => {
    if (!selectedGroup || !selectedUnit) return [];
    const lines = translationLines(selectedUnit);
    const items: CueSublineOption[] = [];
    for (let idx = 0; idx < lines.length; idx += 1) {
      const cue = cueForTranslationLine(selectedGroup, idx);
      if (cue) items.push({ index: idx, cue, text: lines[idx] ?? '' });
    }
    return items;
  });
  const hasEnabledAnimationPlugins = $derived(
    luaPlugins.some(
      (plugin) =>
        plugin.enabled
        && (
          plugin.events.includes('*')
          || plugin.events.includes('cue.animation.exit.changed')
          || plugin.events.includes('cue.animation.entrance.changed')
        ),
    ),
  );

  $effect(() => {
    if (selectedGroupId !== lastSelectedGroupId) {
      lastSelectedGroupId = selectedGroupId;
      if (selectedGroupSyncedSublines.length > 0 && !selectedGroupSyncedSublines.some((entry) => entry.index === selectedSublineIndex)) {
        selectedSublineIndex = selectedGroupSyncedSublines[0].index;
      } else if (selectedGroupSyncedSublines.length === 0) {
        selectedSublineIndex = 0;
      }
      return;
    }
    const maxIndex = selectedUnit ? Math.max(0, translationLines(selectedUnit).length - 1) : 0;
    if (selectedSublineIndex > maxIndex) selectedSublineIndex = 0;
  });
  const activeTrack = $derived(project.syncTracks?.find((track) => track.role === syncRole) ?? null);
  const hasAnyProjectAnimation = $derived(
    (activeTrack?.cues ?? []).some((cue) => hasActiveTextAnimation(cue.animation)),
  );
  const activeCuesSorted = $derived.by(() => sortedCues(activeTrack?.cues ?? []));
  const playheadContext = $derived.by(() => {
    return cueContextAtTime(activeCuesSorted, currentTime);
  });
  const playheadCurrentGroupId = $derived(groupForCue(playheadContext.current)?.id ?? null);
  const playheadPreviousGroupId = $derived(groupForCue(playheadContext.previous)?.id ?? null);
  const playheadFocusCueId = $derived(playheadContext.current?.id ?? playheadContext.previous?.id ?? null);
  const playheadFocusGroupId = $derived(playheadCurrentGroupId ?? playheadPreviousGroupId);
  const timelineTicks = $derived.by(() => createTimelineTicks(audioDuration, timelineZoom));
  const waveformPath = $derived.by(() => {
    if (!waveformPeaks.length) return '';
    const top = waveformPeaks.map((peak, index) => `${index},${1 - peak}`).join(' L');
    const bottom = waveformPeaks.map((peak, index) => `${waveformPeaks.length - index - 1},${1 + waveformPeaks[waveformPeaks.length - index - 1]}`).join(' L');
    return `M${top} L${bottom} Z`;
  });
  const flatVaultEntries = $derived.by(() => {
    const result: Array<{ entry: VaultEntry; depth: number; expanded: boolean }> = [];
    const query = vaultSearch.trim().toLowerCase();
    const visit = (entries: VaultEntry[], depth: number) => {
      for (const entry of entries) {
        if (query && !vaultEntryMatches(entry, query)) continue;
        const expanded = entry.kind === 'folder' && (Boolean(query) || expandedFolderPaths.includes(entry.path));
        result.push({ entry, depth, expanded });
        if (entry.kind === 'folder' && expanded) visit(entry.children, depth + 1);
      }
    };
    visit(vaultEntries, 0);
    return result;
  });
  const createPlacement = $derived(vaultCreatePlacement(flatVaultEntries, selectedFolderPath));

  function vaultEntryMatches(entry: VaultEntry, query: string): boolean {
    return entry.name.toLowerCase().includes(query)
      || (entry.kind === 'folder' && entry.children.some((child) => vaultEntryMatches(child, query)));
  }

  $effect(() => {
    if (!audioPlaying) return;
    const focusCueId = playheadFocusCueId;
    const groupId = playheadFocusGroupId;
    if (!focusCueId || !groupId) return;
    if (focusCueId === lastAutoScrolledCueId) return;
    lastAutoScrolledCueId = focusCueId;
    requestAnimationFrame(() => {
      const scroller = document.querySelector<HTMLElement>('.editor-scroll');
      if (!scroller) return;
      const rows = Array.from(scroller.querySelectorAll<HTMLElement>('.lyric-row'));
      const activeIndex = rows.findIndex((row) => row.dataset.groupId === groupId);
      if (activeIndex < 0) return;
      const activeRow = rows[activeIndex];
      const bufferedRow = rows[Math.min(rows.length - 1, activeIndex + 2)];
      const viewport = scroller.getBoundingClientRect();
      const activeBounds = activeRow.getBoundingClientRect();
      const bufferedBounds = bufferedRow.getBoundingClientRect();
      if (activeBounds.top < viewport.top + 8) {
        scroller.scrollBy({ top: activeBounds.top - viewport.top - 8, behavior: 'smooth' });
      } else if (bufferedBounds.bottom > viewport.bottom - 10) {
        scroller.scrollBy({ top: bufferedBounds.bottom - viewport.bottom + 10, behavior: 'smooth' });
      }
    });
  });

  $effect(() => {
    // Zoom e mudanças estruturais podem alterar todas as quebras de linha.
    editorZoom;
    project.alignmentGroups.length;
    scheduleEditorTextareaResize();
  });

  $effect(() => {
    // O destaque muda o peso da fonte. Ajusta apenas a linha que entrou e a
    // que saiu do playhead, e somente quando o grupo realmente muda.
    const currentGroupId = playheadCurrentGroupId;
    if (currentGroupId === lastResizedPlayheadGroupId) return;
    scheduleGroupTextareaResize(lastResizedPlayheadGroupId);
    scheduleGroupTextareaResize(currentGroupId);
    lastResizedPlayheadGroupId = currentGroupId;
  });

  function resizeTextarea(textarea: HTMLTextAreaElement) {
    textarea.style.height = '0px';
    textarea.style.height = `${textarea.scrollHeight}px`;
  }

  function scheduleTextareaResize(textarea: HTMLTextAreaElement) {
    pendingTextareaResizes.add(textarea);
    if (textareaResizeFrame !== null) return;
    textareaResizeFrame = requestAnimationFrame(() => {
      for (const pending of pendingTextareaResizes) resizeTextarea(pending);
      pendingTextareaResizes.clear();
      textareaResizeFrame = null;
    });
  }

  function scheduleEditorTextareaResize() {
    document.querySelectorAll<HTMLTextAreaElement>('.lyric-row textarea').forEach(scheduleTextareaResize);
  }

  function scheduleGroupTextareaResize(groupId: string | null) {
    if (!groupId) return;
    document.querySelectorAll<HTMLElement>('.lyric-row').forEach((row) => {
      if (row.dataset.groupId !== groupId) return;
      row.querySelectorAll<HTMLTextAreaElement>('textarea').forEach(scheduleTextareaResize);
    });
  }

  function sourceFor(id: string): SourceSegment | null {
    return sourceIndex.get(id) ?? null;
  }

  function sourcesFor(group: AlignmentGroup | null): SourceSegment[] {
    if (!group) return [];
    return group.sourceSegmentIds.map(sourceFor).filter((segment): segment is SourceSegment => Boolean(segment));
  }

  function translationFor(group: AlignmentGroup | null): TranslationUnit | null {
    const id = group?.translationUnitIds[0];
    return id ? translationIndex.get(id) ?? null : null;
  }

  function translationTargetId(unit: TranslationUnit, lineIndex: number): string {
    return unit.lineIds?.[lineIndex] ?? (lineIndex === 0 ? unit.id : '');
  }

  function ensureTranslationLineIds(unit: TranslationUnit, count = translationLines(unit).length) {
    unit.lineIds ??= [];
    while (unit.lineIds.length < Math.max(1, count)) unit.lineIds.push(newId());
    if (count > 1) {
      const track = trackFor('translation');
      const legacyCue = track?.cues.find((cue) => cue.targetIds.includes(unit.id));
      if (legacyCue) legacyCue.targetIds = legacyCue.targetIds.map((id) => id === unit.id ? unit.lineIds[0] : id);
    }
  }

  function targetIdsFor(group: AlignmentGroup, role: SyncRole, translationLineIndex = 0): string[] {
    const unit = translationFor(group);
    return role === 'source'
      ? group.sourceSegmentIds.filter((id) => sourceFor(id)?.kind === 'line')
      : unit ? [translationTargetId(unit, translationLineIndex)].filter(Boolean) : [];
  }

  function trackFor(role: SyncRole, create = false): SyncTrack | null {
    project.syncTracks ??= [];
    let track = project.syncTracks.find((candidate) => candidate.role === role) ?? null;
    if (!track && create) {
      track = { id: newId(), role, cues: [] };
      project.syncTracks.push(track);
    }
    return track;
  }

  function cueForGroup(group: AlignmentGroup | null, role = syncRole): SyncCue | null {
    if (!group) return null;
    const unit = translationFor(group);
    const ids = role === 'translation' && unit
      ? [unit.id, ...(unit.lineIds ?? [])]
      : targetIdsFor(group, role);
    for (const id of ids) {
      const cue = cueByTarget[role].get(id);
      if (cue) return cue;
    }
    return null;
  }

  function cueForTranslationLine(group: AlignmentGroup, lineIndex: number): SyncCue | null {
    const unit = translationFor(group);
    if (!unit) return null;
    return cueByTarget.translation.get(translationTargetId(unit, lineIndex))
      ?? (lineIndex === 0 ? cueByTarget.translation.get(unit.id) ?? null : null);
  }

  function groupForCue(cue: SyncCue | null | undefined): AlignmentGroup | null {
    if (!cue) return null;
    return cue.targetIds.map((id) => groupByTarget.get(id)).find(Boolean) ?? null;
  }

  function lineNumber(groupIndex: number): string {
    return lineLabels.get(project.alignmentGroups[groupIndex]?.id) ?? '00';
  }

  function cuePreview(group: AlignmentGroup | null, cue?: SyncCue | null): string {
    if (!group) return t('emptyVerse');
    const unit = translationFor(group);
    const lineIndex = unit && cue
      ? (unit.lineIds ?? []).findIndex((id) => cue.targetIds.includes(id))
      : -1;
    const translated = lineIndex >= 0
      ? translationLines(unit)[lineIndex]?.trim()
      : selectedVariant(unit)?.text.trim();
    const original = sourcesFor(group)
      .filter((source) => source.kind === 'line')
      .map((source) => source.text.trim())
      .filter(Boolean)
      .join(' / ');
    return (translated || original || t('emptyVerse')).replace(/\s+/g, ' ');
  }

  function historyWithCheckpoint(stack: ProjectHistoryEntry[], label: string): ProjectHistoryEntry[] {
    const next = [...stack, createHistoryEntry(project, selectedGroupId, label)];
    trimHistory(next);
    return next;
  }

  function finishEdit() {
    if (!editingKey) return;
    if (editingTranslationUnit && editingStartVersion !== changeVersion) {
      syncExactDuplicates(editingTranslationUnit);
    }
    if (editingStartVersion === changeVersion) undoStack = undoStack.slice(0, -1);
    editingKey = null;
    editingTranslationUnit = null;
  }

  function discardUnchangedCheckpoint(): boolean {
    const checkpoint = undoStack.at(-1);
    if (!checkpoint || !sameProjectContent(checkpoint.project, project)) return false;
    undoStack = undoStack.slice(0, -1);
    return true;
  }

  function remember(label = t('change')) {
    finishEdit();
    undoStack = historyWithCheckpoint(undoStack, label);
    redoStack = [];
  }

  function beginEdit(key: string, label = t('textEdit')) {
    if (editingKey === key) return;
    finishEdit();
    undoStack = historyWithCheckpoint(undoStack, label);
    redoStack = [];
    editingKey = key;
    editingStartVersion = changeVersion;
  }

  function beginTranslationEdit(unit: TranslationUnit, key: string) {
    if (editingKey === key) return;
    beginEdit(key, t('translationEdit'));
    editingTranslationUnit = unit;
  }

  function endEdit() {
    finishEdit();
  }

  function touch() {
    project.metadata.updatedAt = new Date().toISOString();
    dirty = true;
    changeVersion += 1;
    // Qualquer alteração nova cria uma linha do tempo diferente.
    if (redoStack.length) redoStack = [];
    scheduleAutosave();
  }

  function scheduleAutosave() {
    if (!vaultPath) return;
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => void saveCurrent(true), 850);
  }

  function undo() {
    finishEdit();
    const previous = undoStack.at(-1);
    if (!previous) return;
    undoStack = undoStack.slice(0, -1);
    redoStack = historyWithCheckpoint(redoStack, previous.label);
    const restored = restoreHistoryEntry(previous, project);
    project = restored.project;
    selectedGroupId = restored.selectedGroupId;
    dirty = true;
    changeVersion += 1;
    scheduleAutosave();
  }

  function redo() {
    finishEdit();
    const next = redoStack.at(-1);
    if (!next) return;
    redoStack = redoStack.slice(0, -1);
    undoStack = historyWithCheckpoint(undoStack, next.label);
    const restored = restoreHistoryEntry(next, project);
    project = restored.project;
    selectedGroupId = restored.selectedGroupId;
    dirty = true;
    changeVersion += 1;
    scheduleAutosave();
  }

  function updateOriginal(segment: SourceSegment, text: string) {
    segment.text = text;
    touch();
  }

  function updateTranslation(unit: TranslationUnit, text: string) {
    let variant = selectedVariant(unit);
    if (!variant) {
      variant = createVariant();
      unit.variants.push(variant);
      unit.selectedVariantId = variant.id;
    }
    variant.text = text;
    variant.updatedAt = new Date().toISOString();
    // Digitar e validar são ações independentes: uma tradução pode existir e
    // continuar pendente até o usuário marcar revisão ou conclusão.
    if (!text.trim() && unit.status === 'completed') unit.status = 'pending';
    touch();
  }

  function updateTranslationLine(unit: TranslationUnit, lineIndex: number, text: string) {
    const lines = translationLines(unit);
    while (lines.length <= lineIndex) lines.push('');
    lines[lineIndex] = text.replace(/\r?\n/g, ' ');
    updateTranslation(unit, lines.join('\n'));
  }

  function addTranslationLine(group: AlignmentGroup, afterIndex: number) {
    const unit = translationFor(group);
    if (!unit) return;
    remember(t('translationBreak'));
    const lines = translationLines(unit);
    ensureTranslationLineIds(unit, lines.length);
    lines.splice(afterIndex + 1, 0, '');
    unit.lineIds.splice(afterIndex + 1, 0, newId());
    ensureTranslationLineIds(unit, lines.length);
    updateTranslation(unit, lines.join('\n'));
    requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>(`[data-translation-line-id="${unit.lineIds[afterIndex + 1]}"]`)?.focus();
    });
  }

  function deleteTranslationLine(group: AlignmentGroup, lineIndex: number) {
    const unit = translationFor(group);
    const lines = translationLines(unit);
    if (!unit || lines.length <= 1) return;
    ensureTranslationLineIds(unit, lines.length);
    remember(t('translationBreakRemoval'));
    const removedId = unit.lineIds[lineIndex];
    lines.splice(lineIndex, 1);
    unit.lineIds.splice(lineIndex, 1);
    const track = trackFor('translation');
    if (track) track.cues = track.cues.filter((cue) => !cue.targetIds.includes(removedId));
    updateTranslation(unit, lines.join('\n'));
  }

  async function copyLine(text: string, kind: 'original' | 'translation') {
    const label = t(kind);
    const lowerLabel = t(kind === 'original' ? 'originalLower' : 'translationLower');
    if (!text.trim()) {
      notify(t('emptyCopy', { label: lowerLabel }));
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.select();
      const copied = document.execCommand('copy');
      helper.remove();
      if (!copied) return notify(t('copyFailed', { label: lowerLabel }));
    }
    notify(t('copied', { label }));
  }

  function syncExactDuplicates(sourceUnit: TranslationUnit) {
    for (const candidate of syncExactDuplicateTranslations(project, sourceUnit.id)) {
      ensureTranslationLineIds(candidate);
    }
  }

  function setStatus(unit: TranslationUnit, target: ProgressStatus) {
    if (target === 'completed' && !selectedVariant(unit)?.text.trim()) {
      notify(t('writeBeforeComplete'));
      return;
    }
    remember(t('stateChange'));
    unit.status = target;
    syncExactDuplicates(unit);
    touch();
  }

  function statusLabel(status: ProgressStatus): string {
    if (status === 'completed') return t('completed');
    if (status === 'review') return t('review');
    return t('pending');
  }

  function addLine(afterGroupId?: string) {
    remember(t('verseAddition'));
    const source: SourceSegment = { id: newId(), kind: 'line', text: '', label: null };
    const unit = createEmptyTranslation();
    const group: AlignmentGroup = {
      id: newId(),
      sourceSegmentIds: [source.id],
      translationUnitIds: [unit.id],
    };
    const groupIndex = afterGroupId
      ? project.alignmentGroups.findIndex((candidate) => candidate.id === afterGroupId) + 1
      : project.alignmentGroups.length;
    const previousGroup = project.alignmentGroups[Math.max(0, groupIndex - 1)];
    const previousSourceId = previousGroup?.sourceSegmentIds.at(-1);
    const sourceIndex = previousSourceId
      ? project.sourceSegments.findIndex((segment) => segment.id === previousSourceId) + 1
      : project.sourceSegments.length;
    project.sourceSegments.splice(sourceIndex, 0, source);
    project.translations.push(unit);
    project.alignmentGroups.splice(groupIndex, 0, group);
    selectedGroupId = group.id;
    touch();
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(`[data-source-id="${source.id}"]`)?.focus());
  }

  function deleteGroup(group: AlignmentGroup) {
    const units = group.translationUnitIds
      .map((id) => project.translations.find((unit) => unit.id === id))
      .filter((unit): unit is TranslationUnit => Boolean(unit));
    const hasAuthoredWork = units.some((unit) => unit.variants.some((variant) => variant.text.trim()) || unit.notes.trim());
    if (hasAuthoredWork && !confirm(t('deleteAuthoredVerseConfirm'))) return;
    remember(t('verseDeletion'));
    const sourceIds = new Set(group.sourceSegmentIds);
    const translationIds = new Set([
      ...group.translationUnitIds,
      ...units.flatMap((unit) => unit.lineIds ?? []),
    ]);
    project.sourceSegments = project.sourceSegments.filter((segment) => !sourceIds.has(segment.id));
    project.translations = project.translations.filter((unit) => !translationIds.has(unit.id));
    project.syncTracks = (project.syncTracks ?? []).map((track) => ({
      ...track,
      cues: track.cues.filter((cue) => !cue.targetIds.some((id) => sourceIds.has(id) || translationIds.has(id))),
    }));
    project.alignmentGroups = project.alignmentGroups.filter((candidate) => candidate.id !== group.id);
    selectedGroupId = project.alignmentGroups.find((candidate) => translationFor(candidate))?.id ?? null;
    touch();
    notify(t('verseRemoved'));
  }

  async function confirmImport() {
    importError = '';
    try {
      if (project.sourceSegments.length && !confirm(t('replaceLyricsConfirm'))) return;
      const parsed = await parseLyrics(importText, t('emptyLyricsError'));
      remember(t('lyricsImport'));
      project.metadata.title = importTitle.trim() || t('newSong');
      project.sourceSegments = parsed.sourceSegments;
      project.translations = parsed.translations;
      project.alignmentGroups = parsed.alignmentGroups;
      project.syncTracks = [];
      selectedGroupId = parsed.alignmentGroups.find((group) => group.translationUnitIds.length)?.id ?? null;
      showImport = false;
      importText = '';
      await ensureProjectFile();
      touch();
      notify(t('organizedVerses', { count: parsed.lineCount }));
    } catch (error) {
      recordUiError('lyrics import', error);
      importError = t('lyricsImportFailed');
    }
  }

  function addVariant(unit: TranslationUnit) {
    remember(t('variantAddition'));
    const variant = createVariant();
    unit.variants.push(variant);
    unit.selectedVariantId = variant.id;
    touch();
  }

  function selectVariant(unit: TranslationUnit, variantId: string) {
    remember(t('variantSelection'));
    unit.selectedVariantId = variantId;
    ensureTranslationLineIds(unit);
    touch();
  }

  function deleteVariant(unit: TranslationUnit, variantId: string) {
    remember(t('variantDeletion'));
    unit.variants = unit.variants.filter((variant) => variant.id !== variantId);
    if (unit.selectedVariantId === variantId) unit.selectedVariantId = unit.variants[0]?.id ?? null;
    if (!selectedVariant(unit)?.text.trim() && unit.status === 'completed') unit.status = 'review';
    touch();
  }

  async function ensureProjectFile(): Promise<boolean> {
    if (filePath) return true;
    if (!vaultPath) return false;
    const created = await createVaultProject(vaultPath, selectedFolderPath, project.metadata.title);
    filePath = created.path;
    localStorage.setItem('zyykVerse.lastProject', filePath);
    await refreshVault();
    return true;
  }

  const divergentDuplicateCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    const buckets = new Map<string, TranslationUnit[]>();
    for (const group of project.alignmentGroups) {
      const unit = translationFor(group);
      if (!unit) continue;
      const lines = sourcesFor(group)
        .filter((source) => source.kind === 'line')
        .map((source) => source.text.trim());
      if (lines.length === 0 || lines.every((line) => line.length === 0)) continue;
      const key = lines.join('\n');
      const bucket = buckets.get(key);
      if (bucket) bucket.push(unit);
      else buckets.set(key, [unit]);
    }
    for (const units of buckets.values()) {
      if (units.length < 2) continue;
      const textFreq = new Map<string, number>();
      for (const unit of units) {
        const text = selectedVariant(unit)?.text ?? '';
        textFreq.set(text, (textFreq.get(text) ?? 0) + 1);
      }
      for (const unit of units) {
        const text = selectedVariant(unit)?.text ?? '';
        const divergent = units.length - (textFreq.get(text) ?? 0);
        if (divergent > 0) counts.set(unit.id, divergent);
      }
    }
    return counts;
  });

  function syncDuplicatesFrom(unit: TranslationUnit) {
    finishEdit();
    if (findDivergentDuplicateUnits(project, unit.id).length === 0) return;
    remember(t('syncDuplicates'));
    const updated = propagateTranslationToDuplicates(project, unit.id);
    if (updated > 0) {
      touch();
      notify(t('duplicatesUpdated', { count: updated }));
    } else {
      discardUnchangedCheckpoint();
    }
  }

  async function saveCurrent(silent = false): Promise<boolean> {
    finishEdit();
    if (activeSave) {
      saveRequested = true;
      return activeSave;
    }
    activeSave = (async () => {
      if (!(await ensureProjectFile())) return false;
      saving = true;
      let saved = false;
      try {
        do {
          saveRequested = false;
          const savingVersion = changeVersion;
          const result = await saveProject(cloneProject(project), filePath, {
            projectFilter: t('projectFileFilter'),
            untitledFileName: t('untitledFileName'),
          });
          if (!result) return false;
          saved = true;
          filePath = result.path;
          project.revision = result.project.revision;
          project.metadata.updatedAt = result.project.metadata.updatedAt;
          if (savingVersion === changeVersion && !saveRequested) dirty = false;
          localStorage.setItem('zyykVerse.lastProject', filePath);
        } while (saveRequested || dirty);
        if (!silent) notify(t('projectSaved'));
        return saved;
      } catch (error) {
        recordUiError('project save', error);
        notify(t('saveFailed'));
        return false;
      } finally {
        saving = false;
      }
    })();
    try {
      return await activeSave;
    } finally {
      activeSave = null;
    }
  }

  async function openVaultFile(path: string) {
    try {
      if (dirty && !(await saveCurrent(true))) return;
      project = await openProject(path);
      project.syncTracks ??= [];
      filePath = path;
      dirty = false;
      undoStack = [];
      redoStack = [];
      selectedGroupId = project.alignmentGroups.find((group) => group.translationUnitIds.length)?.id ?? null;
      localStorage.setItem('zyykVerse.lastProject', path);
      await loadProjectAudio();
    } catch (error) {
      recordUiError('project open', error);
      notify(t('openFailed'));
    }
  }

  async function refreshVault() {
    if (!vaultPath) return;
    vaultEntries = await listVault(vaultPath);
  }

  async function selectVault() {
    const selected = await chooseVaultFolder(t('chooseVaultTitle'));
    if (!selected) return;
    if (dirty && !(await saveCurrent(true))) return;
    vaultPath = selected;
    selectedFolderPath = null;
    localStorage.setItem('zyykVerse.vaultPath', selected);
    vaultReady = true;
    await refreshVault();
    const firstProject = flattenProjects(vaultEntries)[0];
    if (firstProject) {
      revealVaultEntry(firstProject.path);
      await openVaultFile(firstProject.path);
    } else {
      project = createEmptyProject(t('newSong'));
      filePath = null;
      dirty = false;
      undoStack = [];
      redoStack = [];
      selectedGroupId = null;
      pausePlayback();
      resetWaveform();
      audioUrl = '';
      localStorage.removeItem('zyykVerse.lastProject');
    }
  }

  function flattenProjects(entries: VaultEntry[]): VaultEntry[] {
    return entries.flatMap((entry) => entry.kind === 'project' ? [entry] : flattenProjects(entry.children));
  }

  function ancestorFolders(entries: VaultEntry[], targetPath: string): string[] | null {
    for (const entry of entries) {
      if (entry.path === targetPath) return [];
      if (entry.kind === 'folder') {
        const nested = ancestorFolders(entry.children, targetPath);
        if (nested) return [entry.path, ...nested];
      }
    }
    return null;
  }

  function revealVaultEntry(path: string) {
    const ancestors = ancestorFolders(vaultEntries, path) ?? [];
    expandedFolderPaths = [...new Set([...expandedFolderPaths, ...ancestors])];
  }

  function beginCreate(mode: 'project' | 'folder', parent?: string | null) {
    if (parent !== undefined) selectedFolderPath = parent;
    if (parent && !expandedFolderPaths.includes(parent)) expandedFolderPaths = [...expandedFolderPaths, parent];
    vaultSearch = '';
    createMode = mode;
    createName = mode === 'project' ? t('newSong') : '';
    newMenuOpen = false;
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.vault-create-input input')?.select());
  }

  async function confirmCreate() {
    if (!createMode || !createName.trim()) return;
    const mode = createMode;
    const name = createName.trim();
    createMode = null;
    createName = '';
    if (mode === 'project') {
      try {
        await createNewProject(name);
      } catch (error) {
        recordUiError('project creation', error);
        notify(t('projectCreateFailed'));
      }
    } else {
      await createNewFolder(name);
    }
  }

  async function createNewProject(title: string) {
    if (!vaultPath) return;
    if (dirty && !(await saveCurrent(true))) return;
    const created = await createVaultProject(vaultPath, selectedFolderPath, title);
    project = created.project;
    filePath = created.path;
    dirty = false;
    selectedGroupId = null;
    undoStack = [];
    redoStack = [];
    pausePlayback();
    resetWaveform();
    audioUrl = '';
    localStorage.setItem('zyykVerse.lastProject', filePath);
    vaultEntries = insertVaultEntry(vaultEntries, vaultPath, selectedFolderPath, {
      name: created.path.split(/[\\/]/).at(-1)?.replace(/\.zyykverse$/, '') ?? title,
      path: created.path,
      kind: 'project',
      children: [],
    });
  }

  async function createNewFolder(name: string) {
    if (!vaultPath) return;
    try {
      const path = await createVaultFolder(vaultPath, selectedFolderPath, name);
      vaultEntries = insertVaultEntry(vaultEntries, vaultPath, selectedFolderPath, {
        name: path.split(/[\\/]/).at(-1) ?? name,
        path,
        kind: 'folder',
        children: [],
      });
    } catch (error) {
      recordUiError('folder creation', error);
      notify(t('folderCreateFailed'));
    }
  }

  function toggleVaultFolder(path: string) {
    selectedFolderPath = path;
    expandedFolderPaths = expandedFolderPaths.includes(path)
      ? expandedFolderPaths.filter((candidate) => candidate !== path)
      : [...expandedFolderPaths, path];
  }

  function beginRename(entry: VaultEntry) {
    contextMenu = null;
    renameTarget = entry;
    renameName = entry.name;
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.vault-rename-row input')?.select());
  }

  function cancelRename() {
    renameTarget = null;
    renameName = '';
  }

  async function confirmRename(entry: VaultEntry) {
    if (!vaultPath || renameTarget?.path !== entry.path) return;
    const name = renameName.trim();
    cancelRename();
    if (!name || name === entry.name) return;
    const activeInsideEntry = filePath === entry.path || Boolean(filePath?.startsWith(`${entry.path}/`));
    if (activeInsideEntry && dirty && !(await saveCurrent(true))) return;
    try {
      const renamedPath = await renameVaultEntry(vaultPath, entry.path, name);
      const rewrite = (path: string | null) => path && (path === entry.path || path.startsWith(`${entry.path}/`))
        ? path.replace(entry.path, renamedPath)
        : path;
      filePath = rewrite(filePath);
      selectedFolderPath = rewrite(selectedFolderPath);
      expandedFolderPaths = expandedFolderPaths.map((path) => rewrite(path) ?? path);
      if (filePath) localStorage.setItem('zyykVerse.lastProject', filePath);
      vaultEntries = renameVaultEntryInTree(vaultEntries, entry.path, renamedPath, name);
      notify(entry.kind === 'folder' ? t('folderRenamed') : t('projectRenamed'));
    } catch (error) {
      recordUiError('vault rename', error);
      notify(t('renameFailed'));
    }
  }

  async function dropVaultEntry(targetDirectory: string) {
    if (!vaultPath || !draggedVaultPath || draggedVaultPath === targetDirectory) return;
    const source = draggedVaultPath;
    draggedVaultPath = null;
    const activeInsideSource = filePath === source || Boolean(filePath?.startsWith(`${source}/`));
    if (activeInsideSource && dirty && !(await saveCurrent(true))) return;
    try {
      const moved = await moveVaultEntry(vaultPath, source, targetDirectory);
      if (activeInsideSource && filePath) {
        filePath = filePath.replace(source, moved);
        localStorage.setItem('zyykVerse.lastProject', filePath);
        await loadProjectAudio();
      }
      vaultEntries = moveVaultEntryInTree(vaultEntries, vaultPath, source, targetDirectory, moved);
      if (!expandedFolderPaths.includes(targetDirectory)) expandedFolderPaths = [...expandedFolderPaths, targetDirectory];
    } catch (error) {
      recordUiError('vault move', error);
      notify(t('moveFailed'));
    }
  }

  function openVaultContextMenu(event: MouseEvent, entry: VaultEntry | null) {
    event.preventDefault();
    event.stopPropagation();
    contextMenu = {
      x: Math.min(event.clientX, window.innerWidth - 190),
      y: Math.min(event.clientY, window.innerHeight - 220),
      entry,
    };
  }

  async function deleteVaultItem(entry: VaultEntry) {
    if (!vaultPath) return;
    contextMenu = null;
    const message = entry.kind === 'folder'
      ? t('deleteFolderConfirm', { name: entry.name })
      : t('deleteProjectConfirm', { name: entry.name });
    if (!confirm(message)) return;
    try {
      await deleteVaultEntry(vaultPath, entry.path);
      const activeWasDeleted = filePath === entry.path || Boolean(filePath?.startsWith(`${entry.path}/`));
      if (activeWasDeleted) {
        if (autosaveTimer) clearTimeout(autosaveTimer);
        autosaveTimer = null;
        project = createEmptyProject(t('newSong'));
        filePath = null;
        dirty = false;
        selectedGroupId = null;
        undoStack = [];
        redoStack = [];
        pausePlayback();
        resetWaveform();
        cancelAudioLoad();
        audioLoadGeneration += 1;
        audioUrl = '';
        audioError = '';
        localStorage.removeItem('zyykVerse.lastProject');
      }
      if (selectedFolderPath === entry.path || selectedFolderPath?.startsWith(`${entry.path}/`)) selectedFolderPath = null;
      vaultEntries = removeVaultEntry(vaultEntries, entry.path);
      notify(entry.kind === 'folder' ? t('folderDeleted') : t('projectDeleted'));
    } catch (error) {
      recordUiError('vault deletion', error);
      notify(t('deleteFailed'));
    }
  }

  function beginVaultDrag(event: PointerEvent, path: string) {
    if (event.button !== 0) return;
    dragStart = { x: event.clientX, y: event.clientY, path };
  }

  function handleVaultPointerMove(event: PointerEvent) {
    if (!dragStart) return;
    if (!vaultDragActive && Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) < 5) return;
    draggedVaultPath = dragStart.path;
    vaultDragActive = true;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-vault-drop]');
    vaultDropTarget = target?.dataset.vaultDrop ?? null;
  }

  function handleVaultPointerUp() {
    if (vaultDragActive && vaultDropTarget) {
      suppressVaultClick = true;
      void dropVaultEntry(vaultDropTarget);
      setTimeout(() => suppressVaultClick = false, 0);
    }
    dragStart = null;
    vaultDragActive = false;
    vaultDropTarget = null;
  }

  async function addAudio(sourcePath?: string) {
    try {
      audioError = '';
      if (!(await ensureProjectFile()) || !filePath) return;
      const source = sourcePath ?? await chooseAudioFile({ title: t('audioDialogTitle'), filterName: t('audioFilter') });
      if (!source) return;
      const imported = await importProjectAudio(source, filePath, project.metadata.id);
      project.audio = { relativePath: imported.relativePath, originalName: imported.originalName, managed: true };
      touch();
      await loadProjectAudio();
      notify(t('audioAdded', { name: imported.originalName }));
    } catch (error) {
      recordUiError('audio import', error);
      audioError = t('audioAddFailed');
      notify(audioError);
    }
  }

  async function loadProjectAudio() {
    pausePlayback();
    cancelAudioLoad();
    const generation = ++audioLoadGeneration;
    resetWaveform();
    audioEngine.clear();
    audioUrl = '';
    audioDuration = 0;
    currentTime = 0;
    visualTime = 0;
    audioPlaying = false;
    playbackRequested = false;
    audioReady = false;
    audioError = '';
    if (!filePath || !project.audio) return;

    const projectPath = filePath;
    const relativePath = project.audio.relativePath;
    const controller = new AbortController();
    audioLoadAbort = controller;
    waveformLoading = true;
    try {
      const url = await resolveProjectAudio(projectPath, relativePath);
      if (!isCurrentAudioLoad(generation, projectPath, relativePath)) return;
      audioUrl = url;

      const cachedWaveform = loadWaveformCache(projectPath, relativePath).catch(() => null);
      const buffer = await audioEngine.load(
        url,
        controller.signal,
        () => decodeProjectAudio(projectPath, relativePath),
      );
      if (!isCurrentAudioLoad(generation, projectPath, relativePath)) return;

      audioDuration = buffer.duration;
      audioReady = true;
      audioError = '';
      renderPlayhead(0, true);

      // O mesmo buffer em RAM usado na reprodução fornece a waveform em poucos
      // milissegundos, sem uma segunda decodificação concorrendo com o áudio.
      const generatedPeaks = audioEngine.waveform();
      waveformPeaks = generatedPeaks;
      waveformLoading = false;

      void cachedWaveform.then((cached) => {
        if (!isCurrentAudioLoad(generation, projectPath, relativePath)) return;
        if (cached?.length) {
          waveformPeaks = cached;
        } else if (generatedPeaks.length) {
          void saveWaveformCache(projectPath, relativePath, generatedPeaks).catch(() => undefined);
        }
      });
    } catch (error) {
      if (controller.signal.aborted || generation !== audioLoadGeneration) return;
      audioEngine.clear();
      audioReady = false;
      recordUiError('audio load', error);
      audioError = t('audioLoadFailed');
      notify(audioError);
    } finally {
      if (generation === audioLoadGeneration) {
        audioLoadAbort = null;
        waveformLoading = false;
      }
    }
  }

  function isCurrentAudioLoad(generation: number, projectPath: string, relativePath: string): boolean {
    return generation === audioLoadGeneration
      && filePath === projectPath
      && project.audio?.relativePath === relativePath;
  }

  function cancelAudioLoad() {
    audioLoadAbort?.abort();
    audioLoadAbort = null;
  }

  function resetWaveform() {
    waveformPeaks = [];
    waveformLoading = false;
    audioEngine.clear();
    audioReady = false;
    audioDuration = 0;
    currentTime = 0;
    visualTime = 0;
  }

  function togglePlayback() {
    if (!audioReady || scrubbingPlayhead) return;
    if (playbackRequested || audioEngine.isPlaying()) pausePlayback();
    else void requestPlayback();
  }

  function pausePlayback() {
    const position = audioEngine.pause();
    playbackRequested = false;
    audioPlaying = false;
    stopPlaybackClock();
    renderPlayhead(position, true);
  }

  async function requestPlayback() {
    if (!audioReady || playbackRequested) return;
    const offset = currentTime >= audioDuration - 0.001 ? 0 : currentTime;
    playbackRequested = true;
    audioError = '';
    renderPlayhead(offset, true);
    try {
      const started = await audioEngine.play(offset, handleAudioEnded);
      if (!playbackRequested) return;
      if (!started) throw new Error(t('audioNotReady'));
      audioPlaying = true;
      startPlaybackClock();
    } catch (error) {
      if (!playbackRequested) return;
      failPlayback(t('audioInterrupted'), error);
    }
  }

  function failPlayback(message: string, error?: unknown) {
    audioEngine.pause();
    playbackRequested = false;
    audioPlaying = false;
    stopPlaybackClock();
    if (error) recordUiError('audio playback', error);
    audioError = message;
    notify(audioError);
  }

  function stopPlaybackClock() {
    if (playbackAnimationFrame !== null) cancelAnimationFrame(playbackAnimationFrame);
    playbackAnimationFrame = null;
  }

  function clampPlaybackTime(seconds: number): number {
    const finiteSeconds = Number.isFinite(seconds) ? seconds : 0;
    const maximum = audioDuration > 0 ? audioDuration : Math.max(0, finiteSeconds);
    return Math.max(0, Math.min(maximum, finiteSeconds));
  }

  function renderPlayhead(seconds: number, updateReactiveClock = false) {
    visualTime = clampPlaybackTime(seconds);
    if (playheadElement && audioDuration > 0) {
      const width = timelineRenderWidth || timelineContent?.getBoundingClientRect().width || 0;
      playheadElement.style.transform = `translate3d(${(visualTime / audioDuration) * width}px,0,0)`;
    }
    if (updateReactiveClock) currentTime = visualTime;
  }

  function playbackPosition(): number {
    if (scrubbingPlayhead && scrubTargetTime !== null) return scrubTargetTime;
    return audioEngine.isPlaying() ? audioEngine.currentTime() : currentTime;
  }

  function startPlaybackClock() {
    stopPlaybackClock();
    lastPlaybackPaint = 0;
    const paint = (timestamp: number) => {
      if (!playbackRequested || !audioEngine.isPlaying()) {
        stopPlaybackClock();
        return;
      }
      renderPlayhead(audioEngine.currentTime());
      if (timestamp - lastPlaybackPaint >= REACTIVE_CLOCK_INTERVAL_MS) {
        currentTime = visualTime;
        lastPlaybackPaint = timestamp;
      }
      playbackAnimationFrame = requestAnimationFrame(paint);
    };
    playbackAnimationFrame = requestAnimationFrame(paint);
  }

  function handleAudioEnded() {
    playbackRequested = false;
    audioPlaying = false;
    stopPlaybackClock();
    renderPlayhead(audioDuration, true);
  }

  function seekTo(seconds: number) {
    if (!audioReady || !audioDuration) return;
    const target = audioEngine.seek(clampPlaybackTime(seconds));
    renderPlayhead(target, true);
    if (audioEngine.isPlaying()) startPlaybackClock();
  }

  function seekToGroup(group: AlignmentGroup) {
    selectedGroupId = group.id;
    const cue = cueForGroup(group, syncRole);
    if (!cue) {
      notify(t('lineNotOnTimeline'));
      return;
    }
    if (!audioReady || !audioDuration) {
      notify(t('audioNotReady'));
      return;
    }
    seekTo(cue.startUs / 1_000_000);
  }

  function stepAudioFrame(direction: -1 | 1) {
    if (!audioReady || !audioDuration) return;
    pausePlayback();
    const currentFrame = Math.round(currentTime * TIMELINE_FPS);
    seekTo((currentFrame + direction) / TIMELINE_FPS);
  }
  function timelinePositionAt(clientX: number, left?: number, width?: number): number {
    if (!timelineContent || !audioDuration) return 0;
    const bounds = left === undefined || width === undefined ? timelineContent.getBoundingClientRect() : null;
    const contentLeft = left ?? bounds?.left ?? 0;
    const contentWidth = width ?? bounds?.width ?? 0;
    if (contentWidth <= 0) return 0;
    return Math.max(0, Math.min(audioDuration, ((clientX - contentLeft) / contentWidth) * audioDuration));
  }

  function snapTimelinePosition(seconds: number, targetsUs: number[], measuredWidth?: number) {
    const width = measuredWidth ?? timelineContent?.getBoundingClientRect().width ?? 0;
    return snapTimelineMicroseconds(
      seconds * 1_000_000,
      audioDuration * 1_000_000,
      width,
      TIMELINE_FPS,
      targetsUs,
    );
  }

  function cueSnapTargets(excludedCue?: SyncCue): number[] {
    return (activeTrack?.cues ?? []).flatMap((cue) => cue === excludedCue ? [] : [cue.startUs, cue.endUs]);
  }

  function updatePlayheadFromPointer(clientX: number) {
    const snapped = snapTimelinePosition(timelinePositionAt(clientX), cueSnapTargets());
    snapGuideUs = snapped.magneticTargetUs;
    scrubTargetTime = snapped.microseconds / 1_000_000;
    renderPlayhead(scrubTargetTime, true);
  }

  function startTimelineScrub(event: PointerEvent) {
    if (!audioDuration || draggingCue || event.button !== 0 || (event.target as Element | null)?.closest('.timeline-cue')) return;
    scrubResumePlayback = playbackRequested || audioEngine.isPlaying();
    if (scrubResumePlayback) pausePlayback();
    scrubbingPlayhead = true;
    updatePlayheadFromPointer(event.clientX);
  }

  function handleTimelineWheel(event: WheelEvent) {
    const scroller = event.currentTarget as HTMLElement;
    if (event.ctrlKey) {
      event.preventDefault();
      const previousZoom = timelineZoom;
      const direction = event.deltaY < 0 ? 1 : -1;
      const increment = previousZoom >= 8 ? 1 : 0.5;
      const nextZoom = Math.max(1, Math.min(32, Math.round((previousZoom + direction * increment) * 2) / 2));
      if (nextZoom === previousZoom) return;
      const bounds = scroller.getBoundingClientRect();
      const playheadRatio = audioDuration ? playbackPosition() / audioDuration : 0;
      const playheadX = playheadRatio * scroller.scrollWidth;
      const playheadVisible = playheadX >= scroller.scrollLeft && playheadX <= scroller.scrollLeft + bounds.width;
      const viewportAnchor = playheadVisible ? playheadX - scroller.scrollLeft : bounds.width / 2;
      timelineZoom = nextZoom;
      requestAnimationFrame(() => {
        scroller.scrollLeft = playheadRatio * scroller.scrollWidth - viewportAnchor;
      });
    } else if (event.shiftKey) {
      event.preventDefault();
      scroller.scrollLeft += event.deltaX || event.deltaY;
    }
  }

  function ensureCue(group: AlignmentGroup, role: SyncRole, atSeconds: number, translationLineIndex = 0): SyncCue {
    const track = trackFor(role, true) as SyncTrack;
    let cue = role === 'translation'
      ? cueForTranslationLine(group, translationLineIndex)
      : cueForGroup(group, role);
    if (!cue) {
      const startUs = Math.round(Math.max(0, atSeconds) * 1_000_000);
      const maximum = audioDuration ? Math.round(audioDuration * 1_000_000) : startUs + 1_000_000;
      cue = {
        id: newId(),
        targetIds: targetIdsFor(group, role, translationLineIndex),
        startUs: Math.min(startUs, Math.max(0, maximum - FRAME_US)),
        endUs: Math.min(maximum, startUs + 1_000_000),
        textMode: role === 'source' ? 'source' : 'selected-variant',
      };
      track.cues.push(cue);
      const limits = cueNeighborLimits(track.cues, cue, maximum);
      cue.startUs = Math.max(limits.minimumStartUs, cue.startUs);
      cue.endUs = Math.min(limits.maximumEndUs, Math.max(cue.startUs + FRAME_US, cue.endUs));
      if (cue.endUs <= cue.startUs) {
        cue.startUs = Math.max(limits.minimumStartUs, limits.maximumEndUs - FRAME_US);
        cue.endUs = Math.min(maximum, cue.startUs + FRAME_US);
      }
    }
    return cue;
  }

  function setCueBoundary(group: AlignmentGroup, boundary: 'start' | 'end', translationLineIndex = 0) {
    if (!audioDuration) return notify(t('addAudioBeforeTiming'));
    remember(t(boundary === 'start' ? 'entryAdjustment' : 'exitAdjustment'));
    const unit = translationFor(group);
    if (unit) ensureTranslationLineIds(unit);
    const playheadTime = playbackPosition();
    const cue = ensureCue(group, syncRole, playheadTime, translationLineIndex);
    const position = Math.round(playheadTime * 1_000_000);
    const track = trackFor(syncRole) as SyncTrack;
    const limits = cueNeighborLimits(track.cues, cue, Math.round(audioDuration * 1_000_000));
    if (boundary === 'start') {
      cue.startUs = Math.max(limits.minimumStartUs, Math.min(position, cue.endUs - FRAME_US));
      if (cue.endUs <= cue.startUs) cue.endUs = Math.min(Math.round(audioDuration * 1_000_000), cue.startUs + 1_000_000);
    } else {
      cue.endUs = Math.min(limits.maximumEndUs, Math.max(position, cue.startUs + FRAME_US));
    }
    track.cues.sort((a, b) => a.startUs - b.startUs);
    selectedGroupId = group.id;
    touch();
  }

  function removeCue(group: AlignmentGroup, translationLineIndex = 0) {
    const cue = cueForTranslationLine(group, translationLineIndex);
    if (!cue) return;
    remember(t('timingRemoval'));
    const track = trackFor(syncRole);
    if (track) track.cues = track.cues.filter((candidate) => candidate.id !== cue.id);
    touch();
  }

  function startCueDrag(event: PointerEvent, cue: SyncCue, boundary: 'start' | 'end') {
    event.preventDefault();
    event.stopPropagation();
    remember(t(boundary === 'start' ? 'cueStartAdjustment' : 'cueEndAdjustment'));
    const bounds = timelineContent.getBoundingClientRect();
    const limits = cueNeighborLimits(activeTrack?.cues ?? [], cue, Math.round(audioDuration * 1_000_000));
    draggingCue = {
      cue,
      boundary,
      timelineLeft: bounds.left,
      timelineWidth: bounds.width,
      snapTargets: cueSnapTargets(cue),
      ...limits,
    };
  }

  function startCueMove(event: PointerEvent, cue: SyncCue) {
    if (event.button !== 0 || (event.target as Element | null)?.closest('.cue-handle')) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = timelineContent.getBoundingClientRect();
    const pointerUs = Math.round(timelinePositionAt(event.clientX, bounds.left, bounds.width) * 1_000_000);
    const limits = cueNeighborLimits(activeTrack?.cues ?? [], cue, Math.round(audioDuration * 1_000_000));
    draggingCue = {
      cue,
      boundary: 'move',
      grabOffsetUs: pointerUs - cue.startUs,
      pointerStartX: event.clientX,
      started: false,
      timelineLeft: bounds.left,
      timelineWidth: bounds.width,
      snapTargets: cueSnapTargets(cue),
      ...limits,
    };
    selectedGroupId = groupForCue(cue)?.id ?? selectedGroupId;
  }

  function handleTimelinePointerMove(event: PointerEvent) {
    if (!timelineContent || !audioDuration) return;
    if (scrubbingPlayhead) {
      updatePlayheadFromPointer(event.clientX);
      return;
    }
    if (!draggingCue) return;
    const position = timelinePositionAt(event.clientX, draggingCue.timelineLeft, draggingCue.timelineWidth);
    if (draggingCue.boundary === 'move') {
      if (!draggingCue.started) {
        if (Math.abs(event.clientX - (draggingCue.pointerStartX ?? event.clientX)) < 3) return;
        remember(t('cueMovement'));
        draggingCue.started = true;
      }
      const desiredStartUs = Math.round(position * 1_000_000) - (draggingCue.grabOffsetUs ?? 0);
      const snapped = snapTimelinePosition(desiredStartUs / 1_000_000, [
        Math.round(playbackPosition() * 1_000_000),
        ...draggingCue.snapTargets,
      ], draggingCue.timelineWidth);
      const lengthUs = draggingCue.cue.endUs - draggingCue.cue.startUs;
      const maximumStartUs = Math.max(draggingCue.minimumStartUs, draggingCue.maximumEndUs - lengthUs);
      const startUs = Math.max(draggingCue.minimumStartUs, Math.min(maximumStartUs, snapped.microseconds));
      draggingCue.cue.startUs = startUs;
      draggingCue.cue.endUs = startUs + lengthUs;
      snapGuideUs = snapped.magneticTargetUs;
      return;
    }
    const snapped = snapTimelinePosition(position, [
      Math.round(playbackPosition() * 1_000_000),
      ...draggingCue.snapTargets,
    ], draggingCue.timelineWidth);
    snapGuideUs = snapped.magneticTargetUs;
    if (draggingCue.boundary === 'start') {
      draggingCue.cue.startUs = Math.max(draggingCue.minimumStartUs, Math.min(snapped.microseconds, draggingCue.cue.endUs - FRAME_US));
    } else {
      draggingCue.cue.endUs = Math.min(
        draggingCue.maximumEndUs,
        Math.max(snapped.microseconds, draggingCue.cue.startUs + FRAME_US),
      );
    }
  }

  function finishTimelineInteraction() {
    if (draggingCue) {
      const changed = draggingCue.boundary !== 'move' || draggingCue.started;
      if (changed) trackFor(syncRole)?.cues.sort((a, b) => a.startUs - b.startUs);
      draggingCue = null;
      if (changed && !discardUnchangedCheckpoint()) touch();
    }
    if (scrubbingPlayhead && scrubTargetTime !== null && audioReady) {
      const target = scrubTargetTime;
      const resume = scrubResumePlayback;
      scrubbingPlayhead = false;
      scrubTargetTime = null;
      scrubResumePlayback = false;
      seekTo(target);
      if (resume) requestPlayback();
    } else {
      scrubbingPlayhead = false;
      scrubTargetTime = null;
      scrubResumePlayback = false;
    }
    snapGuideUs = null;
  }

  function exportBaseName(): string {
    return project.metadata.title.trim().replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-|-$/g, '') || t('exportFallbackName');
  }

  async function refreshLuaPlugins() {
    try {
      const response = await listLuaPlugins();
      luaPluginsDir = response.pluginsDir;
      luaPlugins = response.plugins;
    } catch (error) {
      recordUiError('list lua plugins', error);
    }
  }

  async function handleSaveSettings(next: AppSettings) {
    try {
      const saved = await saveAppSettings(next);
      appSettings = saved;
      if (!saved.studioIntegrationEnabled && exportFormat === 'studio') {
        exportFormat = 'srt';
        exportPath = '';
      }
      notify(t('settingsSaved'));
    } catch (error) {
      recordUiError('save app settings', error);
      notify(t('settingsSaveFailed'));
    }
  }

  async function handleSaveLuaPlugin(code: string, id: string | null): Promise<string | null> {
    try {
      await saveLuaPlugin({ id, code });
      await refreshLuaPlugins();
      notify(t('pluginsSaved'));
      return null;
    } catch (error) {
      recordUiError('save lua plugin', error);
      if (error instanceof Error && error.message.trim()) return error.message.trim();
      if (typeof error === 'string' && error.trim()) return error.trim();
      return t('pluginsActionFailed');
    }
  }

  async function handleToggleLuaPlugin(id: string, enabled: boolean) {
    try {
      await toggleLuaPlugin(id, enabled);
      await refreshLuaPlugins();
    } catch (error) {
      recordUiError('toggle lua plugin', error);
      notify(t('pluginsActionFailed'));
    }
  }

  async function handleDeleteLuaPlugin(id: string) {
    try {
      await deleteLuaPlugin(id);
      await refreshLuaPlugins();
      notify(t('pluginsDeleted'));
    } catch (error) {
      recordUiError('delete lua plugin', error);
      notify(t('pluginsActionFailed'));
    }
  }

  async function handleImportLuaPlugin() {
    try {
      const path = await chooseLuaImportPath({ title: t('pluginsImport') });
      if (!path) return;
      const imported = await importLuaPlugin(path);
      await refreshLuaPlugins();
      notify(t('pluginsImported', { name: imported.name }));
    } catch (error) {
      recordUiError('import lua plugin', error);
      notify(t('pluginsActionFailed'));
    }
  }

  async function handleExportLuaPlugin(plugin: LuaPluginInfo) {
    try {
      const path = await chooseLuaExportPath(`${plugin.id}.lua`, { title: t('pluginsExport') });
      if (!path) return;
      await exportLuaPlugin(plugin.id, path);
      notify(t('pluginsExported'));
    } catch (error) {
      recordUiError('export lua plugin', error);
      notify(t('pluginsActionFailed'));
    }
  }

  const ANIMATION_ENTRANCE_KEYS: Record<TextAnimationEntrance, Parameters<typeof translate>[1]> = {
    none: 'animationEntranceNone',
    fade: 'animationEntranceFade',
    'from-bottom': 'animationEntranceFromBottom',
    'from-top': 'animationEntranceFromTop',
    'from-left': 'animationEntranceFromLeft',
    'from-right': 'animationEntranceFromRight',
    scale: 'animationEntranceScale',
    pop: 'animationEntrancePop',
    'rotate-cw': 'animationEntranceRotateCw',
    'rotate-ccw': 'animationEntranceRotateCcw',
  };

  const ANIMATION_EXIT_KEYS: Record<TextAnimationExit, Parameters<typeof translate>[1]> = {
    none: 'animationExitNone',
    fade: 'animationExitFade',
    'to-bottom': 'animationExitToBottom',
    'to-top': 'animationExitToTop',
    'to-left': 'animationExitToLeft',
    'to-right': 'animationExitToRight',
    scale: 'animationExitScale',
    pop: 'animationExitPop',
    'rotate-cw': 'animationExitRotateCw',
    'rotate-ccw': 'animationExitRotateCcw',
  };

  function animationSummaryLabel(animation?: TextAnimationConfig | null): string {
    if (!hasActiveTextAnimation(animation)) return t('animationBadgeNone');
    const normalized = normalizeTextAnimation(animation);
    const parts: string[] = [];
    if (normalized.entrance !== 'none') parts.push(t(ANIMATION_ENTRANCE_KEYS[normalized.entrance]));
    if (normalized.exit !== 'none') parts.push(t(ANIMATION_EXIT_KEYS[normalized.exit]));
    return parts.join(' / ');
  }

  function dispatchLuaAnimationEvents(
    cue: SyncCue,
    eventsToFire: Array<{ type: LuaEventName; previousValue: string; newValue: string }>,
    options: { createUndoCheckpoint: boolean; notifyIfNoChanges: boolean },
  ) {
    const subscribed = eventsToFire.filter((ev) =>
      luaPlugins.some(
        (plugin) => plugin.enabled && (plugin.events.includes('*') || plugin.events.includes(ev.type)),
      ),
    );
    if (subscribed.length === 0) {
      if (options.notifyIfNoChanges) notify(t('pluginsNoChanges'));
      return;
    }

    const context = buildCueAnimationEventContext(project, syncRole, cue.id);
    if (!context) return;
    const versionAtDispatch = changeVersion;
    const projectIdAtDispatch = project.metadata.id;

    void (async () => {
      try {
        const allPatches = [];
        const allErrors = [];
        for (const ev of subscribed) {
          const res = await runLuaEvent({
            event: {
              type: ev.type,
              trackRole: syncRole,
              cueId: cue.id,
              previousValue: ev.previousValue,
              newValue: ev.newValue,
            },
            context,
          });
          allPatches.push(...res.patches);
          allErrors.push(...res.errors);
        }
        if (allErrors.length > 0) {
          const first = allErrors[0];
          notify(t('pluginsSyntaxError', { name: first.pluginName, message: first.message }));
        }
        if (
          allPatches.length > 0
          && project.metadata.id === projectIdAtDispatch
          && changeVersion === versionAtDispatch
        ) {
          if (options.createUndoCheckpoint) remember(t('pluginAnimationSync'));
          const applied = applyLuaAnimationPatches(project, syncRole, allPatches, context);
          if (applied.appliedCount > 0) {
            touch();
            notify(t('pluginsPatchesApplied', { count: applied.appliedCount }));
          } else {
            if (options.createUndoCheckpoint) discardUnchangedCheckpoint();
            if (options.notifyIfNoChanges && allErrors.length === 0) notify(t('pluginsNoChanges'));
          }
        } else if (options.notifyIfNoChanges && allErrors.length === 0) {
          notify(t('pluginsNoChanges'));
        }
      } catch (error) {
        recordUiError('run lua event', error);
      }
    })();
  }

  function handleCueAnimationChange(detail: AnimationChangeDetail) {
    remember(t('animationEdit'));
    detail.cue.animation = hasActiveTextAnimation(detail.nextConfig)
      ? normalizeTextAnimation(detail.nextConfig)
      : undefined;
    touch();

    const eventsToFire: Array<{ type: LuaEventName; previousValue: string; newValue: string }> = [];
    if (detail.field === 'preset') {
      if (detail.previousConfig.entrance !== detail.nextConfig.entrance) {
        eventsToFire.push({
          type: 'cue.animation.entrance.changed',
          previousValue: detail.previousConfig.entrance,
          newValue: detail.nextConfig.entrance,
        });
      }
      if (detail.previousConfig.exit !== detail.nextConfig.exit) {
        eventsToFire.push({
          type: 'cue.animation.exit.changed',
          previousValue: detail.previousConfig.exit,
          newValue: detail.nextConfig.exit,
        });
      }
    } else if (detail.field === 'entrance' && detail.previousConfig.entrance !== detail.nextConfig.entrance) {
      eventsToFire.push({
        type: 'cue.animation.entrance.changed',
        previousValue: detail.previousConfig.entrance,
        newValue: detail.nextConfig.entrance,
      });
    } else if (detail.field === 'exit' && detail.previousConfig.exit !== detail.nextConfig.exit) {
      eventsToFire.push({
        type: 'cue.animation.exit.changed',
        previousValue: detail.previousConfig.exit,
        newValue: detail.nextConfig.exit,
      });
    }

    if (eventsToFire.length > 0) {
      dispatchLuaAnimationEvents(detail.cue, eventsToFire, {
        createUndoCheckpoint: false,
        notifyIfNoChanges: false,
      });
    }
  }

  function handleRunLuaPluginsForCue(cueId: string) {
    const cue = activeTrack?.cues.find((candidate) => candidate.id === cueId);
    if (!cue) return;
    const normalized = normalizeTextAnimation(cue.animation);
    dispatchLuaAnimationEvents(
      cue,
      [
        {
          type: 'cue.animation.exit.changed',
          previousValue: normalized.exit,
          newValue: normalized.exit,
        },
        {
          type: 'cue.animation.entrance.changed',
          previousValue: normalized.entrance,
          newValue: normalized.entrance,
        },
      ],
      {
        createUndoCheckpoint: true,
        notifyIfNoChanges: true,
      },
    );
  }

  function handleClearSublineAnimation(cueId: string) {
    const cue = activeTrack?.cues.find((candidate) => candidate.id === cueId);
    if (!cue || !hasActiveTextAnimation(cue.animation)) return;
    remember(t('animationClearSublineEdit'));
    cue.animation = undefined;
    touch();
    notify(t('animationClearedSubline'));
  }

  function handleClearAllAnimations() {
    const animated = (activeTrack?.cues ?? []).filter((cue) => hasActiveTextAnimation(cue.animation));
    if (animated.length === 0) return;
    remember(t('animationClearAllEdit'));
    for (const cue of animated) {
      cue.animation = undefined;
    }
    touch();
    notify(t('animationClearedAll', { count: animated.length }));
  }

  function updateStudioExportDefaults(next: StudioExportDefaults) {
    project.studioExportDefaults = { ...next };
    touch();
  }

  function openExportModal() {
    exportFormat = 'srt';
    exportContent = 'translation';
    studioExportTitle = project.metadata.title;
    exportPath = '';
    exportFailure = '';
    showExport = true;
  }

  function changeExportFormat(format: ExportFormatOption) {
    exportFormat = format;
    exportPath = '';
    exportFailure = '';
  }

  function changeExportContent(target: ExportTrackTarget) {
    exportContent = target;
    exportPath = '';
    exportFailure = '';
  }

  async function selectExportPath() {
    exportFailure = '';
    try {
      const extension = exportFormat === 'studio' ? 'lve.json' : exportFormat;
      const suffix = exportContent === 'original-from-translation'
        ? t('exportOriginalSuffix')
        : t('exportTranslationSuffix');
      const defaultFileName = exportFormat === 'studio'
        ? `${exportBaseName()}${exportContent === 'original-from-translation' ? `-${suffix}` : ''}.${extension}`
        : `${exportBaseName()}-${suffix}.${extension}`;
      const selected = await chooseExportPath(defaultFileName, exportFormat);
      if (!selected) return;
      if (exportFormat === 'studio') {
        exportPath = selected.toLowerCase().endsWith('.lve.json')
          ? selected
          : `${selected.replace(/\.json$/i, '')}.lve.json`;
      } else {
        exportPath = selected.toLowerCase().endsWith(`.${extension}`) ? selected : `${selected}.${extension}`;
      }
    } catch (error) {
      recordUiError('export path selection', error);
      exportFailure = t('exportFailed');
    }
  }

  async function confirmExport() {
    const result = exportSummary.result;
    if (!result || !result.exportedCueCount || !exportPath || exporting) return;
    exporting = true;
    exportFailure = '';
    try {
      await writeExportFile(exportPath, result.contents);
      showExport = false;
      notify(t('exportCompleted', { format: exportFormat === 'studio' ? 'LVE.JSON' : exportFormat.toUpperCase() }));
    } catch (error) {
      recordUiError('subtitle export', error);
      exportFailure = t('exportFailed');
    } finally {
      exporting = false;
    }
  }

  function notify(message: string) {
    toast = message;
    window.setTimeout(() => {
      if (toast === message) toast = '';
    }, 2600);
  }

  function recordUiError(context: string, error: unknown) {
    console.error(`[ZYYK Verse: ${context}]`, error);
  }

  function updateAudioVolume(value: number) {
    audioVolume = audioEngine.setVolume(normalizeVolume(value));
    localStorage.setItem('zyykVerse.audioVolume', String(audioVolume));
  }

  function updateEditorZoom(value: number) {
    editorZoom = Math.max(1, Math.min(1.4, Number.isFinite(value) ? value : 1));
    localStorage.setItem('zyykVerse.editorZoom', String(editorZoom));
  }

  function setLocale(value: string) {
    locale = normalizeLocale(value);
    localStorage.setItem('zyykVerse.locale', locale);
    document.documentElement.lang = locale;
  }

  onMount(() => {
    setLocale(localStorage.getItem('zyykVerse.locale') ?? navigator.language);
    const storedEditorZoom = Number(localStorage.getItem('zyykVerse.editorZoom'));
    if (Number.isFinite(storedEditorZoom)) editorZoom = Math.max(1, Math.min(1.4, storedEditorZoom));
    const storedAudioVolume = localStorage.getItem('zyykVerse.audioVolume');
    const parsedAudioVolume = storedAudioVolume === null ? 1 : Number(storedAudioVolume);
    updateAudioVolume(Number.isFinite(parsedAudioVolume) ? parsedAudioVolume : 1);
    const handleKeydown = (event: KeyboardEvent) => {
      const primary = event.ctrlKey || event.metaKey;
      if (primary && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveCurrent();
      } else if (primary && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
      } else if (primary && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
      } else if (!(event.target as Element | null)?.matches('input, textarea, [contenteditable="true"]')) {
        if (event.code === 'Space' && audioUrl) {
          event.preventDefault();
          togglePlayback();
        } else if (event.key === 'ArrowLeft' && audioUrl) {
          event.preventDefault();
          stepAudioFrame(-1);
        } else if (event.key === 'ArrowRight' && audioUrl) {
          event.preventDefault();
          stepAudioFrame(1);
        }
      }
    };
    window.addEventListener('keydown', handleKeydown);
    const handlePointerMove = (event: PointerEvent) => {
      handleVaultPointerMove(event);
      handleTimelinePointerMove(event);
    };
    const handlePointerUp = () => {
      handleVaultPointerUp();
      finishTimelineInteraction();
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    const closeFloatingMenus = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest('.vault-context-menu')) contextMenu = null;
      if (!target?.closest('.vault-create')) newMenuOpen = false;
    };
    window.addEventListener('pointerdown', closeFloatingMenus);
    const timelineResizeObserver = new ResizeObserver((entries) => {
      const entry = entries.find((candidate) => candidate.target === timelineContent);
      if (!entry) return;
      timelineRenderWidth = entry.contentRect.width;
      renderPlayhead(visualTime);
    });
    if (timelineContent) timelineResizeObserver.observe(timelineContent);
    let unlistenDrop: (() => void) | undefined;
    void (async () => {
      try {
        appSettings = await loadAppSettings();
      } catch (error) {
        recordUiError('load app settings', error);
      }
      await refreshLuaPlugins();
      const storedVault = localStorage.getItem('zyykVerse.vaultPath');
      if (storedVault) {
        vaultPath = storedVault;
        try {
          await refreshVault();
          vaultReady = true;
          const projects = flattenProjects(vaultEntries);
          const last = localStorage.getItem('zyykVerse.lastProject');
          const initial = projects.find((entry) => entry.path === last) ?? projects[0];
          if (initial) {
            revealVaultEntry(initial.path);
            await openVaultFile(initial.path);
          }
        } catch {
          localStorage.removeItem('zyykVerse.vaultPath');
          vaultPath = null;
        }
      }
      try {
        const { getCurrentWebview } = await import('@tauri-apps/api/webview');
        unlistenDrop = await getCurrentWebview().onDragDropEvent((event) => {
          if (event.payload.type === 'enter') audioDropActive = event.payload.paths.some(isAudioPath);
          if (event.payload.type === 'leave') audioDropActive = false;
          if (event.payload.type === 'drop') {
            audioDropActive = false;
            const audio = event.payload.paths.find(isAudioPath);
            if (audio) void addAudio(audio);
          }
        });
      } catch { /* navegador de desenvolvimento sem API Tauri */ }
    })();
    return () => {
      window.removeEventListener('keydown', handleKeydown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointerdown', closeFloatingMenus);
      timelineResizeObserver.disconnect();
      unlistenDrop?.();
      if (autosaveTimer) clearTimeout(autosaveTimer);
      cancelAudioLoad();
      audioLoadGeneration += 1;
      pausePlayback();
      audioEngine.clear();
    };
  });

  function isAudioPath(path: string): boolean {
    return /\.(mp3|flac|wav|ogg)$/i.test(path);
  }
</script>

<svelte:head><title>{project.metadata.title} — ZYYK Verse</title></svelte:head>

{#snippet vaultCreateInput(depth: number)}
  <div class="vault-create-input" style={`margin-left:${depth * 15}px`}>
    <input
      bind:value={createName}
      aria-label={createMode === 'project' ? t('projectName') : t('folderName')}
      placeholder={createMode === 'project' ? t('projectName') : t('folderName')}
      onkeydown={(event) => { if (event.key === 'Enter') void confirmCreate(); if (event.key === 'Escape') createMode = null; }}
      onblur={() => { if (!createName.trim()) createMode = null; }}
    />
    <button type="button" class="icon-button" onclick={() => createMode = null} aria-label={t('cancel')}>
      <Icon name="close" size={14} />
    </button>
  </div>
{/snippet}

<main class="app-shell" class:vault-closed={!vaultOpen} class:details-open={detailsOpen}>
  <header class="topbar">
    <div class="topbar-left">
      <button
        type="button"
        class="icon-button"
        aria-pressed={vaultOpen}
        onclick={() => vaultOpen = !vaultOpen}
        aria-label={t('toggleVault')}
        title={t('toggleVault')}
      >
        <Icon name="dock_to_right" size={16} />
      </button>
      <div class="brand">
        <Icon name="lyrics" size={16} class="brand-icon" />
        <strong>ZYYK VERSE</strong>
        <span class="brand-divider" aria-hidden="true">|</span>
        <span class="brand-project" title={project.metadata.title}>{project.metadata.title}</span>
      </div>
    </div>

    <div class="topbar-center">
      <div class="history-actions" role="group" aria-label={t('changeHistory')}>
        <button
          type="button"
          class="icon-button"
          onclick={undo}
          disabled={!canUndo}
          aria-label={t('undo', { label: undoLabel })}
          title={t('undoTitle', { label: undoLabel })}
        >
          <Icon name="undo" size={16} />
        </button>
        <button
          type="button"
          class="icon-button"
          onclick={redo}
          disabled={!canRedo}
          aria-label={t('redo', { label: redoLabel })}
          title={t('redoTitle', { label: redoLabel })}
        >
          <Icon name="redo" size={16} />
        </button>
      </div>
    </div>

    <div class="topbar-right">
      <span class:dirty class="save-state" role="status">
        <Icon name={saving ? 'sync' : dirty ? 'edit_note' : 'check_circle'} size={14} />
        <span>{saving ? t('saving') : dirty ? t('unsavedChanges') : t('saved')}</span>
      </span>
      <span class="topbar-divider" aria-hidden="true"></span>
      <label class="locale-select" aria-label={t('interfaceLanguage')} title={t('interfaceLanguage')}>
        <Icon name="translate" size={14} />
        <select class="nle-select" value={locale} onchange={(event) => setLocale(event.currentTarget.value)}>
          {#each supportedLocales as option}<option value={option}>{translate(option, 'languageName')}</option>{/each}
        </select>
      </label>
      <button type="button" class="button secondary-sm" onclick={() => saveCurrent(false)} disabled={saving}>
        <Icon name="save" size={14} />
        <span>{t('saveNow')}</span>
      </button>
      <button
        type="button"
        class="button primary secondary-sm"
        onclick={openExportModal}
        disabled={!activeTrack?.cues.length}
      >
        <Icon name="download" size={14} />
        <span>{t('exportAction')}</span>
      </button>
      <button
        type="button"
        class="icon-button"
        onclick={() => { showSettings = true; }}
        aria-label={t('settings')}
        title={t('settings')}
      >
        <Icon name="settings" size={16} />
      </button>
    </div>
  </header>

  {#if vaultOpen}
    <aside class="vault-panel">
      <div class="panel-title">
        <strong>{vaultPath?.split('/').at(-1) ?? t('vaultFallback')}</strong>
        <div class="vault-create">
          <button
            type="button"
            class="icon-button"
            aria-haspopup="menu"
            aria-expanded={newMenuOpen}
            onclick={() => newMenuOpen = !newMenuOpen}
            title={t('createInVault')}
            aria-label={t('createFileOrFolder')}
          >
            <Icon name="add" size={16} />
          </button>
          {#if newMenuOpen}
            <Menu ariaLabel={t('createFileOrFolder')} class="vault-new-menu" onclose={() => newMenuOpen = false}>
              <button type="button" role="menuitem" onclick={() => beginCreate('project')}>
                <Icon name="note_add" size={15} />
                <span>{t('newProject')}</span>
              </button>
              <button type="button" role="menuitem" onclick={() => beginCreate('folder')}>
                <Icon name="create_new_folder" size={15} />
                <span>{t('newFolder')}</span>
              </button>
            </Menu>
          {/if}
        </div>
      </div>
      <div class="vault-search">
        <Icon name="search" size={15} />
        <input bind:value={vaultSearch} aria-label={t('searchVault')} placeholder={t('search')} />
      </div>
      <nav class="file-tree" class:dragging={vaultDragActive} class:drop-target={vaultDropTarget === vaultPath} aria-label={t('vaultFiles')} data-vault-drop={vaultPath ?? undefined} oncontextmenu={(event) => openVaultContextMenu(event, null)}>
        {#if createMode && createPlacement.index === 0}{@render vaultCreateInput(createPlacement.depth)}{/if}
        {#if flatVaultEntries.length === 0 && !createMode}<p class="vault-empty">{t('emptyVault')}</p>{/if}
        {#each flatVaultEntries as item, itemIndex (item.entry.path)}
          {#if renameTarget?.path === item.entry.path}
            <div class="tree-row vault-rename-row">
              <span class="tree-guides" style={`width:${item.depth * 15}px`}></span>
              <span class="tree-spacer"></span>
              <input bind:value={renameName} aria-label={t('renameItem', { name: item.entry.name })} onkeydown={(event) => { if (event.key === 'Enter') void confirmRename(item.entry); if (event.key === 'Escape') cancelRename(); }} onblur={() => void confirmRename(item.entry)} />
            </div>
          {:else if item.entry.kind === 'folder'}
            <button type="button" class="tree-row folder" class:selected-folder={selectedFolderPath === item.entry.path} class:drop-target={vaultDropTarget === item.entry.path} class:drag-source={draggedVaultPath === item.entry.path && vaultDragActive} data-vault-drop={item.entry.path} aria-expanded={item.expanded} onpointerdown={(event) => beginVaultDrag(event, item.entry.path)} oncontextmenu={(event) => openVaultContextMenu(event, item.entry)} onclick={() => { if (!suppressVaultClick) toggleVaultFolder(item.entry.path); }}>
              <span class="tree-guides" style={`width:${item.depth * 15}px`}></span>
              <span class:expanded={item.expanded} class="folder-chevron">
                <Icon name="chevron_right" size={14} />
              </span>
              <Icon name={item.expanded ? 'folder_open' : 'folder'} size={14} class="tree-file-icon" />
              <span class="tree-name">{item.entry.name}</span>
            </button>
          {:else}
            <button type="button" class="tree-row project-file" class:selected={filePath === item.entry.path} class:drag-source={draggedVaultPath === item.entry.path && vaultDragActive} onpointerdown={(event) => beginVaultDrag(event, item.entry.path)} oncontextmenu={(event) => openVaultContextMenu(event, item.entry)} onclick={() => { if (!suppressVaultClick) void openVaultFile(item.entry.path); }}>
              <span class="tree-guides" style={`width:${item.depth * 15}px`}></span>
              <span class="tree-spacer"></span>
              <Icon name="description" size={14} class="tree-file-icon" />
              <span class="tree-name">{item.entry.name}</span>
              {#if filePath === item.entry.path && dirty}
                <span class="project-dirty-badge" title={t('unsavedChanges')}>*</span>
              {/if}
            </button>
          {/if}
          {#if createMode && createPlacement.index === itemIndex + 1}{@render vaultCreateInput(createPlacement.depth)}{/if}
        {/each}
      </nav>
      <button type="button" class="vault-action" onclick={selectVault}>
        <Icon name="folder_open" size={14} />
        <span>{t('changeVaultFolder')}</span>
      </button>
    </aside>
  {/if}

  <section class="editor-panel" class:has-lyrics={project.alignmentGroups.length > 0} style={`--editor-zoom:${editorZoom}`}>
    <header class="document-header">
      <div class="title-group">
        <input bind:value={project.metadata.title} onfocus={() => beginEdit('title', t('titleEdit'))} onbeforeinput={() => beginEdit('title', t('titleEdit'))} onblur={endEdit} oninput={touch} aria-label={t('songTitle')} />
        {#if project.metadata.artist || project.metadata.album}
          <span class="title-meta">{[project.metadata.artist, project.metadata.album].filter(Boolean).join(' — ')}</span>
        {/if}
      </div>
      <div class="progress">
        <span class="tabular-nums">{t('completedProgress', { completed: completedCount, total: project.translations.length })}</span>
        <strong class="tabular-nums">{progress}%</strong>
        <span class="progress-track"><span class="progress-fill" style:transform={`scaleX(${progress / 100})`}></span></span>
      </div>
      <button
        type="button"
        class="button quiet document-details-button"
        class:active={detailsOpen}
        aria-pressed={detailsOpen}
        onclick={() => detailsOpen = !detailsOpen}
      >
        <Icon name="dock_to_left" size={15} />
        <span>{t('details')}</span>
      </button>
    </header>

    {#if project.alignmentGroups.length === 0}
      <div class="empty-state">
        <div class="empty-icon">
          <Icon name="subject" size={24} />
        </div>
        <h1>{t('startWithOriginal')}</h1>
        <p>{t('emptyStateDescription')}</p>
        <div class="empty-actions">
          <button type="button" class="button primary" onclick={() => addLine()}>
            <Icon name="add" size={15} />
            <span>{t('writeLineByLine')}</span>
          </button>
          <button type="button" class="button" onclick={() => { importTitle = project.metadata.title; showImport = true; }}>
            <Icon name="content_paste" size={15} />
            <span>{t('pasteFullLyrics')}</span>
          </button>
        </div>
      </div>
    {:else}
      <div class="column-headings">
        <div><strong>{t('original')}</strong></div>
        <div>
          <strong>{t('translation')}</strong>
          <label class="editor-zoom-control" title={t('editorZoomTitle')}>
            <span>{t('zoom')}</span>
            <input type="range" min="1" max="1.4" step="0.05" value={editorZoom} oninput={(event) => updateEditorZoom(Number(event.currentTarget.value))} aria-label={t('editorZoomLabel')} />
            <output class="tabular-nums">{Math.round(editorZoom * 100)}%</output>
          </label>
        </div>
      </div>
      <div class="editor-scroll">
        {#each project.alignmentGroups as group, index (group.id)}
          {@const sources = sourcesFor(group)}
          {@const unit = translationFor(group)}
          {#if index > 0 && (sources[0]?.kind === 'line' || sourceFor(project.alignmentGroups[index - 1].sourceSegmentIds[0])?.kind === 'line')}
            <div class="row-insert">
              <button type="button" onclick={() => addLine(project.alignmentGroups[index - 1].id)} title={t('addLineHere')} aria-label={t('addOriginalBetween')}>
                <Icon name="add" size={14} />
              </button>
            </div>
          {/if}
          {#if sources[0]?.kind === 'section'}
            <div class="section-row">
              <span class="section-rule" aria-hidden="true"></span>
              <input value={sources[0].label ?? ''} aria-label={t('section')} placeholder={t('section')} onfocus={() => beginEdit(`section-${sources[0].id}`, t('sectionEdit'))} onbeforeinput={() => beginEdit(`section-${sources[0].id}`, t('sectionEdit'))} onblur={endEdit} oninput={(event) => { sources[0].label = (event.currentTarget as HTMLInputElement).value; touch(); }} />
              <span class="section-rule" aria-hidden="true"></span>
              <button type="button" class="section-delete" onclick={() => deleteGroup(group)} aria-label={t('deleteSection')}>
                <Icon name="close" size={14} />
              </button>
            </div>
          {:else if unit}
            {@const isPlayheadGroup = playheadCurrentGroupId === group.id}
            {@const activeSublineIndex = isPlayheadGroup
              ? activeTranslationSublineIndex(
                  group,
                  unit,
                  playheadContext.current,
                  currentTime,
                  activeCuesSorted.filter((cue) => groupForCue(cue)?.id === group.id),
                )
              : null}
            {@const divergentCount = divergentDuplicateCounts.get(unit.id) ?? 0}
            <article class="lyric-row" class:selected={selectedGroupId === group.id} class:playhead-current={isPlayheadGroup} class:playhead-previous={playheadPreviousGroupId === group.id} data-status={unit.status} data-group-id={group.id}>
              <div class="line-gutter">
                <button type="button" onclick={(event) => { event.stopPropagation(); seekToGroup(group); }} title={t('goToTimeline')} aria-label={t('goToLineTimeline', { line: lineNumber(index) })}>{lineNumber(index)}</button>
              </div>
              <div class="original-cell">
                <div class="original-lines">
                  {#each sources as source (source.id)}
                    <div class="line-text original-text">
                      <textarea data-source-id={source.id} rows="1" value={source.text} onfocus={(event) => { selectedGroupId = group.id; beginEdit(`source-${source.id}`, t('originalEdit')); scheduleTextareaResize(event.currentTarget); }} onbeforeinput={() => beginEdit(`source-${source.id}`, t('originalEdit'))} onblur={endEdit} oninput={(event) => { updateOriginal(source, event.currentTarget.value); scheduleTextareaResize(event.currentTarget); }} aria-label={t('originalText', { line: lineNumber(index) })}></textarea>
                      <button type="button" class="copy-line" onclick={(event) => { event.stopPropagation(); void copyLine(source.text, 'original'); }} title={t('copyOriginalLine')} aria-label={t('copyOriginal', { line: lineNumber(index) })}>
                        <Icon name="content_copy" size={14} />
                      </button>
                    </div>
                  {/each}
                </div>
                <button type="button" class="row-delete" onclick={(event) => { event.stopPropagation(); deleteGroup(group); }} title={t('deleteVerse')} aria-label={t('deleteVerse')}>
                  <Icon name="close" size={14} />
                </button>
              </div>
              <div class="translation-cell">
                <button type="button" class="add-translation-line" onclick={(event) => { event.stopPropagation(); addTranslationLine(group, translationLines(unit).length - 1); }} title={t('addTranslationSubline')} aria-label={t('addTranslationSublineFor', { line: lineNumber(index) })}>
                  <Icon name="add" size={15} />
                </button>
                <div class="translation-content">
                  <div class="translation-sublines">
                    {#each translationLines(unit) as translationLine, translationLineIndex}
                      {@const translationLineId = translationTargetId(unit, translationLineIndex)}
                      {@const translationLineCue = cueForTranslationLine(group, translationLineIndex)}
                      <div
                        class="translation-subline"
                        class:timed={Boolean(translationLineCue)}
                        class:inspected={appSettings.studioIntegrationEnabled && Boolean(translationLineCue) && detailsOpen && selectedGroupId === group.id && selectedSublineIndex === translationLineIndex}
                        class:playhead-subline-current={activeSublineIndex === translationLineIndex}
                      >
                        <div class="line-text translation-text">
                          <textarea data-translation-line-id={translationLineId} rows="1" value={translationLine} placeholder={translationLineIndex === 0 ? t('writeTranslation') : t('continueTranslation')} onfocus={(event) => { selectedGroupId = group.id; selectedSublineIndex = translationLineIndex; beginTranslationEdit(unit, `translation-${unit.id}-${translationLineIndex}`); scheduleTextareaResize(event.currentTarget); }} onbeforeinput={() => beginTranslationEdit(unit, `translation-${unit.id}-${translationLineIndex}`)} onblur={endEdit} onkeydown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addTranslationLine(group, translationLineIndex); } }} oninput={(event) => { const value = event.currentTarget.value.replace(/\r?\n/g, ' '); event.currentTarget.value = value; updateTranslationLine(unit, translationLineIndex, value); scheduleTextareaResize(event.currentTarget); }} aria-label={t('translationSublineLabel', { line: lineNumber(index), subline: translationLineIndex + 1 })}></textarea>
                          <button type="button" class="copy-line" onclick={(event) => { event.stopPropagation(); void copyLine(translationLine, 'translation'); }} title={t('copySubline')} aria-label={t('copySublineNumber', { number: translationLineIndex + 1 })}>
                            <Icon name="content_copy" size={14} />
                          </button>
                        </div>
                        {#if appSettings.studioIntegrationEnabled && translationLineCue}
                          <div class="subline-studio-bar">
                            <button
                              type="button"
                              class="subline-anim-pill"
                              class:active={hasActiveTextAnimation(translationLineCue.animation)}
                              title={t('animationInspectSublineTitle')}
                              onclick={(event) => {
                                event.stopPropagation();
                                selectedGroupId = group.id;
                                selectedSublineIndex = translationLineIndex;
                                detailsOpen = true;
                              }}
                            >
                              <Icon name="animation" size={13} />
                              <span>{animationSummaryLabel(translationLineCue.animation)}</span>
                            </button>
                            {#if hasEnabledAnimationPlugins}
                              <button
                                type="button"
                                class="subline-plugin-run"
                                title={t('pluginsRunForCueTitle')}
                                aria-label={t('pluginsRunForCueTitle')}
                                onclick={(event) => {
                                  event.stopPropagation();
                                  selectedGroupId = group.id;
                                  selectedSublineIndex = translationLineIndex;
                                  handleRunLuaPluginsForCue(translationLineCue.id);
                                }}
                              >
                                <Icon name="bolt" size={13} />
                              </button>
                            {/if}
                          </div>
                        {/if}
                        <div class="row-timing" class:timed={Boolean(translationLineCue)}>
                          {#if translationLineCue}
                            <button type="button" class="time-readout tabular-nums" onclick={(event) => { event.stopPropagation(); selectedGroupId = group.id; selectedSublineIndex = translationLineIndex; seekTo(translationLineCue.startUs / 1_000_000); }}>
                              {formatClock(translationLineCue.startUs / 1_000_000, true)} - {formatClock(translationLineCue.endUs / 1_000_000, true)}
                            </button>
                          {:else}
                            <span class="time-placeholder" aria-hidden="true">{t('noTiming')}</span>
                          {/if}
                          <div class="timing-controls">
                            <button type="button" onclick={(event) => { event.stopPropagation(); selectedGroupId = group.id; selectedSublineIndex = translationLineIndex; setCueBoundary(group, 'start', translationLineIndex); }} title={t('setSublineIn')}>{t('inPoint')}</button>
                            <button type="button" onclick={(event) => { event.stopPropagation(); selectedGroupId = group.id; selectedSublineIndex = translationLineIndex; setCueBoundary(group, 'end', translationLineIndex); }} title={t('setSublineOut')}>{t('outPoint')}</button>
                            {#if translationLineCue}
                              <button type="button" class="remove-timing" onclick={(event) => { event.stopPropagation(); removeCue(group, translationLineIndex); }} title={t('removeTiming')} aria-label={t('removeTiming')}>
                                <Icon name="close" size={14} />
                              </button>
                            {/if}
                          </div>
                        </div>
                        {#if translationLines(unit).length > 1}
                          <button type="button" class="remove-translation-line" onclick={(event) => { event.stopPropagation(); deleteTranslationLine(group, translationLineIndex); }} title={t('removeSubline')} aria-label={t('removeSublineNumber', { number: translationLineIndex + 1 })}>
                            <Icon name="close" size={14} />
                          </button>
                        {/if}
                        <button type="button" class="insert-translation-line" onclick={(event) => { event.stopPropagation(); addTranslationLine(group, translationLineIndex); }} title={t('addSublineBelow')} aria-label={t('addSublineAfter', { number: translationLineIndex + 1 })}>
                          <Icon name="add" size={13} />
                        </button>
                      </div>
                    {/each}
                  </div>
                  <div class="row-meta">
                    <div class="line-state-actions">
                      <button type="button" class="review-btn" class:active={unit.status === 'review'} aria-pressed={unit.status === 'review'} onclick={(event) => { event.stopPropagation(); setStatus(unit, unit.status === 'review' ? 'pending' : 'review'); }}>
                        <Icon name="flag" size={13} />
                        <span>{t('review')}</span>
                      </button>
                      <button type="button" class="completed-btn" class:active={unit.status === 'completed'} aria-pressed={unit.status === 'completed'} onclick={(event) => { event.stopPropagation(); setStatus(unit, unit.status === 'completed' ? 'pending' : 'completed'); }}>
                        <Icon name="check" size={13} />
                        <span>{t('completed')}</span>
                      </button>
                    </div>
                    {#if divergentCount > 0}
                      <div class="duplicate-divergence">
                        <span
                          class="duplicate-divergence-indicator"
                          title={t('divergentDuplicates', { count: divergentCount })}
                          aria-label={t('divergentDuplicates', { count: divergentCount })}
                        >
                          <Icon name="difference" size={14} />
                        </span>
                        <button
                          type="button"
                          class="duplicate-sync-button"
                          onclick={(event) => { event.stopPropagation(); syncDuplicatesFrom(unit); }}
                          title={t('updateDuplicatesTitle', { count: divergentCount })}
                        >
                          <Icon name="sync" size={13} />
                          <span>{t('updateDuplicates', { count: divergentCount })}</span>
                        </button>
                      </div>
                    {/if}
                  </div>
                </div>
              </div>
            </article>
          {/if}
        {/each}
        <div class="add-row">
          <button type="button" class="button secondary-sm" onclick={() => addLine(selectedGroupId ?? undefined)}>
            <Icon name="add" size={14} />
            <span>{t('addVerse')}</span>
          </button>
        </div>
      </div>
    {/if}
  </section>

  {#if detailsOpen}
    <aside class="details-panel">
      <div class="panel-title">
        <strong>{t('details')}</strong>
        <button type="button" class="icon-button" onclick={() => detailsOpen = false} aria-label={t('closeDetails')} title={t('closeDetails')}>
          <Icon name="close" size={16} />
        </button>
      </div>
      {#if selectedUnit && selectedGroup}
        <section>
          <h2>{t('original')}</h2>
          <blockquote>{sourcesFor(selectedGroup).map((source) => source.text).join(' / ')}</blockquote>
        </section>
        <section>
          <div class="section-title">
            <h2>{t('variants')}</h2>
            <button type="button" class="button quiet" onclick={() => addVariant(selectedUnit)}>
              <Icon name="add" size={14} />
              <span>{t('newFeminine')}</span>
            </button>
          </div>
          {#if selectedUnit.variants.length === 0}
            <p class="muted">{t('noVariants')}</p>
          {/if}
          <div class="variant-list">
            {#each selectedUnit.variants as variant, variantIndex (variant.id)}
              <div class="variant" class:selected={variant.id === selectedUnit.selectedVariantId}>
                <button type="button" class="variant-select" onclick={() => selectVariant(selectedUnit, variant.id)}>{String.fromCharCode(65 + variantIndex)}</button>
                <textarea rows="3" bind:value={variant.text} onfocus={() => beginEdit(`variant-${variant.id}`, t('variantEdit'))} onbeforeinput={() => beginEdit(`variant-${variant.id}`, t('variantEdit'))} onblur={endEdit} oninput={() => { variant.updatedAt = new Date().toISOString(); if (variant.id === selectedUnit.selectedVariantId) ensureTranslationLineIds(selectedUnit); touch(); }} aria-label={t('variantNumber', { number: variantIndex + 1 })}></textarea>
                <button type="button" class="variant-delete" onclick={() => deleteVariant(selectedUnit, variant.id)} aria-label={t('deleteVariant')}>
                  <Icon name="close" size={14} />
                </button>
              </div>
            {/each}
          </div>
        </section>
        <section>
          <h2>{t('state')}</h2>
          <SegmentedControl
            ariaLabel={t('state')}
            value={selectedUnit.status}
            options={[
              { value: 'pending', label: statusLabel('pending') },
              { value: 'review', label: statusLabel('review') },
              { value: 'completed', label: statusLabel('completed') },
            ]}
            onchange={(status) => { if (selectedUnit.status !== status) setStatus(selectedUnit, status as ProgressStatus); }}
          />
        </section>
        <section>
          <h2>{t('notes')}</h2>
          <textarea class="notes" rows="6" bind:value={selectedUnit.notes} aria-label={t('notes')} onfocus={() => beginEdit(`notes-${selectedUnit.id}`, t('notesEdit'))} onbeforeinput={() => beginEdit(`notes-${selectedUnit.id}`, t('notesEdit'))} onblur={endEdit} oninput={touch} placeholder={t('notesPlaceholder')}></textarea>
        </section>
        {#if appSettings.studioIntegrationEnabled}
          <CueAnimationInspector
            syncedSublines={selectedGroupSyncedSublines}
            {selectedSublineIndex}
            {hasAnyProjectAnimation}
            {hasEnabledAnimationPlugins}
            onSelectSubline={(idx) => { selectedSublineIndex = idx; }}
            onChangeAnimation={handleCueAnimationChange}
            onClearSubline={handleClearSublineAnimation}
            onClearAll={handleClearAllAnimations}
            onRunPluginsForCue={handleRunLuaPluginsForCue}
            {t}
          />
        {/if}
      {:else}
        <div class="details-empty">{t('selectVerse')}</div>
      {/if}
    </aside>
  {/if}

  <footer class="timeline-panel">
    <div class="transport-bar">
      <div class="audio-identity">
        <Icon name="music_note" size={16} class="audio-identity-icon" />
        <strong title={project.audio?.originalName ?? t('noAudio')}>{project.audio?.originalName ?? t('noAudio')}</strong>
      </div>
      <button type="button" class="transport-play" onclick={togglePlayback} disabled={!audioReady} aria-label={playbackRequested ? t('pause') : t('play')} title={playbackRequested ? t('pause') : t('play')}>
        <Icon name={playbackRequested ? 'pause' : 'play_arrow'} size={18} />
      </button>
      <div class="transport-time tabular-nums">
        <span class="transport-time-current">{formatClock(currentTime, true)}</span>
        <span class="transport-time-sep" aria-hidden="true">/</span>
        <span class="transport-time-total">{formatClock(audioDuration, true)}</span>
      </div>
      <label class="volume-control" title={t('volume')}>
        <Icon name={audioVolume === 0 ? 'volume_off' : 'volume_up'} size={15} />
        <input type="range" min="0" max="1" step="0.01" value={audioVolume} oninput={(event) => updateAudioVolume(Number(event.currentTarget.value))} aria-label={t('volume')} />
        <output class="tabular-nums">{Math.round(audioVolume * 100)}%</output>
      </label>
      <span class="frame-step-badge" title={t('frameHint')}>
        <Icon name="keyboard_arrow_left" size={13} />
        <span>1 {t('frame')} / {TIMELINE_FPS} fps / 1 {t('frame')}</span>
        <Icon name="keyboard_arrow_right" size={13} />
      </span>
      <label class="zoom-control">
        <Icon name="zoom_in" size={15} />
        <span>{t('zoom')}</span>
        <input type="range" min="1" max="32" step="0.5" bind:value={timelineZoom} aria-label={t('zoom')} />
      </label>
      <button type="button" class="button secondary-sm" onclick={() => addAudio()}>
        <Icon name="audio_file" size={14} />
        <span>{t('addAudio')}</span>
      </button>
    </div>
    {#if audioError}<div class="audio-error" role="alert" title={audioError}>{audioError}</div>{/if}
    <div class="timeline-scroll" onwheel={handleTimelineWheel} title={t('timelineWheelHint')}>
      <div class="timeline-content" bind:this={timelineContent} class:scrubbing={scrubbingPlayhead} style={`width:${timelineZoom * 100}%`} onpointerdown={startTimelineScrub} role="slider" aria-label={t('audioTimeline')} aria-valuemin="0" aria-valuemax={audioDuration} aria-valuenow={currentTime} tabindex="0">
        <div class="timeline-ruler">
          {#each timelineTicks as tick}<span class="tabular-nums" style={`left:${audioDuration ? (tick / audioDuration) * 100 : 0}%`}>{formatClock(tick)}</span>{/each}
        </div>
        <div class="waveform" class:loading={waveformLoading}>
          {#if waveformPeaks.length}
            <svg viewBox={`0 0 ${waveformPeaks.length - 1} 2`} preserveAspectRatio="none" aria-hidden="true"><path d={waveformPath}></path></svg>
          {:else}<span>{audioUrl ? (waveformLoading ? t('generatingWaveform') : t('waveformUnavailable')) : t('addOrDropAudio')}</span>{/if}
        </div>
        <div class="cue-lane">
          {#each activeTrack?.cues ?? [] as cue (cue.id)}
            {@const cueGroup = groupForCue(cue)}
            <div class="timeline-cue" class:selected={cueGroup?.id === selectedGroupId} style={`left:${audioDuration ? (cue.startUs / 1_000_000 / audioDuration) * 100 : 0}%;width:${audioDuration ? ((cue.endUs - cue.startUs) / 1_000_000 / audioDuration) * 100 : 0}%`} onpointerdown={(event) => startCueMove(event, cue)} onclick={(event) => { event.stopPropagation(); if (cueGroup) selectedGroupId = cueGroup.id; }} onkeydown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && cueGroup) selectedGroupId = cueGroup.id; }} title={`${cuePreview(cueGroup, cue)} (${formatClock(cue.startUs / 1_000_000, true)} - ${formatClock(cue.endUs / 1_000_000, true)})`} role="button" tabindex="0">
              <button type="button" class="cue-handle start" onpointerdown={(event) => startCueDrag(event, cue, 'start')} aria-label={t('adjustCueStart')}></button>
              <b>{cuePreview(cueGroup, cue)}</b>
              <button type="button" class="cue-handle end" onpointerdown={(event) => startCueDrag(event, cue, 'end')} aria-label={t('adjustCueEnd')}></button>
            </div>
          {/each}
        </div>
        {#if snapGuideUs !== null}<div class="snap-guide" style={`left:${audioDuration ? (snapGuideUs / 1_000_000 / audioDuration) * 100 : 0}%`}><span>{t('snap')}</span></div>{/if}
        <div class="playhead" bind:this={playheadElement}>
          <svg viewBox="0 0 14 14" class="playhead-head" aria-hidden="true">
            <path d="M1 1h12v7l-6 5-6-5V1z" fill="currentColor" stroke="rgba(0,0,0,0.55)" stroke-width="1" />
          </svg>
        </div>
      </div>
    </div>
  </footer>
</main>

{#if contextMenu}
  <Menu
    ariaLabel={t('vaultFiles')}
    class="vault-context-menu"
    style={`left:${contextMenu.x}px;top:${contextMenu.y}px`}
    onclose={() => contextMenu = null}
  >
    {#if !contextMenu.entry}
      <button type="button" role="menuitem" onclick={() => { contextMenu = null; beginCreate('project', null); }}>
        <Icon name="note_add" size={15} />
        <span>{t('newProject')}</span>
      </button>
      <button type="button" role="menuitem" onclick={() => { contextMenu = null; beginCreate('folder', null); }}>
        <Icon name="create_new_folder" size={15} />
        <span>{t('newFolder')}</span>
      </button>
    {:else if contextMenu.entry.kind === 'folder'}
      <button type="button" role="menuitem" onclick={() => { const path = contextMenu?.entry?.path ?? null; contextMenu = null; beginCreate('project', path); }}>
        <Icon name="note_add" size={15} />
        <span>{t('newProjectHere')}</span>
      </button>
      <button type="button" role="menuitem" onclick={() => { const path = contextMenu?.entry?.path ?? null; contextMenu = null; beginCreate('folder', path); }}>
        <Icon name="create_new_folder" size={15} />
        <span>{t('newFolderHere')}</span>
      </button>
      <div class="menu-separator" role="separator"></div>
      <button type="button" role="menuitem" onclick={() => { const entry = contextMenu?.entry; if (entry) beginRename(entry); }}>
        <Icon name="edit" size={15} />
        <span>{t('rename')}</span>
      </button>
      <div class="menu-separator" role="separator"></div>
      <button type="button" role="menuitem" class="danger" onclick={() => { const entry = contextMenu?.entry; if (entry) void deleteVaultItem(entry); }}>
        <Icon name="delete" size={15} />
        <span>{t('deleteFolder')}</span>
      </button>
    {:else}
      <button type="button" role="menuitem" onclick={() => { const entry = contextMenu?.entry; if (entry) beginRename(entry); }}>
        <Icon name="edit" size={15} />
        <span>{t('rename')}</span>
      </button>
      <div class="menu-separator" role="separator"></div>
      <button type="button" role="menuitem" class="danger" onclick={() => { const entry = contextMenu?.entry; if (entry) void deleteVaultItem(entry); }}>
        <Icon name="delete" size={15} />
        <span>{t('deleteProject')}</span>
      </button>
    {/if}
  </Menu>
{/if}

{#if audioDropActive}
  <div class="audio-drop-overlay">
    <div>
      <Icon name="audio_file" size={28} class="brand-icon" />
      <strong>{t('dropAudio')}</strong>
      <span>{t('audioWillBeCopied')}</span>
    </div>
  </div>
{/if}

{#if showImport}
  <ModalShell
    title={t('pasteCompleteLyrics')}
    titleId="import-title"
    icon="content_paste"
    closeLabel={t('close')}
    onclose={() => showImport = false}
  >
    <div class="modal-content">
      <p>{t('importInstructions')} <code>{t('importSectionExample')}</code> {t('importInstructionsEnd')}</p>
      <label class="project-name-field">
        <span>{t('projectName')}</span>
        <input bind:value={importTitle} placeholder={t('songName')} />
      </label>
      <textarea bind:value={importText} aria-label={t('pasteCompleteLyrics')} placeholder={t('importPlaceholder')}></textarea>
      <div class="import-summary">
        <span>{t('verseCount', { count: importPreview.lineCount })}</span>
        <span>{t('sectionCount', { count: importPreview.sectionCount })}</span>
      </div>
      {#if importError}<div class="error-banner" role="alert">{importError}</div>{/if}
    </div>
    {#snippet footer()}
      <button type="button" class="button quiet" onclick={() => showImport = false}>{t('cancel')}</button>
      <button type="button" class="button primary" onclick={confirmImport} disabled={!importPreview.lineCount || !importTitle.trim()}>{t('createAndOrganize')}</button>
    {/snippet}
  </ModalShell>
{/if}

{#if showExport}
  <ModalShell
    title={t('exportTitle')}
    titleId="export-title"
    icon="download"
    closeLabel={t('close')}
    closeDisabled={exporting}
    modalClass="modal-export"
    onclose={() => showExport = false}
  >
    <div class="export-content">
      <p>{t('exportDescription')}</p>
      <div class="export-target-field">
        <span>{t('exportContentLabel')}</span>
        <SegmentedControl
          ariaLabel={t('exportContentLabel')}
          value={exportContent}
          options={[
            { value: 'translation', label: t('exportContentTranslation') },
            { value: 'original-from-translation', label: t('exportContentOriginalFromTranslation') },
          ]}
          onchange={(value) => changeExportContent(value as ExportTrackTarget)}
        />
      </div>
      <div class="export-options">
        <label>
          <span>{t('exportFormat')}</span>
          <select class="nle-select" value={exportFormat} onchange={(event) => changeExportFormat(event.currentTarget.value as ExportFormatOption)}>
            <option value="srt">SubRip (.srt)</option>
            <option value="vtt">WebVTT (.vtt)</option>
            <option value="lrc">LRC (.lrc)</option>
            {#if appSettings.studioIntegrationEnabled}
              <option value="studio">{t('exportFormatStudio')}</option>
            {/if}
          </select>
        </label>
        <label class="export-path">
          <span>{t('exportDestination')}</span>
          <div>
            <input value={exportPath} readonly placeholder={t('noPathSelected')} title={exportPath} />
            <button type="button" class="button secondary-sm" onclick={selectExportPath}>{t('choosePath')}</button>
          </div>
        </label>
      </div>
      {#if appSettings.studioIntegrationEnabled && exportFormat === 'studio'}
        <StudioExportFields
          studioTitle={studioExportTitle}
          defaults={studioExportDefaults}
          onTitleChange={(value) => { studioExportTitle = value; }}
          onDefaultsChange={updateStudioExportDefaults}
          {t}
        />
      {/if}
      {#if exportSummary.result?.omittedCueCount}
        <div class="export-warning" role="alert">
          <strong>{t('incompleteTranslationTitle')}</strong>
          <span>{t('incompleteTranslationWarning', { count: exportSummary.result.omittedCueCount })}</span>
        </div>
      {/if}
      {#if exportSummary.result}
        <div class="export-count">{t('exportCount', { exported: exportSummary.result.exportedCueCount, total: exportSummary.result.totalCueCount })}</div>
      {/if}
      <section class="export-preview">
        <h2>{t('exportPreview')}</h2>
        <pre>{exportPreview || (exportContent === 'original-from-translation' ? t('noOriginalCues') : t('noTranslatedCues'))}</pre>
      </section>
      {#if exportSummary.error || exportFailure}<div class="error-banner" role="alert">{exportFailure || exportSummary.error}</div>{/if}
    </div>
    {#snippet footer()}
      <button type="button" class="button quiet" onclick={() => showExport = false} disabled={exporting}>{t('cancel')}</button>
      <button type="button" class="button primary" onclick={confirmExport} disabled={exporting || !exportPath || !exportSummary.result?.exportedCueCount}>{exporting ? t('exporting') : t('exportAction')}</button>
    {/snippet}
  </ModalShell>
{/if}

{#if showSettings}
  <SettingsModal
    settings={appSettings}
    plugins={luaPlugins}
    pluginsDir={luaPluginsDir}
    onSaveSettings={handleSaveSettings}
    onRefreshPlugins={refreshLuaPlugins}
    onSavePlugin={handleSaveLuaPlugin}
    onTogglePlugin={handleToggleLuaPlugin}
    onDeletePlugin={handleDeleteLuaPlugin}
    onImportPlugin={handleImportLuaPlugin}
    onExportPlugin={handleExportLuaPlugin}
    onClose={() => { showSettings = false; }}
    {t}
  />
{/if}

{#if !vaultReady}
  <ModalShell
    title={t('chooseVaultTitle')}
    titleId="vault-setup-title"
    icon="folder_open"
    showClose={false}
    closeOnBackdrop={false}
    modalClass="modal-sm"
    backdropClass="vault-setup-backdrop"
  >
    <div class="vault-setup-body">
      <div class="empty-icon">
        <Icon name="folder_open" size={24} />
      </div>
      <p>{t('vaultSetupDescription')}</p>
      <button type="button" class="button primary" onclick={selectVault}>
        <Icon name="folder_open" size={16} />
        <span>{t('chooseFolder')}</span>
      </button>
    </div>
  </ModalShell>
{/if}

{#if toast}
  <div class="toast" role="status">
    <Icon name="info" size={16} class="toast-icon" />
    <span>{toast}</span>
  </div>
{/if}
