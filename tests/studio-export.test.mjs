import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyProject, createVariant, parseLyricsLocally } from '../src/lib/domain/lyrics.ts';
import {
  applyStudioAnimationPreset,
  createDefaultStudioExportDefaults,
  createDefaultTextAnimation,
  detectStudioAnimationPreset,
  hasActiveTextAnimation,
  MAX_ANIMATION_DURATION_FRAMES,
  MIN_ANIMATION_DURATION_FRAMES,
  normalizeTextAnimation,
  STUDIO_ASPECT_PRESETS,
  STUDIO_FPS_OPTIONS,
} from '../src/lib/domain/studioAnimation.ts';
import { createStudioProjectExport } from '../src/lib/domain/studioExport.ts';

test('normaliza e detecta presets oficiais de animação do ZYYK Studio', () => {
  const neutral = createDefaultTextAnimation();
  assert.equal(neutral.entrance, 'none');
  assert.equal(neutral.exit, 'none');
  assert.equal(hasActiveTextAnimation(neutral), false);
  assert.equal(detectStudioAnimationPreset(neutral), null);

  const slide = applyStudioAnimationPreset('zyyk.block-animation.slide-vertical');
  assert.equal(hasActiveTextAnimation(slide), true);
  assert.equal(detectStudioAnimationPreset(slide), 'zyyk.block-animation.slide-vertical');

  const modifiedDuration = { ...slide, entranceDurationFrames: 18 };
  assert.equal(detectStudioAnimationPreset(modifiedDuration), null);

  const clamped = normalizeTextAnimation({
    entrance: 'invalid-entrance',
    entranceDurationFrames: 999,
    exitDurationFrames: 0,
    exitEasing: 'unknown',
  });
  assert.equal(clamped.entrance, 'none');
  assert.equal(clamped.entranceDurationFrames, MAX_ANIMATION_DURATION_FRAMES);
  assert.equal(clamped.exitDurationFrames, MIN_ANIMATION_DURATION_FRAMES);
  assert.equal(clamped.exitEasing, 'cubic-in');

  assert.equal(STUDIO_ASPECT_PRESETS.length, 6);
  assert.deepEqual(STUDIO_FPS_OPTIONS, [24, 30, 60]);
  assert.deepEqual(createDefaultStudioExportDefaults(), {
    aspectPreset: '16:9',
    width: 1920,
    height: 1080,
    fps: 60,
  });
});

