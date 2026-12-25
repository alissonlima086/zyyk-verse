import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyProject, createVariant, parseLyricsLocally } from '../src/lib/domain/lyrics.ts';
import {
  applyLuaAnimationPatches,
  buildCueAnimationEventContext,
  createDefaultAppSettings,
  normalizeAppSettings,
} from '../src/lib/domain/pluginPatches.ts';

test('normaliza configurações da aplicação com fallback seguro', () => {
  assert.deepEqual(createDefaultAppSettings(), { studioIntegrationEnabled: false });
  assert.deepEqual(normalizeAppSettings(null), { studioIntegrationEnabled: false });
  assert.deepEqual(normalizeAppSettings({ studioIntegrationEnabled: true }), { studioIntegrationEnabled: true });
});

test('constrói contexto ordenado de evento Lua e aplica apenas patches válidos que alteram estado', () => {
  const project = createEmptyProject('Lua Test');
  const parsed = parseLyricsLocally('First\nSecond');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;

  const v1 = createVariant('Primeiro');
  const v2 = createVariant('Segundo');
  project.translations[0].variants = [v1];
  project.translations[0].selectedVariantId = v1.id;
  project.translations[1].variants = [v2];
  project.translations[1].selectedVariantId = v2.id;

  project.syncTracks = [{
    id: 'tr',
    role: 'translation',
    cues: [
      {
        id: 'cue-later',
        targetIds: [project.translations[1].id],
        startUs: 2_000_000,
        endUs: 3_000_000,
        textMode: 'selected-variant',
      },
      {
        id: 'cue-first',
        targetIds: [project.translations[0].id],
        startUs: 500_000,
        endUs: 1_500_000,
        textMode: 'selected-variant',
        animation: {
          entrance: 'pop',
          entranceDurationFrames: 12,
          entranceEasing: 'cubic-out',
          exit: 'fade',
          exitDurationFrames: 12,
          exitEasing: 'linear',
        },
      },
    ],
  }];

  const ctx = buildCueAnimationEventContext(project, 'translation', 'cue-first');
  assert.ok(ctx);
  assert.equal(ctx.cue.id, 'cue-first');
  assert.equal(ctx.cueIndex, 0);
  assert.equal(ctx.totalCues, 2);
  assert.equal(ctx.previousCue, null);
  assert.equal(ctx.nextCue?.id, 'cue-later');
  assert.equal(ctx.nextCue?.text, 'Segundo');
  assert.equal(ctx.nextCue?.animation, null);

  assert.equal(buildCueAnimationEventContext(project, 'translation', 'missing'), null);
  assert.equal(buildCueAnimationEventContext(project, 'source', 'cue-first'), null);

  const result = applyLuaAnimationPatches(project, 'translation', [
    // Alvo nomeado 'nextCue' resolve para cue-later (materializa defaults e altera)
    { target: 'nextCue', field: 'entrance', value: 'from-bottom' },
    // Alvo por ID explícito no mesmo cue
    { target: 'cue-later', field: 'entranceDurationFrames', value: 24 },
    // No-op em 'cue' (cue-first já é pop) -> não deve contar
    { target: 'cue', field: 'entrance', value: 'pop' },
    // Inválidos -> ignorados
    { target: 'previousCue', field: 'entrance', value: 'fade' },
    { target: 'missing-cue', field: 'entrance', value: 'fade' },
    { target: 'cue-first', field: 'entrance', value: 'invalid-value' },
    { target: 'cue-first', field: 'entranceDurationFrames', value: 0 },
    { target: 'cue-first', field: 'exitDurationFrames', value: 999 },
    { target: 'cue-first', field: 'exitDurationFrames', value: 12.5 },
    { target: 'cue-first', field: 'entranceEasing', value: 'linear' },
    { target: 'cue-first', field: 'unknownField', value: 'fade' },
  ], ctx);

  assert.equal(result.appliedCount, 1);
  assert.deepEqual(result.touchedCueIds, ['cue-later']);

  const laterCue = project.syncTracks[0].cues.find((cue) => cue.id === 'cue-later');
  assert.deepEqual(laterCue?.animation, {
    entrance: 'from-bottom',
    entranceDurationFrames: 24,
    entranceEasing: 'cubic-out',
    exit: 'none',
    exitDurationFrames: 12,
    exitEasing: 'cubic-in',
  });
});
