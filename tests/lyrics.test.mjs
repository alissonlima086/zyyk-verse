import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  cloneProject,
  createEmptyProject,
  createVariant,
  findDivergentDuplicateUnits,
  parseLyricsLocally,
  propagateTranslationToDuplicates,
  selectedVariant,
  syncExactDuplicateTranslations,
} from '../src/lib/domain/lyrics.ts';
import {
  activeTranslationSublineIndex,
  cueNeighborLimits,
  cueContextAtTime,
  createSubtitleExport,
  derivedOriginalCuesFromTranslation,
  formatClock,
  MIN_CUE_GAP_US,
  moveCueWithinNeighbors,
  projectToSrt,
  snapTimelineMicroseconds,
} from '../src/lib/domain/sync.ts';
import { insertVaultEntry, moveVaultEntryInTree, removeVaultEntry, renameVaultEntryInTree, vaultCreatePlacement } from '../src/lib/domain/vault.ts';
import {
  createHistoryEntry,
  MAX_HISTORY_ENTRIES,
  restoreHistoryEntry,
  sameProjectContent,
  trimHistory,
} from '../src/lib/domain/history.ts';

test('mantém o contrato v1 compartilhado com o backend Rust', () => {
  const project = JSON.parse(readFileSync(new URL('./fixtures/project-v1.json', import.meta.url), 'utf8'));
  assert.equal(project.format, 'zyyk-verse-project');
  assert.equal(project.version, 1);
  assert.equal(project.sourceSegments[0].id, project.alignmentGroups[0].sourceSegmentIds[0]);
  assert.equal(project.translations[0].id, project.alignmentGroups[0].translationUnitIds[0]);
});

test('separa texto colado por linha e cria traduções vazias', () => {
  const parsed = parseLyricsLocally('First line\nSecond line');
  assert.equal(parsed.lineCount, 2);
  assert.equal(parsed.translations.length, 2);
  assert.equal(parsed.alignmentGroups.length, 2);
  assert.equal(parsed.translations[0].variants.length, 0);
});

test('normaliza CRLF, BOM e linhas em branco consecutivas', () => {
  const parsed = parseLyricsLocally('\uFEFFFirst\r\n\r\n\r\nSecond');
  assert.equal(parsed.lineCount, 2);
  assert.equal(parsed.sectionCount, 1);
  assert.equal(parsed.sourceSegments[1].kind, 'section');
});

test('reconhece cabeçalhos explícitos sem transformá-los em versos', () => {
  const parsed = parseLyricsLocally('[Verse 1]\nLine\n[Chorus]\nOther');
  assert.equal(parsed.lineCount, 2);
  assert.equal(parsed.sectionCount, 2);
  assert.equal(parsed.sourceSegments[0].label, 'Verse 1');
  assert.equal(parsed.sourceSegments[2].label, 'Chorus');
});

test('mantém traduções de originais idênticos sincronizadas após apagar e substituir', () => {
  const project = createEmptyProject('Repeated lines');
  const parsed = parseLyricsLocally('Same line\nDifferent line\nSame line');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;
  const source = project.translations[0];
  const repeated = project.translations[2];
  const sourceVariant = createVariant('Primeira tradução');
  source.variants = [sourceVariant];
  source.selectedVariantId = sourceVariant.id;

  syncExactDuplicateTranslations(project, source.id);
  assert.equal(selectedVariant(repeated)?.text, 'Primeira tradução');

  sourceVariant.text = '';
  syncExactDuplicateTranslations(project, source.id);
  assert.equal(selectedVariant(repeated)?.text, '');

  sourceVariant.text = 'Tradução substituta';
  syncExactDuplicateTranslations(project, source.id);
  assert.equal(selectedVariant(repeated)?.text, 'Tradução substituta');
});

test('cria snapshot de projeto mesmo quando o estado é um Proxy reativo', () => {
  const project = createEmptyProject('Proxy test');
  const reactiveProject = new Proxy(project, {});

  const snapshot = cloneProject(reactiveProject);

  assert.deepEqual(snapshot, project);
  assert.notEqual(snapshot, reactiveProject);
  assert.notEqual(snapshot.metadata, project.metadata);
});

