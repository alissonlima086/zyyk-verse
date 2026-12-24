<script lang="ts">
  export interface SegmentOption<T extends string = string> {
    value: T;
    label: string;
  }

  interface Props<T extends string = string> {
    options: SegmentOption<T>[];
    value: T;
    ariaLabel: string;
    onchange: (value: T) => void;
  }

  let {
    options,
    value,
    ariaLabel,
    onchange,
  }: Props = $props();
</script>

<div class="segmented-control" role="group" aria-label={ariaLabel}>
  {#each options as option}
    {@const selected = value === option.value}
    <button
      type="button"
      class="segmented-option"
      class:selected
      aria-pressed={selected}
      onclick={() => { if (!selected) onchange(option.value); }}
    >
      {option.label}
    </button>
  {/each}
</div>
