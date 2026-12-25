<script lang="ts">
  import Icon from '#lib/components/ui/Icon.svelte';
  import {
    STUDIO_ANIMATION_PRESETS,
    STUDIO_ASPECT_PRESETS,
    STUDIO_FPS_OPTIONS,
    applyStudioAnimationPreset,
    detectStudioAnimationPreset,
    hasActiveTextAnimation,
    normalizeTextAnimation,
    type StudioAnimationPresetId,
  } from '#lib/domain/studioAnimation.ts';
  import type { StudioAspectPreset, StudioExportDefaults } from '#lib/types/project.ts';
  import type { translate, TranslationParams } from '#lib/i18n.ts';

  type TranslationKey = Parameters<typeof translate>[1];

  interface Props {
    studioTitle: string;
    defaults: StudioExportDefaults;
    onTitleChange: (title: string) => void;
    onDefaultsChange: (next: StudioExportDefaults) => void;
    t: (key: TranslationKey, params?: TranslationParams) => string;
  }

  let {
    studioTitle,
    defaults,
    onTitleChange,
    onDefaultsChange,
    t,
  }: Props = $props();

  const ASPECT_LABELS: Record<Exclude<StudioAspectPreset, 'custom'>, TranslationKey> = {
    '16:9': 'studioAspect16_9',
    '16:9-4k': 'studioAspect16_9_4k',
    '9:16': 'studioAspect9_16',
    '21:9': 'studioAspect21_9',
    '1:1': 'studioAspect1_1',
    '4:5': 'studioAspect4_5',
  };

  const PRESET_LABELS: Record<StudioAnimationPresetId, TranslationKey> = {
    'zyyk.block-animation.pop-fade': 'animationPresetPopFade',
    'zyyk.block-animation.slide-vertical': 'animationPresetSlideVertical',
    'zyyk.block-animation.zoom-dynamic': 'animationPresetZoomDynamic',
  };

  const defaultAnimationSelection = $derived.by(() => {
    const matched = detectStudioAnimationPreset(defaults.defaultAnimation);
    if (matched) return matched;
    return hasActiveTextAnimation(defaults.defaultAnimation) ? 'custom' : 'none';
  });

  function clampDimension(raw: string, min: number, max: number, fallback: number): number {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return fallback;
    const clamped = Math.max(min, Math.min(max, parsed));
    return clamped % 2 === 0 ? clamped : Math.min(max, clamped + 1);
  }

  function handleAspectChange(value: string) {
    const preset = value as StudioAspectPreset;
    if (preset === 'custom') {
      onDefaultsChange({ ...defaults, aspectPreset: 'custom' });
      return;
    }
    const found = STUDIO_ASPECT_PRESETS.find((candidate) => candidate.id === preset);
    if (!found) return;
    onDefaultsChange({
      ...defaults,
      aspectPreset: found.id,
      width: found.width,
      height: found.height,
    });
  }

  function handleFpsChange(raw: string) {
    const parsed = Number.parseInt(raw, 10);
    if (!STUDIO_FPS_OPTIONS.includes(parsed as (typeof STUDIO_FPS_OPTIONS)[number])) return;
    onDefaultsChange({ ...defaults, fps: parsed });
  }

  function handleDefaultAnimationChange(value: string) {
    if (value === 'custom') return;
    if (value === 'none') {
      onDefaultsChange({ ...defaults, defaultAnimation: undefined });
      return;
    }
    onDefaultsChange({
      ...defaults,
      defaultAnimation: normalizeTextAnimation(applyStudioAnimationPreset(value as StudioAnimationPresetId)),
    });
  }
</script>

<div class="studio-export-fields">
  <div class="studio-export-grid">
    <label class="studio-export-field studio-export-title-field">
      <span>{t('studioProjectTitleLabel')}</span>
      <input
        type="text"
        value={studioTitle}
        oninput={(event) => onTitleChange(event.currentTarget.value)}
      />
    </label>

    <label class="studio-export-field">
      <span>{t('studioAspectLabel')}</span>
      <select
        class="nle-select"
        value={defaults.aspectPreset}
        onchange={(event) => handleAspectChange(event.currentTarget.value)}
      >
        {#each STUDIO_ASPECT_PRESETS as preset (preset.id)}
          <option value={preset.id}>{t(ASPECT_LABELS[preset.id])}</option>
        {/each}
        <option value="custom">{t('studioAspectCustom')}</option>
      </select>
    </label>

    <label class="studio-export-field">
      <span>{t('studioFpsLabel')}</span>
      <select
        class="nle-select tabular-nums"
        value={String(defaults.fps)}
        onchange={(event) => handleFpsChange(event.currentTarget.value)}
      >
        {#each STUDIO_FPS_OPTIONS as fpsOption}
          <option value={String(fpsOption)}>{fpsOption}</option>
        {/each}
      </select>
    </label>
  </div>

  {#if defaults.aspectPreset === 'custom'}
    <div class="studio-custom-dimensions">
      <label class="studio-export-field">
        <span>{t('studioWidthLabel')}</span>
        <input
          type="number"
          class="tabular-nums"
          min="320"
          max="7680"
          step="2"
          value={defaults.width}
          onchange={(event) => onDefaultsChange({
            ...defaults,
            width: clampDimension(event.currentTarget.value, 320, 7680, defaults.width),
          })}
        />
      </label>
      <label class="studio-export-field">
        <span>{t('studioHeightLabel')}</span>
        <input
          type="number"
          class="tabular-nums"
          min="240"
          max="4320"
          step="2"
          value={defaults.height}
          onchange={(event) => onDefaultsChange({
            ...defaults,
            height: clampDimension(event.currentTarget.value, 240, 4320, defaults.height),
          })}
        />
      </label>
    </div>
  {/if}

  <label class="studio-export-field">
    <span>{t('studioDefaultAnimationLabel')}</span>
    <select
      class="nle-select"
      value={defaultAnimationSelection}
      onchange={(event) => handleDefaultAnimationChange(event.currentTarget.value)}
    >
      <option value="none">{t('animationPresetNone')}</option>
      {#each STUDIO_ANIMATION_PRESETS as preset (preset.id)}
        <option value={preset.id}>{t(PRESET_LABELS[preset.id])}</option>
      {/each}
      {#if defaultAnimationSelection === 'custom'}
        <option value="custom">{t('animationPresetCustom')}</option>
      {/if}
    </select>
  </label>

  <div class="studio-export-notice">
    <Icon name="info" size={15} />
    <span>{t('studioNoAudioNotice')}</span>
  </div>
</div>
