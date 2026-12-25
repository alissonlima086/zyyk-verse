<script lang="ts">
  import Icon from '#lib/components/ui/Icon.svelte';
  import LuaPluginEditor from './LuaPluginEditor.svelte';
  import type { LuaPluginInfo } from '#lib/domain/pluginPatches.ts';
  import type { translate, TranslationParams } from '#lib/i18n.ts';

  type TranslationKey = Parameters<typeof translate>[1];

  interface Props {
    plugins: LuaPluginInfo[];
    pluginsDir: string;
    hasOpenProject: boolean;
    applyingToProject: boolean;
    onRefresh: () => Promise<void> | void;
    onSave: (code: string, id: string | null) => Promise<string | null>;
    onToggle: (id: string, enabled: boolean) => Promise<void> | void;
    onDelete: (id: string) => Promise<void> | void;
    onImport: () => Promise<void> | void;
    onExport: (plugin: LuaPluginInfo) => Promise<void> | void;
    onApplyToProject: () => Promise<void> | void;
    t: (key: TranslationKey, params?: TranslationParams) => string;
  }

  let {
    plugins,
    pluginsDir,
    hasOpenProject,
    applyingToProject,
    onRefresh,
    onSave,
    onToggle,
    onDelete,
    onImport,
    onExport,
    onApplyToProject,
    t,
  }: Props = $props();

  let editorOpen = $state(false);
  let editingPlugin = $state<LuaPluginInfo | null>(null);
  let saving = $state(false);
  let editorError = $state('');
  let confirmingDeleteId = $state<string | null>(null);
  const hasEnabledPlugins = $derived(plugins.some((plugin) => plugin.enabled));

  function openNew() {
    editingPlugin = null;
    editorError = '';
    confirmingDeleteId = null;
    editorOpen = true;
  }

  function openEdit(plugin: LuaPluginInfo) {
    editingPlugin = plugin;
    editorError = '';
    confirmingDeleteId = null;
    editorOpen = true;
  }

  function closeEditor() {
    editorOpen = false;
    editingPlugin = null;
    editorError = '';
  }

  async function handleSave(code: string, id: string | null) {
    saving = true;
    editorError = '';
    try {
      const error = await onSave(code, id);
      if (error === null) {
        closeEditor();
      } else {
        editorError = error;
      }
    } finally {
      saving = false;
    }
  }

  async function confirmDelete(id: string) {
    confirmingDeleteId = null;
    await onDelete(id);
  }
</script>

{#if editorOpen}
  <LuaPluginEditor
    plugin={editingPlugin}
    {saving}
    errorMessage={editorError}
    onSave={handleSave}
    onCancel={closeEditor}
    {t}
  />
{:else}
  <div class="plugins-manager">
    <div class="plugins-toolbar">
      <div class="plugins-dir" title={pluginsDir}>
        <Icon name="folder_open" size={14} />
        <code class="plugins-dir-path">{pluginsDir || '—'}</code>
      </div>
      <div class="plugins-toolbar-actions">
        <button type="button" class="icon-button" onclick={() => onRefresh()} aria-label={t('pluginsRefresh')} title={t('pluginsRefresh')}>
          <Icon name="refresh" size={15} />
        </button>
        <button type="button" class="button secondary-sm" onclick={() => onImport()}>
          <Icon name="upload_file" size={14} />
          <span>{t('pluginsImport')}</span>
        </button>
        <button type="button" class="button primary secondary-sm" onclick={openNew}>
          <Icon name="add" size={14} />
          <span>{t('pluginsNew')}</span>
        </button>
      </div>
    </div>

    {#if plugins.length === 0}
      <div class="plugins-empty">
        <Icon name="extension" size={24} />
        <p>{t('pluginsEmpty')}</p>
      </div>
    {:else}
      <ul class="plugins-list">
        {#each plugins as plugin (plugin.id)}
          <li class="plugin-card" class:has-error={Boolean(plugin.syntaxError)}>
            <div class="plugin-card-main">
              <label class="plugin-toggle">
                <input
                  type="checkbox"
                  checked={plugin.enabled}
                  onchange={(event) => onToggle(plugin.id, event.currentTarget.checked)}
                />
                <span>{t('pluginsEnable')}</span>
              </label>

              <div class="plugin-info">
                <div class="plugin-header-line">
                  <strong>{plugin.name}</strong>
                  {#if plugin.events.length > 0}
                    <div class="plugin-events">
                      {#each plugin.events as ev}
                        <span class="plugin-event-tag">{ev}</span>
                      {/each}
                    </div>
                  {/if}
                </div>
                {#if plugin.description}
                  <p class="plugin-description">{plugin.description}</p>
                {/if}
                {#if plugin.syntaxError}
                  <p class="plugin-syntax-error" role="alert">
                    <Icon name="error_outline" size={14} />
                    <span>{t('pluginsSyntaxError', { name: plugin.name, message: plugin.syntaxError })}</span>
                  </p>
                {/if}
              </div>

              <div class="plugin-card-actions">
                <button
                  type="button"
                  class="icon-button"
                  onclick={() => openEdit(plugin)}
                  aria-label={`${t('pluginsEdit')}: ${plugin.name}`}
                  title={t('pluginsEdit')}
                >
                  <Icon name="edit" size={15} />
                </button>
                <button
                  type="button"
                  class="icon-button"
                  onclick={() => onExport(plugin)}
                  aria-label={`${t('pluginsExport')}: ${plugin.name}`}
                  title={t('pluginsExport')}
                >
                  <Icon name="download" size={15} />
                </button>
                <button
                  type="button"
                  class="icon-button danger-icon"
                  onclick={() => confirmingDeleteId = plugin.id}
                  aria-label={`${t('pluginsDelete')}: ${plugin.name}`}
                  title={t('pluginsDelete')}
                >
                  <Icon name="delete" size={15} />
                </button>
              </div>
            </div>

            {#if confirmingDeleteId === plugin.id}
              <div class="plugin-delete-confirm" role="alert">
                <span>{t('pluginsDeleteConfirm', { name: plugin.name })}</span>
                <div class="plugin-delete-confirm-actions">
                  <button type="button" class="button quiet" onclick={() => confirmingDeleteId = null}>
                    {t('cancel')}
                  </button>
                  <button type="button" class="button danger-sm" onclick={() => confirmDelete(plugin.id)}>
                    {t('pluginsDelete')}
                  </button>
                </div>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    <div class="plugins-batch-bar">
      <button
        type="button"
        class="button secondary-sm"
        disabled={applyingToProject || !hasOpenProject || !hasEnabledPlugins}
        onclick={() => void onApplyToProject()}
      >
        <Icon name="play_arrow" size={14} />
        <span>{applyingToProject ? t('pluginsApplyingToProject') : t('pluginsApplyToProject')}</span>
      </button>
    </div>
  </div>
{/if}
