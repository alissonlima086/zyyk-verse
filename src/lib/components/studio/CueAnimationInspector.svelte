<script lang="ts">
  import Icon from '#lib/components/ui/Icon.svelte';
  import {
    MAX_ANIMATION_DURATION_FRAMES,
    MIN_ANIMATION_DURATION_FRAMES,
    STUDIO_ANIMATION_PRESETS,
    TEXT_ANIMATION_ENTRANCES,
    TEXT_ANIMATION_EXITS,
    applyStudioAnimationPreset,
    createDefaultTextAnimation,
    detectStudioAnimationPreset,
    hasActiveTextAnimation,
    normalizeTextAnimation,
    type StudioAnimationPresetId,
  } from '#lib/domain/studioAnimation.ts';
  import type {
    SyncCue,
    TextAnimationConfig,
    TextAnimationEntrance,
    TextAnimationExit,
  } from '#lib/types/project.ts';
  import type { translate, TranslationParams } from '#lib/i18n.ts';

  type TranslationKey = Parameters<typeof translate>[1];

  export interface CueSublineOption {
    index: number;
    cue: SyncCue;
    text: string;
  }

  export interface AnimationChangeDetail {
    cue: SyncCue;
    field: 'preset' | 'entrance' | 'entranceDurationFrames' | 'exit' | 'exitDurationFrames';
    previousConfig: TextAnimationConfig;
    nextConfig: TextAnimationConfig;
  }

  interface Props {
    syncedSublines: CueSublineOption[];
    selectedSublineIndex: number;
    hasAnyProjectAnimation: boolean;
    hasEnabledAnimationPlugins: boolean;
    onSelectSubline: (index: number) => void;
    onChangeAnimation: (detail: AnimationChangeDetail) => void;
    onClearSubline: (cueId: string) => void;
    onClearAll: () => void;
    onRunPluginsForCue: (cueId: string) => void;
    t: (key: TranslationKey, params?: TranslationParams) => string;
  }

  let {
    syncedSublines,
    selectedSublineIndex,
    hasAnyProjectAnimation,
    hasEnabledAnimationPlugins,
    onSelectSubline,
    onChangeAnimation,
    onClearSubline,
    onClearAll,
    onRunPluginsForCue,
    t,
  }: Props = $props();

  let confirmingClearAll = $state(false);

  const activeEntry = $derived(
    syncedSublines.find((entry) => entry.index === selectedSublineIndex) ?? syncedSublines[0] ?? null,
  );
  const currentConfig = $derived(normalizeTextAnimation(activeEntry?.cue.animation));
  const hasCurrentAnimation = $derived(hasActiveTextAnimation(currentConfig));

  $effect(() => {
    if (!hasAnyProjectAnimation) confirmingClearAll = false;
  });

  const presetSelection = $derived.by(() => {
    const matched = detectStudioAnimationPreset(currentConfig);
    if (matched) return matched;
    return hasCurrentAnimation ? 'custom' : 'none';
  });

  const ENTRANCE_LABELS: Record<TextAnimationEntrance, TranslationKey> = {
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

  const EXIT_LABELS: Record<TextAnimationExit, TranslationKey> = {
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

  const PRESET_LABELS: Record<StudioAnimationPresetId, TranslationKey> = {
    'zyyk.block-animation.pop-fade': 'animationPresetPopFade',
    'zyyk.block-animation.slide-vertical': 'animationPresetSlideVertical',
    'zyyk.block-animation.zoom-dynamic': 'animationPresetZoomDynamic',
  };

  function formatSublineOption(entry: CueSublineOption): string {
    const base = t('animationSublineNumber', { number: entry.index + 1 });
    const trimmed = entry.text.trim();
    if (!trimmed) return base;
    const preview = trimmed.length > 26 ? `${trimmed.slice(0, 26)}…` : trimmed;
    return `${base} — "${preview}"`;
  }

  function emitChange(
    field: AnimationChangeDetail['field'],
    nextConfig: TextAnimationConfig,
  ) {
    if (!activeEntry) return;
    onChangeAnimation({
      cue: activeEntry.cue,
      field,
      previousConfig: currentConfig,
      nextConfig: normalizeTextAnimation(nextConfig),
    });
  }

  function handlePresetChange(value: string) {
    if (value === 'custom') return;
    if (value === 'none') {
      emitChange('preset', createDefaultTextAnimation());
      return;
    }
    emitChange('preset', applyStudioAnimationPreset(value as StudioAnimationPresetId));
  }

  function handleEntranceChange(value: string) {
    emitChange('entrance', {
      ...currentConfig,
      entrance: value as TextAnimationEntrance,
    });
  }

  function handleExitChange(value: string) {
    emitChange('exit', {
      ...currentConfig,
      exit: value as TextAnimationExit,
    });
  }

  function handleDurationChange(field: 'entranceDurationFrames' | 'exitDurationFrames', raw: string) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return;
    emitChange(field, {
      ...currentConfig,
      [field]: Math.max(MIN_ANIMATION_DURATION_FRAMES, Math.min(MAX_ANIMATION_DURATION_FRAMES, parsed)),
    });
  }
</script>

<section class="studio-animation-section">
  <h2>{t('animationSectionTitle')}</h2>

  {#if !activeEntry}
    <p class="muted">{t('animationNotSyncedHint')}</p>
  {:else}
    <div class="animation-controls">
      {#if syncedSublines.length > 1}
        <label class="inspector-field">
          <span>{t('animationSubline')}</span>
          <select
            class="nle-select"
            value={String(activeEntry.index)}
            onchange={(event) => {
              confirmingClearAll = false;
              onSelectSubline(Number(event.currentTarget.value));
            }}
          >
            {#each syncedSublines as entry (entry.cue.id)}
              <option value={String(entry.index)}>
                {formatSublineOption(entry)}
              </option>
            {/each}
          </select>
        </label>
      {/if}

      <label class="inspector-field">
        <span>{t('animationPreset')}</span>
        <select
          class="nle-select"
          value={presetSelection}
          onchange={(event) => handlePresetChange(event.currentTarget.value)}
        >
          <option value="none">{t('animationPresetNone')}</option>
          {#each STUDIO_ANIMATION_PRESETS as preset (preset.id)}
            <option value={preset.id}>{t(PRESET_LABELS[preset.id])}</option>
          {/each}
          {#if presetSelection === 'custom'}
            <option value="custom">{t('animationPresetCustom')}</option>
          {/if}
        </select>
      </label>

      <div class="animation-pair-grid">
        <label class="inspector-field">
          <span>{t('animationEntrance')}</span>
          <select
            class="nle-select"
            value={currentConfig.entrance}
            onchange={(event) => handleEntranceChange(event.currentTarget.value)}
          >
            {#each TEXT_ANIMATION_ENTRANCES as option}
              <option value={option}>{t(ENTRANCE_LABELS[option])}</option>
            {/each}
          </select>
        </label>
        <label class="inspector-field">
          <span>{t('animationDurationFrames')}</span>
          <input
            type="number"
            class="inspector-number tabular-nums"
            min={MIN_ANIMATION_DURATION_FRAMES}
            max={MAX_ANIMATION_DURATION_FRAMES}
            step="1"
            value={currentConfig.entranceDurationFrames}
            onchange={(event) => handleDurationChange('entranceDurationFrames', event.currentTarget.value)}
          />
        </label>
      </div>

      <div class="animation-pair-grid">
        <label class="inspector-field">
          <span>{t('animationExit')}</span>
          <select
            class="nle-select"
            value={currentConfig.exit}
            onchange={(event) => handleExitChange(event.currentTarget.value)}
          >
            {#each TEXT_ANIMATION_EXITS as option}
              <option value={option}>{t(EXIT_LABELS[option])}</option>
            {/each}
          </select>
        </label>
        <label class="inspector-field">
          <span>{t('animationDurationFrames')}</span>
          <input
            type="number"
            class="inspector-number tabular-nums"
            min={MIN_ANIMATION_DURATION_FRAMES}
            max={MAX_ANIMATION_DURATION_FRAMES}
            step="1"
            value={currentConfig.exitDurationFrames}
            onchange={(event) => handleDurationChange('exitDurationFrames', event.currentTarget.value)}
          />
        </label>
      </div>

      <div class="animation-actions">
        {#if hasEnabledAnimationPlugins}
          <button
            type="button"
            class="button secondary-sm animation-action-full"
            title={t('pluginsRunForCueTitle')}
            onclick={() => onRunPluginsForCue(activeEntry.cue.id)}
          >
            <Icon name="bolt" size={14} />
            <span>{t('pluginsRunForCue')}</span>
          </button>
        {/if}

        <button
          type="button"
          class="button secondary-sm animation-action-full"
          disabled={!hasCurrentAnimation}
          onclick={() => onClearSubline(activeEntry.cue.id)}
        >
          <Icon name="layers_clear" size={14} />
          <span>{t('animationClearSubline')}</span>
        </button>

        {#if confirmingClearAll}
          <div class="animation-clear-confirm" role="alert">
            <span>{t('animationClearAllConfirm')}</span>
            <div class="animation-clear-confirm-actions">
              <button type="button" class="button quiet" onclick={() => { confirmingClearAll = false; }}>
                {t('cancel')}
              </button>
              <button
                type="button"
                class="button danger-sm"
                onclick={() => {
                  confirmingClearAll = false;
                  onClearAll();
                }}
              >
                {t('animationClearAllAction')}
              </button>
            </div>
          </div>
        {:else}
          <button
            type="button"
            class="button quiet animation-action-full"
            disabled={!hasAnyProjectAnimation}
            onclick={() => { confirmingClearAll = true; }}
          >
            <Icon name="delete_sweep" size={14} />
            <span>{t('animationClearAll')}</span>
          </button>
        {/if}
      </div>
    </div>
  {/if}
</section>
