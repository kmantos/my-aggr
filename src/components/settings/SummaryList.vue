<template>
  <ul class="summary-list">
    <li
      v-for="section in sections"
      :key="section.title"
      class="summary-list__section"
    >
      <span class="summary-list__icon"><i :class="section.icon"></i></span>
      <div class="summary-list__body">
        <div class="summary-list__title">
          {{ section.title }}
          <span
            v-if="typeof section.count === 'number'"
            class="summary-list__count"
            >{{ section.count }}</span
          >
        </div>
        <ul
          v-if="section.items && section.items.length"
          class="summary-list__items"
        >
          <li v-for="(item, index) in section.items" :key="index">
            {{ item }}
          </li>
        </ul>
        <p v-if="section.note" class="summary-list__note">{{ section.note }}</p>
      </div>
    </li>
  </ul>
</template>

<script lang="ts">
import { Component, Vue } from 'vue-property-decorator'

// sections of a backup / workspace file (utils/backupSummary.ts)
@Component({
  name: 'SummaryList',
  props: {
    sections: {
      type: Array,
      required: true
    }
  }
})
export default class SummaryList extends Vue {}
</script>

<style lang="scss" scoped>
.summary-list {
  list-style: none;
  margin: 0;
  padding: 0;
  // as many columns as fit (one on phones)
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
  align-items: start;
  gap: 0.75rem;
}

.summary-list__section {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.75rem;
  border-radius: var(--radius-lg, 0.75rem);
  background-color: var(--theme-background-150);
}

.summary-list__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 2rem;
  height: 2rem;
  border-radius: 50%;
  background-color: rgba(0, 209, 178, 0.14);
  color: var(--theme-accent-base);
  font-size: 0.875rem;
}

.summary-list__body {
  min-width: 0;
  flex-grow: 1;
}

.summary-list__title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 2rem;
  font-weight: 600;
}

.summary-list__count {
  padding: 0.125rem 0.5rem;
  border-radius: 999px;
  background-color: var(--theme-background-300);
  color: var(--theme-color-base);
  font-size: 0.75rem;
  font-family: var(--font-numbers);
}

.summary-list__items {
  list-style: none;
  margin: 0.25rem 0 0;
  padding: 0;
  font-size: 0.875rem;
  color: var(--theme-color-100);

  li {
    position: relative;
    padding-left: 0.875rem;
    line-height: 1.5;
    margin-bottom: 0.125rem;
    overflow-wrap: anywhere;

    &:before {
      content: '';
      position: absolute;
      left: 0.125rem;
      top: 0.65em;
      width: 0.3rem;
      height: 0.3rem;
      border-radius: 50%;
      background-color: var(--theme-color-50);
    }
  }
}

.summary-list__note {
  margin: 0.25rem 0 0;
  font-size: 0.8125rem;
  color: var(--theme-color-50);
}
</style>
