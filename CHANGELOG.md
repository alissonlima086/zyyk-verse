# Changelog

All notable changes to ZYYK Verse are documented in this file.
Todas as mudanças relevantes do ZYYK Verse são registradas neste arquivo.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project adheres to [Semantic Versioning](https://semver.org/).
O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/),
e o projeto adota [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [Unreleased] — Não lançado

## [0.1.9] - 2026-12-25

### English

#### Added

- Batch action "Apply plugins to current project" in `Settings > Plugins`,
  applying enabled Lua plugins across all project cues with a single undo step
  and toast feedback.

#### Changed

- Removed redundant per-subline Lua plugin trigger buttons and the Details panel
  "Run plugins" button in favor of automatic dispatch and batch project apply.
- Rebalanced the Original and Translation columns so Original stays narrower,
  left-aligned, and full-width within its textarea.
- Streamlined translation subline rows by disambiguating timing removal
  (`timer_off`) and subline deletion (`delete`) on hover/focus, hiding empty
  `Anim.` badges, copy buttons, fixed `+` controls, and inactive status buttons
  at rest, with consistent `:focus-visible` outlines.
- Streamlined the Details panel by removing the redundant Original section,
  compactly sizing `Notes` to 3 rows, and placing `Clear animation` and
  `Clear all` side by side.

#### Fixed

- Automatic Lua plugin dispatch now also triggers on `entranceDurationFrames`
  and `exitDurationFrames` edits.

### Português

#### Adicionado

- Ação em lote "Aplicar plugins ao projeto atual" em `Configurações > Plugins`,
  aplicando os plugins Lua ativos em todos os cues do projeto com um único
  passo de desfazer e feedback via toast.

#### Alterado

- Removidos os botões redundantes de disparo de plugins Lua por sublinha e o
  botão "Executar plugins" no painel Detalhes, priorizando o disparo automático
  e a aplicação em lote no projeto.
- Reequilibradas as colunas Original e Tradução, deixando Original mais
  estreita, alinhada à esquerda e com textarea em largura total.
- Enxugadas as sublinhas de Tradução com desambiguação entre remoção de timing
  (`timer_off`) e remoção de sublinha (`delete`) no hover/focus, ocultação em
  repouso de `Anim.` vazio, botão de cópia, `+` fixo e botões de status
  inativos, mantendo `:focus-visible` consistente.
- Enxugado o painel Detalhes com remoção da seção Original redundante, campo
  `Notas` em 3 linhas e botões `Limpar animação` e `Limpar tudo` lado a lado.

#### Corrigido

- O disparo automático de plugins Lua agora também ocorre em alterações de
  `entranceDurationFrames` e `exitDurationFrames`.

## [0.1.8] - 2026-12-24

### English

#### Added

- Settings modal in the topbar (`Integrations` and `Lua Plugins` tabs), stored
  outside `.zyykverse` projects in the user config directory.
- Opt-in ZYYK Studio integration toggle enabling per-subline `in`/`out` block
  animations (`zyyk.block-animation@1`) with inline subline pills, clear
  actions (single subline or entire project with inline confirmation), and
  optional project-level `studioExportDefaults`.
- ZYYK Studio `.lve.json` subtitle-only project exporter (format v2, aspect
  ratio/resolution presets, FPS `24`/`30`/`60`, overlap prevention with
  automatic `TEXT 2+` track spill, no audio tracks).
- Option in the export modal to export the original lyrics with timing derived
  from the translation cues (aggregating the first start time and last end time
  when split into multiple translation sublines) across SRT, VTT, LRC, and
  ZYYK Studio `.lve.json`.
- Sandboxed Lua 5.4 plugin runtime (`mlua` vendored, MIT) with memory and
  instruction limits, full plugin CRUD (create, edit, enable/disable,
  import/export `.lua`, inline delete confirmation), automatic dispatch on
  animation changes/presets, and explicit per-subline plugin execution trigger.

### Português

#### Adicionado

- Modal de Configurações na topbar (abas `Integrações` e `Plugins Lua`),
  persistido fora dos projetos `.zyykverse` no diretório de configuração do
  usuário.
- Opção de ativar integração com o ZYYK Studio, habilitando animações
  `in`/`out` de bloco por sublinha (`zyyk.block-animation@1`) com indicadores
  na própria sublinha, limpeza segura (sublinha atual ou projeto inteiro com
  confirmação inline) e `studioExportDefaults` opcionais no projeto.
- Exportador de legendas no formato de projeto `.lve.json` do ZYYK Studio
  (formato v2, presets de proporção/resolução, FPS `24`/`30`/`60`, prevenção
  de sobreposição com criação automática de faixas `TEXT 2+`, sem faixas de
  áudio).
- Opção no modal de exportação para exportar a letra original usando o timer
  derivado das traduções (usando o ponto inicial da primeira sublinha e o ponto
  final da última quando dividida em múltiplos trechos) em SRT, VTT, LRC e
  ZYYK Studio `.lve.json`.
- Runtime sandboxed de plugins em Lua 5.4 (`mlua` vendored, MIT) com limites
  de memória e instruções, CRUD completo de plugins (criar, editar,
  ativar/desativar, importar/exportar `.lua`, exclusão com confirmação inline),
  disparo automático ao alterar animações/presets e botão explícito para
  executar plugins por sublinha.

## [0.1.7] - 2026-12-24

### English

#### Added

- Root Nix flake (`flake.nix`, `nix/release.json`) with native NixOS packaging
  (`packages`, `apps`, `checks`, `devShells`, and `nixosModules.default`
  exposing `programs.zyyk-verse.enable`) and automatic SRI hash updates in
  `.github/workflows/release.yml`.
- Divergent duplicate translation indicator and contextual action to propagate
  an edited verse translation to all matching verses (including already
  completed ones) in a single undoable step.
- Per-subline timeline highlight for split verses, using each subline's own
  sync cue when timed individually or proportional interpolation when sharing
  a single block cue.
- Reusable accessible UI primitives (`Icon`, `Menu`, `ModalShell`,
  `SegmentedControl`) with offline `material-symbols` icons.

#### Changed

- Redesigned the interface to align with ZYYK Studio's Neutral Studio Charcoal
  palette, ZYYK blue accent (`#4f6bff`), readable `11px+` tabular typography,
  restored focus indicators, keyboard-accessible modals/menus, and moved the
  Export action to the topbar.
- Automatic duplicate translation propagation now preserves already completed
  verses instead of overwriting them silently.
- Migrated the Nix development shell from `.nix/flake.nix` to the root
  `flake.nix` and updated `scripts/release.sh` accordingly.

### Português

#### Adicionado

- Flake Nix na raiz (`flake.nix`, `nix/release.json`) com empacotamento nativo
  para NixOS (`packages`, `apps`, `checks`, `devShells` e
  `nixosModules.default` expondo `programs.zyyk-verse.enable`) e atualização
  automática dos hashes SRI em `.github/workflows/release.yml`.
- Indicador de trechos equivalentes divergentes e botão contextual para
  propagar a tradução editada para todos os demais trechos iguais (inclusive os
  já concluídos) em uma única ação desfazível.
- Destaque temporal individual por sublinha em trechos quebrados, usando o cue
  próprio da sublinha quando sincronizada individualmente ou interpolação
  proporcional quando o bloco compartilha um único cue.
- Primitivos de interface acessíveis e reutilizáveis (`Icon`, `Menu`,
  `ModalShell`, `SegmentedControl`) com ícones `material-symbols` empacotados
  offline.

#### Alterado

- Redesign da interface alinhado à paleta Neutral Studio Charcoal do ZYYK
  Studio, acento azul ZYYK (`#4f6bff`), tipografia legível `11px+` tabular,
  indicadores de foco restaurados, modais/menus acessíveis por teclado e botão
  Exportar movido para a topbar.
- A propagação automática de traduções em trechos duplicados agora preserva
  trechos já concluídos sem sobrescrevê-los silenciosamente.
- Migrado o ambiente de desenvolvimento Nix de `.nix/flake.nix` para o
  `flake.nix` na raiz, com atualização correspondente em `scripts/release.sh`.

## [0.1.6] - 2026-10-30

### English

#### Added

- A persistent audio-volume slider in the timeline transport bar.

#### Changed

- Public GitHub Releases now contain only the two Linux AppImages and the
  Windows installer. Compliance reports and checksums remain restricted to
  the internal build-candidate artifacts.
- Release automation now waits for GitHub to register pull-request checks
  before watching them, avoiding a false failure immediately after PR creation.

#### Fixed

- Packaged AppImages now include the GStreamer `deinterleave` element required
  by WebKit to decode both original audio and the native WAV fallback.
- Moving an individual project between vault folders now moves its managed
  audio assets atomically and reloads audio when the project is open.

### Português

#### Adicionado

- Controle persistente de volume do áudio na barra de transporte da timeline.

#### Alterado

- As releases públicas do GitHub agora contêm somente os dois AppImages Linux
  e o instalador Windows. Relatórios de conformidade e checksums permanecem
  restritos aos artefatos internos dos candidatos de build.
- A automação de release agora aguarda o GitHub registrar os checks do pull
  request antes de acompanhá-los, evitando uma falha falsa logo após criar o PR.

#### Corrigido

- AppImages empacotados agora incluem o elemento `deinterleave` do GStreamer,
  exigido pelo WebKit para decodificar tanto o áudio original quanto o fallback
  WAV nativo.
- Mover um projeto individual entre pastas da vault agora move atomicamente
  seus recursos de áudio gerenciados e recarrega o áudio se o projeto estiver
  aberto.

## [0.1.5] - 2026-10-30

### English

#### Added

- Guarded release automation for version selection, bilingual changelog
  promotion, manifest updates, validation, commit, pull request, merge,
  multi-architecture build, tag, and GitHub release publication.
- Resume and dry-run modes for safely recovering interrupted releases and
  previewing the next version without changing the repository.
- An unsigned Windows x64 NSIS preview workflow to validate the native MSVC
  build and produce a short-lived test installer on pull requests.
- Windows x64 release candidates with SPDX SBOM, third-party notices,
  corresponding copyleft sources, SHA-256 checksums, and immutable promotion
  alongside both Linux architectures.
- A native Windows persistence test that verifies a locked destination never
  corrupts the saved project or leaves a temporary file behind.

#### Changed

- Interface copy is fully inventoried in the Portuguese and English catalogs,
  including dialog labels, filenames, examples, fallbacks, and user-facing
  error states. Automated checks now reject untranslated visible text.
- The initial public Windows installer is intentionally unsigned to keep the
  project cost-free. Releases identify this state explicitly and document the
  expected SmartScreen warning and checksum verification.
- This first Windows release has passed the native CI build and automated
  tests but has not yet been exercised on a physical Windows installation.
  Compatibility feedback is welcome through the project issue tracker.

### Português

#### Adicionado

- Automação protegida de lançamento para seleção de versão, promoção do
  changelog bilíngue, atualização dos manifestos, validação, commit, pull
  request, merge, build multi-arquitetura, tag e publicação da release no
  GitHub.
- Modos de retomada e simulação para recuperar lançamentos interrompidos com
  segurança e visualizar a próxima versão sem alterar o repositório.
- Workflow de preview NSIS Windows x64 sem assinatura para validar o build
  MSVC nativo e produzir um instalador de teste temporário nos pull requests.
- Candidatos de release Windows x64 com SBOM SPDX, avisos de terceiros, fontes
  copyleft correspondentes, checksums SHA-256 e promoção imutável junto das
  duas arquiteturas Linux.
- Teste nativo Windows de persistência que confirma que um destino bloqueado
  não corrompe o projeto salvo nem deixa arquivo temporário abandonado.

#### Alterado

- Os textos da interface foram completamente inventariados nos catálogos em
  português e inglês, incluindo diálogos, nomes de arquivo, exemplos,
  fallbacks e estados de erro visíveis. Verificações automáticas passam a
  recusar textos visíveis sem tradução.
- O primeiro instalador Windows público será intencionalmente não assinado
  para manter o projeto sem custos. As releases identificam esse estado e
  documentam o alerta esperado do SmartScreen e a verificação do checksum.
- Esta primeira release Windows passou pelo build nativo e pelos testes
  automatizados da CI, mas ainda não foi exercitada em uma instalação física
  do Windows. Relatos de compatibilidade são bem-vindos no rastreador de
  issues do projeto.

## [0.1.4] - 2026-10-29

### English

#### Added

- High-precision audio engine with in-memory decoding through the Web Audio
  API and a native WAV PCM fallback when WebKit cannot decode the original
  file.
- Tests for fast waveform extraction from the decoded buffer and for the
  native audio fallback.

#### Changed

- The waveform is generated immediately from the same buffer used for
  playback, without an artificial delay or a second decoding pass.
- The timeline playhead now uses the monotonic `AudioContext` clock, keeping
  its movement continuous and synchronized with the sound.
- Releases now attach a single consolidated copyleft source package for both
  architectures while relying on the source archives automatically provided
  by GitHub for the tagged Verse code.
- Release notes are now extracted from this changelog without automatic author
  or pull-request suffixes.

#### Fixed

- Freezes and transient `NotSupportedError` messages when seeking during
  playback.
- Playback continuing while the timeline playhead remained stopped.
- Inconsistent resume behavior after dragging the playhead, pausing, or
  setting in and out points.

### Português

#### Adicionado

- Motor de áudio de alta precisão, com decodificação em memória pela Web Audio
  API e fallback nativo para WAV PCM quando o WebKit não reconhece o arquivo
  original.
- Testes para extração rápida da waveform a partir do buffer decodificado e
  para o fallback nativo de áudio.

#### Alterado

- A waveform passa a ser gerada imediatamente a partir do mesmo buffer usado
  na reprodução, sem espera artificial nem uma segunda decodificação.
- A agulha da timeline passa a usar o relógio monotônico do `AudioContext`,
  mantendo o movimento contínuo e sincronizado com o som.
- Releases passam a anexar um único pacote consolidado de fontes copyleft para
  as duas arquiteturas, aproveitando os arquivos de código-fonte da tag que o
  próprio GitHub disponibiliza.
- Notas das releases passam a ser extraídas deste changelog, sem sufixos
  automáticos de autoria ou número do pull request.

#### Corrigido

- Travamentos e erros transitórios `NotSupportedError` ao buscar outra posição
  enquanto o áudio estava reproduzindo.
- Reprodução que continuava sem que a agulha acompanhasse a posição do áudio.
- Retomada inconsistente depois de arrastar a agulha, pausar ou marcar pontos
  de entrada e saída.

## [0.1.3] - 2026-10-29

### English

#### Added

- Linux ARM64 distribution alongside the x86_64 artifact.
- Empty-project creation with line-by-line lyrics editing, while keeping full
  lyrics import as an alternative.
- Export modal with destination selection, file preview, and SRT, WebVTT, and
  LRC format support.
- Partial project export with a warning and count of untranslated text that
  will be omitted.

#### Changed

- The new project and folder input now appears directly at the insertion
  position in the vault tree.
- The project details button was moved to the project header beside translation
  progress.
- Timeline playback and editing were optimized to reduce layout recalculations,
  repeated lookups, and per-frame reactive work.
- History comparison and duplicate-verse synchronization were optimized for
  larger projects.
- Native waveform generation can now be cancelled when playback begins or a
  newer generation supersedes it.

#### Removed

- The automatic timeline text insertion button, which did not indicate which
  verse would be added.

#### Fixed

- The vault creation menu now closes when clicking outside it.
- The button for adding the next verse remains visible in WebKit when starting
  lyrics line by line.

### Português

#### Adicionado

- Distribuição Linux ARM64 em paralelo ao artefato x86_64.
- Criação de projetos vazios com edição da letra linha por linha, mantendo a
  importação da letra completa como alternativa.
- Modal de exportação com escolha de destino, prévia do arquivo e suporte aos
  formatos SRT, WebVTT e LRC.
- Exportação parcial de projetos, com alerta e contagem dos textos ainda não
  traduzidos que serão omitidos.

#### Alterado

- Campo para criar projetos e pastas exibido diretamente na posição da árvore
  da vault em que o novo item será inserido.
- Botão de detalhes movido para o cabeçalho do projeto, junto ao progresso da
  tradução.
- Reprodução e edição da timeline otimizadas para reduzir recálculos de layout,
  buscas repetidas e trabalho reativo por frame.
- Comparação do histórico e sincronização de versos duplicados otimizadas para
  projetos maiores.
- Geração nativa da waveform agora pode ser cancelada de fato quando a
  reprodução começa ou uma nova geração substitui a anterior.

#### Removido

- Botão de inserção automática de texto na timeline, que não indicava qual
  verso seria adicionado.

#### Corrigido

- Menu de criação da vault agora fecha ao clicar fora dele.
- Botão para adicionar o próximo verso permanece visível no WebKit ao iniciar
  uma letra linha por linha.

## [0.1.2] - 2026-10-29

### English

#### Fixed

- Automatic audio recovery when the initial project opening or source loading
  encounters a transient failure.
- Preservation of media URLs still in use by the player during rapid project
  switches or reload attempts.
- Native waveform generation and caching for MP3, FLAC, WAV, and OGG audio,
  with a Web Audio API fallback in the development environment.

### Português

#### Corrigido

- Recuperação automática do áudio quando a abertura inicial do projeto ou o
  carregamento da fonte sofre uma falha transitória.
- Preservação das URLs de mídia ainda utilizadas pelo player durante trocas
  rápidas de projeto ou tentativas de recarregamento.
- Geração e cache da waveform pelo backend nativo para áudios MP3, FLAC, WAV e
  OGG, com fallback para a Web Audio API no ambiente de desenvolvimento.

## [0.1.1] - 2026-10-29

### English

#### Added

- Portuguese and English interfaces, with a language selector and locally
  persisted preference.
- Localization of validation messages, dialogs, timeline controls, and SRT
  export.

#### Changed

- The release was consolidated into two artifacts: the AppImage and its
  corresponding source archive.

### Português

#### Adicionado

- Interface em português e inglês, com seletor de idioma e preferência
  persistida localmente.
- Localização das mensagens de validação, diálogos, controles da timeline e
  exportação SRT.

#### Alterado

- Release consolidada em dois artefatos: AppImage e arquivo de código-fonte
  correspondente.

## [0.1.0] - 2026-10-28

### English

#### Added

- First public release of the ZYYK Verse desktop editor.
- Lyrics import and segmentation by verse and section.
- Side-by-side editing of source text and translation, with variants and review
  statuses.
- Local vault for creating and organizing projects and folders.
- MP3, FLAC, WAV, or OGG audio association with projects.
- Timeline with waveform, playhead, zoom, and adjustable cues.
- Translation synchronization and SRT export.
- Linux AppImage distribution with corresponding sources and compliance
  information.

### Português

#### Adicionado

- Primeira versão pública do editor desktop ZYYK Verse.
- Importação e segmentação de letras por versos e seções.
- Edição lado a lado do texto original e da tradução, com variantes e estados
  de revisão.
- Vault local para criação e organização de projetos e pastas.
- Associação de áudio MP3, FLAC, WAV ou OGG aos projetos.
- Timeline com waveform, playhead, zoom e cues ajustáveis.
- Sincronização de traduções e exportação no formato SRT.
- Distribuição Linux em AppImage com fontes correspondentes e informações de
  conformidade.

[Unreleased]: https://github.com/alissonlima086/zyyk-verse/compare/v0.1.9...HEAD
[0.1.9]: https://github.com/alissonlima086/zyyk-verse/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/alissonlima086/zyyk-verse/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/alissonlima086/zyyk-verse/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/alissonlima086/zyyk-verse/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/alissonlima086/zyyk-verse/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/alissonlima086/zyyk-verse/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/alissonlima086/zyyk-verse/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/alissonlima086/zyyk-verse/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/alissonlima086/zyyk-verse/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/alissonlima086/zyyk-verse/releases/tag/v0.1.0