test('restaura conteúdo sem regredir revisão ou áudio gerenciado', () => {
  const before = createEmptyProject('Antes');
  before.revision = 2;
  before.audio = { relativePath: 'assets/old.mp3', originalName: 'old.mp3', managed: true };
  const entry = createHistoryEntry(before, 'group-1', 'edição do título');
  const current = cloneProject(before);
  current.revision = 7;
  current.audio = { relativePath: 'assets/current.wav', originalName: 'current.wav', managed: true };
  const restored = restoreHistoryEntry(entry, current);

  assert.equal(restored.project.metadata.title, 'Antes');
  assert.equal(restored.project.revision, 7);
  assert.deepEqual(restored.project.audio, current.audio);
  assert.equal(restored.selectedGroupId, 'group-1');
});

test('ignora metadados transitórios ao detectar uma edição vazia', () => {
  const left = createEmptyProject('Mesmo conteúdo');
  const right = cloneProject(left);
  right.revision = 12;
  right.metadata.updatedAt = new Date(Date.now() + 10_000).toISOString();

  assert.equal(sameProjectContent(left, right), true);
  right.metadata.title = 'Conteúdo alterado';
  assert.equal(sameProjectContent(left, right), false);
});

test('limita o histórico sem remover o estado mais recente', () => {
  const entries = [];
  for (let index = 0; index < MAX_HISTORY_ENTRIES + 5; index += 1) {
    entries.push(createHistoryEntry(createEmptyProject(`Projeto ${index}`), null, `ação ${index}`));
  }
  trimHistory(entries);

  assert.equal(entries.length, MAX_HISTORY_ENTRIES);
  assert.equal(entries.at(-1).project.metadata.title, `Projeto ${MAX_HISTORY_ENTRIES + 4}`);
});

test('exporta a trilha traduzida como SRT ordenado e em milissegundos', () => {
  const project = createEmptyProject('Timed song');
  const parsed = parseLyricsLocally('First\nSecond');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;
  for (const [index, unit] of project.translations.entries()) {
    const variant = createVariant(index === 0 ? 'Primeira' : 'Segunda');
    unit.variants = [variant];
    unit.selectedVariantId = variant.id;
  }
  project.syncTracks = [{
    id: 'track',
    role: 'translation',
    cues: [
      { id: 'later', targetIds: [project.translations[1].id], startUs: 2_000_000, endUs: 3_250_000, textMode: 'selected-variant' },
      { id: 'first', targetIds: [project.translations[0].id], startUs: 125_000, endUs: 1_500_000, textMode: 'selected-variant' },
    ],
  }];

  assert.equal(projectToSrt(project, 'translation'), '1\n00:00:00,125 --> 00:00:01,500\nPrimeira\n\n2\n00:00:02,000 --> 00:00:03,250\nSegunda\n');
  assert.equal(formatClock(65.432, true), '01:05.432');
});

test('exporta sublinhas da mesma tradução como cues independentes', () => {
  const project = createEmptyProject('Split translation');
  const parsed = parseLyricsLocally('Hello, I am a low battery girl');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;
  const unit = project.translations[0];
  const variant = createVariant('Olá\nEu sou\nUma garota com 1% de bateria\n(Hm-hm)');
  unit.variants = [variant];
  unit.selectedVariantId = variant.id;
  unit.lineIds = ['line-1', 'line-2', 'line-3', 'line-4'];
  project.syncTracks = [{
    id: 'track',
    role: 'translation',
    cues: unit.lineIds.map((id, index) => ({
      id: `cue-${index}`,
      targetIds: [id],
      startUs: index * 1_000_000,
      endUs: (index + 1) * 1_000_000,
      textMode: 'selected-variant',
    })),
  }];

  assert.equal(projectToSrt(project, 'translation'), '1\n00:00:00,000 --> 00:00:01,000\nOlá\n\n2\n00:00:01,000 --> 00:00:02,000\nEu sou\n\n3\n00:00:02,000 --> 00:00:03,000\nUma garota com 1% de bateria\n\n4\n00:00:03,000 --> 00:00:04,000\n(Hm-hm)\n');
});

