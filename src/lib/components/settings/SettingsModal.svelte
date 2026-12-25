<script lang="ts">
  import ModalShell from '#lib/components/ui/ModalShell.svelte';
  import SegmentedControl from '#lib/components/ui/SegmentedControl.svelte';
  import LuaPluginsManager from './LuaPluginsManager.svelte';
  import type { AppSettings, LuaPluginInfo } from '#lib/domain/pluginPatches.ts';
  import type { translate, TranslationParams } from '#lib/i18n.ts';

  type TranslationKey = Parameters<typeof translate>[1];

  type SettingsTab = 'integrations' | 'plugins';

  interface Props {
    settings: AppSettings;
    plugins: LuaPluginInfo[];
    pluginsDir: string;
    hasOpenProject: boolean;
    applyingPluginsToProject: boolean;
    onSaveSettings: (next: AppSettings) => Promise<void> | void;
    onRefreshPlugins: () => Promise<void> | void;
    onSavePlugin: (code: string, id: string | null) => Promise<string | null>;
    onTogglePlugin: (id: string, enabled: boolean) => Promise<void> | void;
    onDeletePlugin: (id: string) => Promise<void> | void;
    onImportPlugin: () => Promise<void> | void;
    onExportPlugin: (plugin: LuaPluginInfo) => Promise<void> | void;
    onApplyPluginsToProject: () => Promise<void> | void;
    onClose: () => void;
    t: (key: TranslationKey, params?: TranslationParams) => string;
  }

  let {
    settings,
    plugins,
    pluginsDir,
    hasOpenProject,
    applyingPluginsToProject,
    onSaveSettings,
    onRefreshPlugins,
    onSavePlugin,
    onTogglePlugin,
    onDeletePlugin,
    onImportPlugin,
    onExportPlugin,
    onApplyPluginsToProject,
    onClose,
    t,
  }: Props = $props();

  let activeTab = $state<SettingsTab>('integrations');

  function toggleStudioIntegration(enabled: boolean) {
    void onSaveSettings({
      ...settings,
      studioIntegrationEnabled: enabled,
    });
  }
</script>

<ModalShell
  title={t('settingsTitle')}
  titleId="settings-modal-title"
  icon="settings"
  closeLabel={t('close')}
  modalClass="modal-settings"
  onclose={onClose}
>
  <div class="settings-modal-body">
    <div class="settings-tabs">
      <SegmentedControl
        ariaLabel={t('settings')}
        value={activeTab}
        options={[
          { value: 'integrations', label: t('settingsTabIntegrations') },
          { value: 'plugins', label: t('settingsTabPlugins') },
        ]}
        onchange={(tab) => { activeTab = tab as SettingsTab; }}
      />
    </div>

    {#if activeTab === 'integrations'}
      <div class="settings-section">
        <label class="settings-checkbox-card">
          <input
            type="checkbox"
            checked={settings.studioIntegrationEnabled}
            onchange={(event) => toggleStudioIntegration(event.currentTarget.checked)}
          />
          <span class="settings-checkbox-copy">
            <strong>{t('studioIntegrationLabel')}</strong>
            <span>{t('studioIntegrationDescription')}</span>
          </span>
        </label>
      </div>
    {:else}
      <LuaPluginsManager
        {plugins}
        {pluginsDir}
        {hasOpenProject}
        applyingToProject={applyingPluginsToProject}
        onRefresh={onRefreshPlugins}
        onSave={onSavePlugin}
        onToggle={onTogglePlugin}
        onDelete={onDeletePlugin}
        onImport={onImportPlugin}
        onExport={onExportPlugin}
        onApplyToProject={onApplyPluginsToProject}
        {t}
      />
    {/if}
  </div>

  {#snippet footer()}
    <button type="button" class="button secondary-sm" onclick={onClose}>{t('close')}</button>
  {/snippet}
</ModalShell>
