<template>
  <dropdown :value="value" @input="$emit('input', $event)">
    <div class="timeframe-dropdown">
      <ToggableSection
        v-for="group in groups"
        :key="group.title"
        :id="`timeframe-${group.title}`"
        :title="group.title"
        class="timeframe-dropdown__group"
        small
      >
        <button
          v-for="timeframe in group.timeframes"
          :key="timeframe.value"
          type="button"
          class="dropdown-item dropdown-item--space-between timeframe-option"
          :class="{ '-current': timeframe.value == currentTimeframe }"
          @click="$store.dispatch(`${paneId}/setTimeframe`, timeframe.value)"
        >
          <span>{{ timeframe.label }}</span>

          <i
            :class="[
              favoriteTimeframes[timeframe.value] && 'icon-star-filled',
              !favoriteTimeframes[timeframe.value] && 'icon-star'
            ]"
            @click.stop="toggleFavoriteTimeframe(timeframe.value)"
          ></i>
        </button>
      </ToggableSection>
    </div>
  </dropdown>
</template>

<script lang="ts">
import ToggableSection from '@/components/framework/ToggableSection.vue'

export default {
  name: 'TimeframeDropdown',
  components: {
    ToggableSection
  },
  props: {
    paneId: {
      type: String,
      required: true
    },
    value: {
      type: HTMLButtonElement,
      default: null
    }
  },
  computed: {
    timeframes() {
      return this.$store.state.settings.timeframes
    },

    currentTimeframe() {
      return this.$store.state[this.paneId].timeframe
    },

    favoriteTimeframes() {
      return this.$store.state.settings.favoriteTimeframes
    },

    groups() {
      const minute = 60
      const hour = minute * 60
      const day = hour * 24
      const week = day * 7
      const units = [
        'Ticks',
        'Seconds',
        'Minutes',
        'Hours',
        'Days',
        'Weeks',
        'Basis points',
        'Volume'
      ]

      return this.timeframes
        .map(timeframe => {
          const modifier = timeframe.value[timeframe.value.length - 1]
          let weight
          if (modifier === 't') {
            weight = 0
          } else if (modifier === 'b') {
            weight = 6
          } else if (modifier === 'v') {
            weight = 7
          } else if (timeframe.value >= week) {
            weight = 5
          } else if (timeframe.value >= day) {
            weight = 4
          } else if (timeframe.value >= hour) {
            weight = 3
          } else if (timeframe.value >= minute) {
            weight = 2
          } else {
            weight = 1
          }

          return {
            ...timeframe,
            weight
          }
        })
        .sort((a, b) => {
          if (a.weight !== b.weight) {
            return a.weight - b.weight
          }

          return parseFloat(a.value) - parseFloat(b.value)
        })
        .reduce((acc, timeframe) => {
          let group = acc[acc.length - 1]

          if (!group || group.weight < timeframe.weight) {
            group =
              acc[
                acc.push({
                  title: units[timeframe.weight],
                  weight: timeframe.weight,
                  timeframes: []
                }) - 1
              ]
          }

          group.timeframes.push(timeframe)

          return acc
        }, [])
    }
  },
  methods: {
    toggleFavoriteTimeframe(timeframe) {
      this.$store.commit('settings/TOGGLE_FAVORITE_TIMEFRAME', timeframe)
    }
  }
}
</script>
<style lang="scss" scoped>
// group titles: bold, normal case (same as the settings cards)
.timeframe-dropdown__group {
  border-radius: var(--radius);
  overflow: hidden;
}

.timeframe-dropdown__group ::v-deep .toggable-section__header {
  text-transform: none;
  letter-spacing: normal;

  .toggable-section__title {
    font-weight: 600;
    font-size: var(--text-md);
  }
}

.timeframe-option.-current {
  color: var(--theme-accent-base);
  font-weight: 600;
}

// star on every row (outline, teal when favorite): favorites are shown in
// the chart header
.dropdown-item {
  .icon-star {
    color: var(--theme-color-o20);

    &:hover {
      color: var(--theme-color-base);
    }
  }

  .icon-star-filled {
    color: var(--theme-accent-base);
  }
}
</style>
