<script lang="ts">
  import Icon from '#lib/components/ui/Icon.svelte';
  import type { LuaPluginInfo } from '#lib/domain/pluginPatches.ts';
  import type { translate, TranslationParams } from '#lib/i18n.ts';

  type TranslationKey = Parameters<typeof translate>[1];

  const DEFAULT_LUA_TEMPLATE = `-- @name Espelhar saída para entrada
-- @description Espelha a animação de saída de um verso para a entrada do verso seguinte
-- @on cue.animation.exit.changed

local opposite = {
  ["to-top"] = "from-bottom",
  ["to-bottom"] = "from-top",
  ["to-left"] = "from-right",
  ["to-right"] = "from-left",
}

function on_event(event, ctx)
  if not ctx.nextCue then return nil end
  local exitAnim = event.newValue or (ctx.cue.animation and ctx.cue.animation.exit)
  local nextIn = opposite[exitAnim]
  if not nextIn then return nil end
  return {
    { target = ctx.nextCue.id, field = "entrance", value = nextIn },
  }
end
`;

  interface Props {
    plugin: LuaPluginInfo | null;
    saving?: boolean;
    errorMessage?: string;
    onSave: (code: string, id: string | null) => Promise<void> | void;
    onCancel: () => void;
    t: (key: TranslationKey, params?: TranslationParams) => string;
  }

  let {
    plugin,
    saving = false,
    errorMessage = '',
    onSave,
    onCancel,
    t,
  }: Props = $props();

  let code = $state('');

  $effect(() => {
    code = plugin?.code ?? DEFAULT_LUA_TEMPLATE;
  });

  async function handleSave() {
    if (saving || !code.trim()) return;
    await onSave(code, plugin?.id ?? null);
  }
</script>

<div class="plugin-editor">
  <div class="plugin-editor-header">
    <strong>{plugin ? plugin.name : t('pluginsNew')}</strong>
    <button type="button" class="button quiet" onclick={onCancel} disabled={saving}>
      <Icon name="arrow_back" size={14} />
      <span>{t('pluginsCancelEdit')}</span>
    </button>
  </div>

  {#if plugin?.syntaxError}
    <div class="error-banner" role="alert">
      {t('pluginsSyntaxError', { name: plugin.name, message: plugin.syntaxError })}
    </div>
  {/if}

  {#if errorMessage}
    <div class="error-banner" role="alert">{errorMessage}</div>
  {/if}

  <label class="plugin-code-field">
    <span>{t('pluginsCodeLabel')}</span>
    <textarea
      class="plugin-code-textarea"
      bind:value={code}
      rows="14"
      spellcheck="false"
      disabled={saving}
    ></textarea>
  </label>

  <details class="plugin-api-reference">
    <summary>
      <Icon name="menu_book" size={14} />
      <span>{t('pluginsApiReferenceTitle')}</span>
    </summary>
    <div class="plugin-api-body">
      <p>{t('pluginsApiReferenceBody')}</p>
      <pre><code>-- @name Meu Plugin
-- @description Sincroniza animações entre cues vizinhos
-- @on cue.animation.exit.changed

function on_event(event, ctx)
  if not ctx.nextCue then return nil end
  return &#123;
    &#123; target = ctx.nextCue.id, field = "entrance", value = "from-bottom" &#125;
  &#125;
end</code></pre>
    </div>
  </details>

  <div class="plugin-editor-actions">
    <button type="button" class="button quiet" onclick={onCancel} disabled={saving}>
      {t('cancel')}
    </button>
    <button
      type="button"
      class="button primary secondary-sm"
      onclick={handleSave}
      disabled={saving || !code.trim()}
    >
      <Icon name="save" size={14} />
      <span>{t('pluginsSave')}</span>
    </button>
  </div>
</div>