test('exporta projeto .lve.json compatível com ZYYK Studio v2 sem áudio/vídeo', () => {
  const project = createEmptyProject('Canção Studio');
  const parsed = parseLyricsLocally('Line one\nLine two\nEmpty translation');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;

  const v1 = createVariant('Linha 1\nContinuação');
  project.translations[0].variants = [v1];
  project.translations[0].selectedVariantId = v1.id;

  const v2 = createVariant('Linha 2');
  project.translations[1].variants = [v2];
  project.translations[1].selectedVariantId = v2.id;

  project.syncTracks = [{
    id: 'tr-1',
    role: 'translation',
    cues: [
      {
        id: 'cue-1',
        targetIds: [project.translations[0].id],
        startUs: 1_000_000,
        endUs: 2_500_000,
        textMode: 'selected-variant',
        animation: applyStudioAnimationPreset('zyyk.block-animation.pop-fade'),
      },
      {
        id: 'cue-2',
        targetIds: [project.translations[1].id],
        startUs: 3_000_000,
        endUs: 4_000_000,
        textMode: 'selected-variant',
      },
      {
        id: 'cue-empty',
        targetIds: [project.translations[2].id],
        startUs: 4_500_000,
        endUs: 5_500_000,
        textMode: 'selected-variant',
      },
    ],
  }];

  const exported = createStudioProjectExport(project, 'translation', {
    title: 'Meu Lyric Video',
    width: 1080,
    height: 1920,
    fps: 60,
  });

  assert.equal(exported.totalCueCount, 3);
  assert.equal(exported.exportedCueCount, 2);
  assert.equal(exported.omittedCueCount, 1);

  const doc = JSON.parse(exported.contents);
  assert.equal(doc.format, 'lyric-video-editor');
  assert.equal(doc.version, 2);
  assert.equal(doc.revision, 0);
  assert.equal(doc.metadata.title, 'Meu Lyric Video');
  assert.deepEqual(doc.settings, {
    width: 1080,
    height: 1920,
    fps: 60,
    fps_ratio: { num: 60, den: 1 },
    duration_frames: 7200,
    sample_rate: 48000,
    master_volume: 1.0,
  });
  assert.deepEqual(doc.media_assets, []);
  assert.deepEqual(doc.custom_fonts, []);
  assert.deepEqual(doc.markers, []);
  assert.equal(doc.tracks.length, 1);
  assert.equal(doc.tracks[0].name, 'TEXT 1');
  assert.equal(doc.tracks[0].track_type, 'text');
  assert.equal(doc.tracks[0].items.length, 2);

  const [item1, item2] = doc.tracks[0].items;
  assert.equal(item1.type, 'text');
  assert.equal(item1.start_frame, 60);
  assert.equal(item1.duration_frames, 90);
  assert.equal(item1.content, 'Linha 1\nContinuação');
  assert.equal(item1.pos_x, 0.5);
  assert.equal(item1.pos_y, 0.8);
  assert.equal(item1.style.font_family, 'Inter');
  assert.equal(item1.style.font_size, 48);
  assert.equal(item1.zyyk_effects.length, 1);
  assert.equal(item1.zyyk_effects[0].definition_id, 'zyyk.block-animation');
  assert.equal(item1.zyyk_effects[0].definition_version, 1);
  assert.equal(item1.zyyk_effects[0].space, 'screen');
  assert.equal(item1.zyyk_effects[0].scope, 'self-only');
  assert.equal(item1.zyyk_effects[0].parameters.clip_duration_frames, 90);
  assert.deepEqual(item1.zyyk_effects[0].preset_ref, {
    preset_id: 'zyyk.block-animation.pop-fade',
    preset_version: 1,
  });

  // Sem animação definida e sem defaultAnimation -> omite zyyk_effects
  assert.equal(item2.zyyk_effects, undefined);
});

test('aplica defaultAnimation e resolve sobreposições de 1 frame ou múltiplas faixas de texto', () => {
  const project = createEmptyProject('Overlap');
  const parsed = parseLyricsLocally('One\nTwo\nThree');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;

  for (const [index, unit] of project.translations.entries()) {
    const variant = createVariant(`Verso ${index + 1}`);
    unit.variants = [variant];
    unit.selectedVariantId = variant.id;
  }

  // A 30 fps: cue1 [0, 1_010_000us] -> [0, 30] (duration 30);
  // cue2 [980_000us, 2_000_000us] -> startFrame 29 (sobrepõe por 1 frame: 30 === 29 + 1) -> recua cue1 para duration 29!
  // cue3 [1_200_000us, 2_500_000us] -> startFrame 36 (sobrepõe cue2 [29, 60] em >1 frame) -> vai para TEXT 2!
  project.syncTracks = [{
    id: 'tr',
    role: 'translation',
    cues: [
      { id: 'c1', targetIds: [project.translations[0].id], startUs: 0, endUs: 1_010_000, textMode: 'selected-variant' },
      { id: 'c2', targetIds: [project.translations[1].id], startUs: 980_000, endUs: 2_000_000, textMode: 'selected-variant' },
      { id: 'c3', targetIds: [project.translations[2].id], startUs: 1_200_000, endUs: 2_500_000, textMode: 'selected-variant' },
    ],
  }];

  const customDefault = {
    entrance: 'fade',
    entranceDurationFrames: 18,
    entranceEasing: 'cubic-out',
    exit: 'none',
    exitDurationFrames: 12,
    exitEasing: 'cubic-in',
  };

  const exported = createStudioProjectExport(project, 'translation', {
    title: 'Overlap Test',
    width: 1920,
    height: 1080,
    fps: 30,
    defaultAnimation: customDefault,
  });

  const doc = JSON.parse(exported.contents);
  assert.equal(doc.tracks.length, 2);
  assert.equal(doc.tracks[0].name, 'TEXT 1');
  assert.equal(doc.tracks[1].name, 'TEXT 2');

  const [item1, item2] = doc.tracks[0].items;
  assert.equal(item1.start_frame, 0);
  assert.equal(item1.duration_frames, 29);
  assert.equal(item1.zyyk_effects[0].parameters.clip_duration_frames, 29);
  assert.equal(item1.zyyk_effects[0].preset_ref, null);
  assert.equal(item2.start_frame, 29);

  const [item3] = doc.tracks[1].items;
  assert.equal(item3.start_frame, 36);
});