test('exporta somente cues traduzidos e informa quantos foram omitidos', () => {
  const project = createEmptyProject('Incomplete');
  const parsed = parseLyricsLocally('Translated line\nMissing line');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;
  const variant = createVariant('Linha traduzida');
  project.translations[0].variants = [variant];
  project.translations[0].selectedVariantId = variant.id;
  project.syncTracks = [{
    id: 'track',
    role: 'translation',
    cues: [
      { id: 'translated', targetIds: [project.translations[0].id], startUs: 0, endUs: 1_000_000, textMode: 'selected-variant' },
      { id: 'missing', targetIds: [project.translations[1].id], startUs: 1_000_000, endUs: 2_000_000, textMode: 'selected-variant' },
    ],
  }];

  const result = createSubtitleExport(project, 'translation', 'srt');
  assert.equal(result.contents, '1\n00:00:00,000 --> 00:00:01,000\nLinha traduzida\n');
  assert.equal(result.totalCueCount, 2);
  assert.equal(result.exportedCueCount, 1);
  assert.equal(result.omittedCueCount, 1);
});

test('exporta WebVTT com cabeçalho e separador decimal correto', () => {
  const project = createEmptyProject('WebVTT');
  const parsed = parseLyricsLocally('Line');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;
  const variant = createVariant('Texto');
  project.translations[0].variants = [variant];
  project.translations[0].selectedVariantId = variant.id;
  project.syncTracks = [{
    id: 'track',
    role: 'translation',
    cues: [{ id: 'cue', targetIds: [project.translations[0].id], startUs: 125_000, endUs: 1_500_000, textMode: 'selected-variant' }],
  }];

  assert.equal(createSubtitleExport(project, 'translation', 'vtt').contents, 'WEBVTT\n\n00:00:00.125 --> 00:00:01.500\nTexto\n');
});

test('exporta LRC com metadados e timestamp em centésimos', () => {
  const project = createEmptyProject('Canção ] teste');
  project.metadata.artist = 'Artista';
  project.metadata.album = 'Álbum';
  const parsed = parseLyricsLocally('Line');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;
  const variant = createVariant('Primeira\nSegunda');
  project.translations[0].variants = [variant];
  project.translations[0].selectedVariantId = variant.id;
  project.syncTracks = [{
    id: 'track',
    role: 'translation',
    cues: [{ id: 'cue', targetIds: [project.translations[0].id], startUs: 65_430_000, endUs: 66_500_000, textMode: 'selected-variant' }],
  }];

  assert.equal(
    createSubtitleExport(project, 'translation', 'lrc').contents,
    '[ti:Canção ) teste]\n[ar:Artista]\n[al:Álbum]\n[by:ZYYK Verse]\n\n[01:05.43]Primeira / Segunda\n',
  );
});

test('quantiza a timeline por frame quando não há alvo magnético próximo', () => {
  const result = snapTimelineMicroseconds(1_051_000, 10_000_000, 1_000, 30, [2_000_000]);
  assert.equal(result.microseconds, 1_066_667);
  assert.equal(result.magneticTargetUs, null);
});

test('prioriza um limite magnético dentro da distância visual configurada', () => {
  const result = snapTimelineMicroseconds(1_955_000, 10_000_000, 1_000, 30, [2_000_000]);
  assert.equal(result.microseconds, 2_000_000);
  assert.equal(result.magneticTargetUs, 2_000_000);
});

test('impede sobreposição e mantém um milissegundo entre cues vizinhos', () => {
  const previous = { id: 'previous', targetIds: [], startUs: 0, endUs: 1_000_000, textMode: 'source' };
  const moving = { id: 'moving', targetIds: [], startUs: 2_000_000, endUs: 3_000_000, textMode: 'source' };
  const next = { id: 'next', targetIds: [], startUs: 4_000_000, endUs: 5_000_000, textMode: 'source' };
  const cues = [previous, moving, next];

  assert.deepEqual(cueNeighborLimits(cues, moving, 6_000_000), {
    minimumStartUs: previous.endUs + MIN_CUE_GAP_US,
    maximumEndUs: next.startUs - MIN_CUE_GAP_US,
  });
  assert.deepEqual(moveCueWithinNeighbors(cues, moving, 900_000, 6_000_000), {
    startUs: 1_001_000,
    endUs: 2_001_000,
  });
  assert.deepEqual(moveCueWithinNeighbors(cues, moving, 3_500_000, 6_000_000), {
    startUs: 2_999_000,
    endUs: 3_999_000,
  });
});

