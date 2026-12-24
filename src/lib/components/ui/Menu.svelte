<script lang="ts">
  import { onMount, type Snippet } from 'svelte';

  interface Props {
    ariaLabel: string;
    class?: string;
    style?: string;
    onclose?: () => void;
    children: Snippet;
  }

  let {
    ariaLabel,
    class: className = '',
    style = '',
    onclose,
    children,
  }: Props = $props();

  let menuElement: HTMLDivElement | undefined;
  let returnFocus: HTMLElement | null = null;

  function enabledItems(container: HTMLElement) {
    return Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        'button:not(:disabled)',
      ),
    );
  }

  onMount(() => {
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    queueMicrotask(() => {
      if (menuElement) enabledItems(menuElement)[0]?.focus();
    });
  });

  function handleKeydown(event: KeyboardEvent) {
    if (!menuElement) return;
    const items = enabledItems(menuElement);
    if (items.length === 0) return;

    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = current;
    if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
    else if (event.key === 'ArrowUp') next = current <= 0 ? items.length - 1 : current - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Escape') {
      event.preventDefault();
      if (returnFocus?.isConnected) returnFocus.focus();
      onclose?.();
      return;
    } else return;

    event.preventDefault();
    items[next]?.focus();
  }
</script>

<div
  bind:this={menuElement}
  role="menu"
  tabindex="-1"
  aria-label={ariaLabel}
  class="studio-menu {className}"
  {style}
  onkeydown={handleKeydown}
>
  {@render children()}
</div>
