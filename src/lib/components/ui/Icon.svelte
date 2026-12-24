<script lang="ts">
  interface Props {
    name: string;
    size?: number | string;
    class?: string;
    title?: string;
  }

  let {
    name,
    size = 16,
    class: className = '',
    title = '',
  }: Props = $props();

  const formattedSize = $derived(typeof size === 'number' ? `${size}px` : size);
</script>

{#if title}
  <span class="zyyk-icon-wrap" role="img" aria-label={title} {title}>
    <span
      class="material-symbols-outlined zyyk-icon {className}"
      style:font-size={formattedSize}
      style:width={formattedSize}
      style:height={formattedSize}
      aria-hidden="true"
    >
      {name}
    </span>
  </span>
{:else}
  <span
    class="material-symbols-outlined zyyk-icon {className}"
    style:font-size={formattedSize}
    style:width={formattedSize}
    style:height={formattedSize}
    aria-hidden="true"
  >
    {name}
  </span>
{/if}