test('localiza cue atual e anterior sem reordenar a trilha a cada atualização', () => {
  const cues = [
    { id: 'one', targetIds: [], startUs: 0, endUs: 1_000_000, textMode: 'source' },
    { id: 'two', targetIds: [], startUs: 2_000_000, endUs: 3_000_000, textMode: 'source' },
  ];
  assert.equal(cueContextAtTime(cues, 0.5).current?.id, 'one');
  assert.equal(cueContextAtTime(cues, 1.5).previous?.id, 'one');
  assert.equal(cueContextAtTime(cues, 2.5).current?.id, 'two');
});

test('atualiza a árvore da vault incrementalmente em criação, movimento, renomeação e remoção', () => {
  const project = { name: 'Song', path: '/vault/Song.zyykverse', kind: 'project', children: [] };
  let entries = insertVaultEntry([], '/vault', null, project);
  const folder = { name: 'Album', path: '/vault/Album', kind: 'folder', children: [] };
  entries = insertVaultEntry(entries, '/vault', null, folder);
  entries = moveVaultEntryInTree(entries, '/vault', project.path, folder.path, '/vault/Album/Song.zyykverse');
  assert.equal(entries[0].children[0].path, '/vault/Album/Song.zyykverse');
  entries = renameVaultEntryInTree(entries, folder.path, '/vault/Archive', 'Archive');
  assert.equal(entries[0].name, 'Archive');
  assert.equal(entries[0].children[0].path, '/vault/Archive/Song.zyykverse');
  entries = removeVaultEntry(entries, '/vault/Archive');
  assert.deepEqual(entries, []);
});

test('posiciona a criação inline no fim da pasta selecionada', () => {
  const album = { name: 'Album', path: '/vault/Album', kind: 'folder', children: [] };
  const song = { name: 'Song', path: '/vault/Album/Song.zyykverse', kind: 'project', children: [] };
  const other = { name: 'Other', path: '/vault/Other.zyykverse', kind: 'project', children: [] };
  const flat = [
    { entry: album, depth: 0 },
    { entry: song, depth: 1 },
    { entry: other, depth: 0 },
  ];

  assert.deepEqual(vaultCreatePlacement(flat, album.path), { index: 2, depth: 1 });
  assert.deepEqual(vaultCreatePlacement(flat, null), { index: 3, depth: 0 });
});

test('preserva repetições já concluídas na sincronização automática e lista divergentes', () => {
  const project = createEmptyProject('Completed duplicates');
  const parsed = parseLyricsLocally('  Same line  \nDifferent line\nSame line\nSame line');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;

  const source = project.translations[0];
  const pendingDuplicate = project.translations[2];
  const completedDuplicate = project.translations[3];

  const sourceVariant = createVariant('Versão inicial');
  source.variants = [sourceVariant];
  source.selectedVariantId = sourceVariant.id;
  source.status = 'completed';

  const completedVariant = createVariant('Versão já revisada');
  completedDuplicate.variants = [completedVariant];
  completedDuplicate.selectedVariantId = completedVariant.id;
  completedDuplicate.status = 'completed';

  const updatedAuto = syncExactDuplicateTranslations(project, source.id);
  assert.deepEqual(updatedAuto.map((unit) => unit.id), [pendingDuplicate.id]);
  assert.equal(selectedVariant(pendingDuplicate)?.text, 'Versão inicial');
  assert.equal(pendingDuplicate.status, 'completed');
  assert.equal(selectedVariant(completedDuplicate)?.text, 'Versão já revisada');

  const divergent = findDivergentDuplicateUnits(project, source.id);
  assert.deepEqual(divergent.map((unit) => unit.id), [completedDuplicate.id]);
});

