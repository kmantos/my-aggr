<template>
  <button
    type="button"
    class="btn tab"
    :class="[selected && 'tab--active']"
    @click="onClick"
  >
    <slot />
  </button>
</template>

<script lang="ts">
import { Component, Vue } from 'vue-property-decorator'

@Component({
  name: 'Tab',
  props: {
    name: {
      type: String,
      required: true
    }
  }
})
export default class Tab extends Vue {
  selected = false

  select() {
    this.selected = true
  }

  deselect() {
    this.selected = false
  }

  onClick() {
    this.$emit('select', this)
  }
}
</script>

<style lang="scss" scoped>
// underline tabs
.tab {
  display: inline-flex;
  border: 0;
  background: 0;
  text-align: center;
  padding: 0 var(--space-3);
  align-items: center;
  cursor: pointer;
  text-transform: none;
  border-radius: 0;
  font-size: var(--text-md);
  font-weight: 500;
  color: var(--theme-color-50);
  font-family: $font-base;
  box-shadow: inset 0 -2px 0 transparent;
  transition:
    color 0.15s,
    box-shadow 0.2s;

  &:hover {
    color: var(--theme-color-base);
    background: 0;
  }

  &:focus {
    box-shadow: inset 0 -2px 0 transparent;
  }

  &.tab--active {
    color: var(--theme-color-base);
    box-shadow: inset 0 -2px 0 var(--theme-accent-base);
  }
}
</style>
