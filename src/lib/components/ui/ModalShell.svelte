<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  interface Props {
    title: string;
    titleId: string;
    icon?: string;
    closeLabel?: string;
    showClose?: boolean;
    closeDisabled?: boolean;
    closeOnBackdrop?: boolean;
    modalClass?: string;
    backdropClass?: string;
    onclose?: () => void;
    children: Snippet;
    footer?: Snippet;
  }

  let {
    title,
    titleId,
    icon,
    closeLabel = 'Close',
    showClose = true,
    closeDisabled = false,
    closeOnBackdrop = true,
    modalClass = '',
    backdropClass = '',
    onclose,
    children,
    footer,
  }: Props = $props();

  let dialogElement: HTMLDivElement | undefined;

  onMount(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void tick().then(() => {
      if (!dialogElement) return;
      const body = dialogElement.querySelector<HTMLElement>('.modal-shell-body');
      const fieldSelector = 'input:not([disabled]):not([readonly]), textarea:not([disabled]), select:not([disabled])';
      const anyFocusableSelector = `${fieldSelector}, button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])`;
      const initialFocus =
        body?.querySelector<HTMLElement>(fieldSelector)
        ?? body?.querySelector<HTMLElement>(anyFocusableSelector)
        ?? dialogElement.querySelector<HTMLElement>(anyFocusableSelector)
        ?? dialogElement;
      initialFocus.focus();
    });

    return () => {
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  });

  function requestClose() {
    if (!closeDisabled) onclose?.();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      requestClose();
      return;
    }

    if (event.key !== 'Tab' || !dialogElement) return;
    const focusable = Array.from(
      dialogElement.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (focusable.length === 0) {
      event.preventDefault();
      dialogElement.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!dialogElement.contains(document.activeElement) || document.activeElement === dialogElement) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
</script>

<div class="modal-backdrop {backdropClass}">
  {#if closeOnBackdrop && onclose}
    <button
      type="button"
      class="modal-backdrop-dismiss"
      tabindex="-1"
      aria-label={closeLabel}
      disabled={closeDisabled}
      onclick={requestClose}
    ></button>
  {/if}

  <div
    bind:this={dialogElement}
    class="modal-shell {modalClass}"
    role="dialog"
    aria-modal="true"
    aria-labelledby={titleId}
    tabindex="-1"
    onkeydown={handleKeydown}
  >
    <header class="modal-shell-header">
      <div class="modal-shell-title">
        {#if icon}
          <Icon name={icon} size={16} class="modal-shell-icon" />
        {/if}
        <h1 id={titleId}>{title}</h1>
      </div>
      {#if showClose && onclose}
        <button
          type="button"
          class="icon-button"
          onclick={requestClose}
          disabled={closeDisabled}
          aria-label={closeLabel}
          title={closeLabel}
        >
          <Icon name="close" size={16} />
        </button>
      {/if}
    </header>

    <div class="modal-shell-body">
      {@render children()}
    </div>

    {#if footer}
      <footer class="modal-shell-footer">
        {@render footer()}
      </footer>
    {/if}
  </div>
</div>