test('propaga explicitamente tradução e consistência de lineIds para duplicados incluindo concluídos', () => {
  const project = createEmptyProject('Explicit propagation');
  const parsed = parseLyricsLocally('Chorus line\nChorus line\nChorus line');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;

  const [source, completedExpand, completedShrink] = project.translations;
  const sourceVariant = createVariant('Primeira linha\nSegunda linha');
  source.variants = [sourceVariant];
  source.selectedVariantId = sourceVariant.id;
  source.lineIds = ['src-1', 'src-2'];
  source.status = 'completed';

  const expandVariant = createVariant('Antiga única');
  completedExpand.variants = [expandVariant];
  completedExpand.selectedVariantId = expandVariant.id;
  completedExpand.lineIds = ['exp-1'];
  completedExpand.status = 'completed';

  const shrinkVariant = createVariant('Um\nDois\nTrês');
  completedShrink.variants = [shrinkVariant];
  completedShrink.selectedVariantId = shrinkVariant.id;
  completedShrink.lineIds = ['shr-1', 'shr-2', 'shr-3'];
  completedShrink.status = 'completed';

  const preservedAnimation = {
    entrance: 'pop',
    entranceDurationFrames: 15,
    entranceEasing: 'cubic-out',
    exit: 'fade',
    exitDurationFrames: 10,
    exitEasing: 'linear',
  };

  project.syncTracks = [{
    id: 'track-tr',
    role: 'translation',
    cues: [
      { id: 'legacy-exp', targetIds: [completedExpand.id], startUs: 0, endUs: 1_000_000, textMode: 'selected-variant', animation: { ...preservedAnimation } },
      { id: 'cue-shr-1', targetIds: ['shr-1'], startUs: 1_000_000, endUs: 2_000_000, textMode: 'selected-variant', animation: { ...preservedAnimation } },
      { id: 'cue-shr-3', targetIds: ['shr-3'], startUs: 2_000_000, endUs: 3_000_000, textMode: 'selected-variant' },
    ],
  }];

  const updatedCount = propagateTranslationToDuplicates(project, source.id);
  assert.equal(updatedCount, 2);
  assert.equal(selectedVariant(completedExpand)?.text, 'Primeira linha\nSegunda linha');
  assert.equal(completedExpand.lineIds.length, 2);
  const migratedExpCue = project.syncTracks[0].cues.find((cue) => cue.id === 'legacy-exp');
  assert.deepEqual(migratedExpCue?.targetIds, ['exp-1']);
  assert.deepEqual(migratedExpCue?.animation, preservedAnimation);

  assert.equal(selectedVariant(completedShrink)?.text, 'Primeira linha\nSegunda linha');
  assert.deepEqual(completedShrink.lineIds, ['shr-1', 'shr-2']);
  assert.equal(project.syncTracks[0].cues.some((cue) => cue.id === 'cue-shr-3'), false);
  assert.deepEqual(project.syncTracks[0].cues.find((cue) => cue.id === 'cue-shr-1')?.animation, preservedAnimation);

  assert.equal(findDivergentDuplicateUnits(project, source.id).length, 0);
  assert.equal(propagateTranslationToDuplicates(project, source.id), 0);
});

test('calcula a sublinha ativa por cue dedicado e por interpolação proporcional em bloco', () => {
  const project = createEmptyProject('Subline highlight');
  const parsed = parseLyricsLocally('First verse\nOther verse');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;

  const group = project.alignmentGroups[0];
  const otherGroup = project.alignmentGroups[1];
  const unit = project.translations[0];
  const variant = createVariant('abcd\nefghij');
  unit.variants = [variant];
  unit.selectedVariantId = variant.id;
  unit.lineIds = ['sub-1', 'sub-2'];

  const subCue0 = { id: 'c0', targetIds: ['sub-1'], startUs: 0, endUs: 4_000_000, textMode: 'selected-variant' };
  const subCue1 = { id: 'c1', targetIds: ['sub-2'], startUs: 4_000_000, endUs: 10_000_000, textMode: 'selected-variant' };
  assert.equal(activeTranslationSublineIndex(group, unit, subCue0, 2.5, [subCue0, subCue1]), 0);
  assert.equal(activeTranslationSublineIndex(group, unit, subCue1, 6.0, [subCue0, subCue1]), 1);
  assert.equal(activeTranslationSublineIndex(otherGroup, project.translations[1], subCue1, 6.0), null);
  assert.equal(activeTranslationSublineIndex(group, unit, null, 2.0), null);

  // Bloco compartilhado (apenas a primeira sublinha ou a unidade possui cue): pesos 4 e 6 sobre [0, 10s]
  const sharedFirstLineCue = { id: 'shared-1', targetIds: ['sub-1'], startUs: 0, endUs: 10_000_000, textMode: 'selected-variant' };
  assert.equal(activeTranslationSublineIndex(group, unit, sharedFirstLineCue, 0, [sharedFirstLineCue]), 0);
  assert.equal(activeTranslationSublineIndex(group, unit, sharedFirstLineCue, 3.999, [sharedFirstLineCue]), 0);
  assert.equal(activeTranslationSublineIndex(group, unit, sharedFirstLineCue, 4.0, [sharedFirstLineCue]), 1);
  assert.equal(activeTranslationSublineIndex(group, unit, sharedFirstLineCue, 10.0, [sharedFirstLineCue]), 1);

  const sharedUnitCue = { id: 'shared-unit', targetIds: [unit.id], startUs: 10_000_000, endUs: 20_000_000, textMode: 'selected-variant' };
  assert.equal(activeTranslationSublineIndex(group, unit, sharedUnitCue, 13.9), 0);
  assert.equal(activeTranslationSublineIndex(group, unit, sharedUnitCue, 14.0), 1);
  assert.equal(activeTranslationSublineIndex(group, unit, sharedUnitCue, 25.0), 1);
});