test('falha quando a trilha está vazia ou possui cue com duração inválida', () => {
  const project = createEmptyProject('Invalid');
  assert.throws(() => createStudioProjectExport(project, 'translation', {
    title: 'Empty',
    width: 1920,
    height: 1080,
    fps: 60,
  }));

  project.syncTracks = [{
    id: 'tr',
    role: 'translation',
    cues: [{ id: 'bad', targetIds: ['x'], startUs: 2_000_000, endUs: 2_000_000, textMode: 'selected-variant' }],
  }];
  assert.throws(() => createStudioProjectExport(project, 'translation', {
    title: 'Bad cue',
    width: 1920,
    height: 1080,
    fps: 60,
  }));
});

test('exporta letra original em .lve.json com timer agregado e composição entrada/saída das sublinhas', () => {
  const project = createEmptyProject('Original Studio');
  const parsed = parseLyricsLocally('First original\nUnsynced original');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;

  const firstUnit = project.translations[0];
  const variant = createVariant('Parte A\nParte B\nParte C');
  firstUnit.variants = [variant];
  firstUnit.selectedVariantId = variant.id;
  firstUnit.lineIds = ['sub-a', 'sub-b', 'sub-c'];

  project.syncTracks = [{
    id: 'tr',
    role: 'translation',
    cues: [
      {
        id: 'cue-c',
        targetIds: ['sub-c'],
        startUs: 4_000_000,
        endUs: 6_000_000,
        textMode: 'selected-variant',
        animation: {
          entrance: 'fade',
          entranceDurationFrames: 12,
          entranceEasing: 'cubic-out',
          exit: 'to-top',
          exitDurationFrames: 18,
          exitEasing: 'cubic-in',
        },
      },
      {
        id: 'cue-a',
        targetIds: ['sub-a'],
        startUs: 1_000_000,
        endUs: 2_500_000,
        textMode: 'selected-variant',
        animation: {
          entrance: 'from-bottom',
          entranceDurationFrames: 10,
          entranceEasing: 'cubic-out',
          exit: 'fade',
          exitDurationFrames: 12,
          exitEasing: 'linear',
        },
      },
      {
        id: 'cue-b',
        targetIds: ['sub-b'],
        startUs: 2_500_000,
        endUs: 4_000_000,
        textMode: 'selected-variant',
      },
    ],
  }];

  const exported = createStudioProjectExport(project, 'original-from-translation', {
    title: 'Original Studio',
    width: 1920,
    height: 1080,
    fps: 60,
  });

  assert.equal(exported.totalCueCount, 1);
  assert.equal(exported.exportedCueCount, 1);
  assert.equal(exported.omittedCueCount, 0);

  const doc = JSON.parse(exported.contents);
  assert.equal(doc.tracks.length, 1);
  assert.equal(doc.tracks[0].items.length, 1);
  const item = doc.tracks[0].items[0];
  assert.equal(item.content, 'First original');
  assert.equal(item.start_frame, 60);
  assert.equal(item.duration_frames, 300);
  assert.equal(item.zyyk_effects.length, 1);
  assert.equal(item.zyyk_effects[0].parameters.entrance, 'from-bottom');
  assert.equal(item.zyyk_effects[0].parameters.entrance_duration_frames, 10);
  assert.equal(item.zyyk_effects[0].parameters.exit, 'to-top');
  assert.equal(item.zyyk_effects[0].parameters.exit_duration_frames, 18);
});