test('deriva cues da letra original usando início da primeira tradução e fim da última, e exporta em SRT, VTT e LRC', () => {
  const project = createEmptyProject('Original Export');
  const parsed = parseLyricsLocally('[Verse]\nSingle line\nSplit original line\nUnsynced line');
  project.sourceSegments = parsed.sourceSegments;
  project.translations = parsed.translations;
  project.alignmentGroups = parsed.alignmentGroups;

  const [singleUnit, splitUnit] = project.translations;
  const vSingle = createVariant('Linha única');
  singleUnit.variants = [vSingle];
  singleUnit.selectedVariantId = vSingle.id;

  const vSplit = createVariant('Parte 1\nParte 2\nParte 3');
  splitUnit.variants = [vSplit];
  splitUnit.selectedVariantId = vSplit.id;
  splitUnit.lineIds = ['sp-1', 'sp-2', 'sp-3'];

  // Cues propositalmente fora de ordem para validar min(startUs) e max(endUs)
  project.syncTracks = [{
    id: 'tr',
    role: 'translation',
    cues: [
      { id: 'c-sp-3', targetIds: ['sp-3'], startUs: 5_000_000, endUs: 7_250_000, textMode: 'selected-variant' },
      { id: 'c-single', targetIds: [singleUnit.id], startUs: 1_000_000, endUs: 2_500_000, textMode: 'selected-variant' },
      { id: 'c-sp-1', targetIds: ['sp-1'], startUs: 3_000_000, endUs: 4_000_000, textMode: 'selected-variant' },
      { id: 'c-sp-2', targetIds: ['sp-2'], startUs: 4_000_000, endUs: 5_000_000, textMode: 'selected-variant' },
    ],
  }];

  const derived = derivedOriginalCuesFromTranslation(project);
  assert.equal(derived.length, 2);
  assert.equal(derived[0].startUs, 1_000_000);
  assert.equal(derived[0].endUs, 2_500_000);
  assert.equal(derived[1].startUs, 3_000_000);
  assert.equal(derived[1].endUs, 7_250_000);

  const srt = createSubtitleExport(project, 'original-from-translation', 'srt');
  assert.equal(srt.exportedCueCount, 2);
  assert.equal(srt.omittedCueCount, 0);
  assert.equal(
    srt.contents,
    '1\n00:00:01,000 --> 00:00:02,500\nSingle line\n\n2\n00:00:03,000 --> 00:00:07,250\nSplit original line\n',
  );

  const vtt = createSubtitleExport(project, 'original-from-translation', 'vtt');
  assert.equal(
    vtt.contents,
    'WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nSingle line\n\n00:00:03.000 --> 00:00:07.250\nSplit original line\n',
  );

  const lrc = createSubtitleExport(project, 'original-from-translation', 'lrc');
  assert.equal(
    lrc.contents,
    '[ti:Original Export]\n[by:ZYYK Verse]\n\n[00:01.00]Single line\n[00:03.00]Split original line\n',
  );
});
