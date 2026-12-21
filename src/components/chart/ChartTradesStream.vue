<template>
  <div
    ref="zone"
    class="trades-stream"
    :class="{ '-interactive': history.length > 0, '-open': open }"
    @pointerenter="onPointerEnter"
    @pointerleave="onPointerLeave"
    @pointerdown="pointerType = $event.pointerType"
    @click="onClick"
  >
    <transition-group
      v-show="!open"
      tag="div"
      ref="live"
      name="stream"
      class="trades-stream__live"
      @leave="disintegrate"
    >
      <div
        v-for="item of live"
        :key="item.id"
        :data-id="item.id"
        class="trades-stream__item"
        :class="[
          item.side === 'buy' ? '-buy' : '-sell',
          { '-keep': item.keep }
        ]"
        :style="item.side === 'buy' ? buyStyle : sellStyle"
      >
        <img
          v-if="item.logo && showIcon"
          :src="item.logo"
          class="trades-stream__logo"
          alt=""
        />
        <span v-if="showPairs" class="trades-stream__pair">{{
          item.pair
        }}</span>
        <b class="trades-stream__amount">{{ item.amountLabel }}</b>
        <span v-if="showPrice" class="trades-stream__price">{{
          item.priceLabel
        }}</span>
        <span
          v-if="showPill"
          class="trades-stream__tag"
          :class="'-' + item.category"
          >{{ item.tag }}</span
        >
        <span v-if="item.top" class="trades-stream__star">✨</span>
      </div>
    </transition-group>
    <div v-if="open" class="trades-stream__history">
      <div class="trades-stream__history-header">
        <span>Trades history</span>
        <span class="trades-stream__history-count">
          {{ history.length }} / {{ maxTrades }}
        </span>
      </div>
      <div
        ref="list"
        class="trades-stream__history-list"
        @scroll="onListScroll"
      >
        <div
          v-for="item of history"
          :key="item.id"
          class="trades-stream__row"
          :class="item.side === 'buy' ? '-buy' : '-sell'"
          :style="item.side === 'buy' ? buyStyle : sellStyle"
        >
          <img
            v-if="item.logo && showIcon"
            :src="item.logo"
            class="trades-stream__logo"
            alt=""
          />
          <span v-if="showPairs" class="trades-stream__pair">{{
            item.pair
          }}</span>
          <b class="trades-stream__amount">{{ item.amountLabel }}</b>
          <span v-if="showPrice" class="trades-stream__price">{{
            item.priceLabel
          }}</span>
          <span
            v-if="showPill"
            class="trades-stream__tag"
            :class="'-' + item.category"
            >{{ item.tag }}</span
          >
          <span v-if="item.top" class="trades-stream__star">✨</span>
          <span class="trades-stream__time">{{ item.time }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { Component, Prop, Vue, Watch } from 'vue-property-decorator'
import aggregatorService from '@/services/aggregatorService'
import audioService, { AudioFunction } from '@/services/audioService'
import { getThresholdSound } from '@/store/thresholdSounds'
import {
  formatAmount,
  formatMarketPrice,
  getMarketProduct
} from '@/services/productsService'
import {
  ChartPaneState,
  DEFAULT_STREAM_MAX_TRADES,
  Threshold
} from '@/store/panesSettings/chart'
import { Trade } from '@/types/types'
import { BUBBLE_LIFETIME, isBubbleTrade } from './tradeBubbles'
import logos from '@/assets/exchanges'
import { animateDustLayer, DUST_LAYERS, DUST_TOTAL } from '@/utils/dust'

// pills shown at once (the history keeps more, see Total trades)
const MAX_LIVE = 20
// hover: wait a bit before opening / closing the history (mouse passing by)
const OPEN_DELAY = 150
const CLOSE_DELAY = 250

type StreamCategory = 'spot' | 'futures' | 'liquidations'

const STREAM_TAGS: { [category in StreamCategory]: string } = {
  spot: 'SPOT',
  futures: 'PERPS',
  liquidations: 'LIQ'
}

interface StreamItem {
  id: number
  side: 'buy' | 'sell'
  liquidation: boolean
  category: StreamCategory
  // SPOT / PERPS / LIQ label after the price
  tag: string
  // a bubble's trade: stays as long as its bubble, its background shows the
  // time left (Stream > Bubbles)
  keep: boolean
  // reached the last (biggest) threshold of its list: ✨ after the tag
  top: boolean
  logo: string
  pair: string
  amountLabel: string
  priceLabel: string
  time: string
}

type StreamSounds = { buy: AudioFunction; sell: AudioFunction }[]

let uid = 0

/**
 * trades of the chart's markets (sources), always on: like a stream chat,
 * new ones come in at the bottom left, push the others up and fade out after
 * a few seconds. Spot trades, futures trades and liquidations each have
 * their own thresholds and sound minimum (chart settings > Stream).
 * Hovering the stream (tap on touch screens) opens the history: the last
 * trades (Total trades), newest at the bottom
 */
@Component({
  name: 'ChartTradesStream'
})
export default class ChartTradesStream extends Vue {
  @Prop({ required: true }) readonly paneId: string

  live: StreamItem[] = []
  history: StreamItem[] = []
  open = false
  pointerType = 'mouse'

  $refs!: {
    zone: HTMLElement
    list: HTMLElement
  }

  private timers: number[] = []
  private dusts: HTMLElement[] = []
  private liveObserver: ResizeObserver
  private overflowTimeout: number
  private hoverTimeout: number = null
  // history scrolled up: new trades don't move what's being read
  private followLatest = true
  // spot or futures, per market
  private categories: { [market: string]: StreamCategory } = {}
  // per threshold step (null: no sound)
  private sounds: { [category in StreamCategory]: StreamSounds } = null
  // hh:mm:ss, cached per second (many trades share the same second)
  private lastTimeSecond: number = null
  private lastTimeLabel = ''

  get paneState(): ChartPaneState {
    return this.$store.state[this.paneId]
  }

  get markets(): { [market: string]: boolean } {
    const pane = this.$store.state.panes.panes[this.paneId]

    return (pane ? pane.markets : []).reduce((output, market) => {
      output[market] = true
      return output
    }, {})
  }

  get showPairs() {
    return this.paneState.streamShowPairs
  }

  get showIcon() {
    return this.paneState.streamShowIcon !== false
  }

  get showPrice() {
    return this.paneState.streamShowPrice !== false
  }

  get showPill() {
    return this.paneState.streamShowPill !== false
  }

  get maxTrades() {
    return this.paneState.streamMaxTrades || DEFAULT_STREAM_MAX_TRADES
  }

  // custom stream colors (Stream > General), default: theme's buy / sell
  get buyStyle() {
    const color = this.paneState.streamBuyColor
    return color ? { '--stream-side': color } : null
  }

  get sellStyle() {
    const color = this.paneState.streamSellColor
    return color ? { '--stream-side': color } : null
  }

  get soundKey() {
    const state = this.paneState

    return JSON.stringify([
      !state.audioMuted && this.$store.state.settings.useAudio,
      state.streamSpot.length,
      state.streamFutures.length,
      state.streamLiquidations.length
    ])
  }

  @Watch('maxTrades')
  onMaxTradesChange() {
    this.trimHistory()
  }

  mounted() {
    aggregatorService.on('trades', this.onTrades)

    // smaller chart: the pills that no longer fit go too
    if (typeof ResizeObserver !== 'undefined') {
      this.liveObserver = new ResizeObserver(() => this.dropOverflowing())
      this.liveObserver.observe((this.$refs.live as Vue).$el)
    }
  }

  beforeDestroy() {
    aggregatorService.off('trades', this.onTrades)
    document.removeEventListener(
      'pointerdown',
      this.onDocumentPointerDown,
      true
    )

    for (const timer of this.timers) {
      clearTimeout(timer)
    }

    clearTimeout(this.hoverTimeout)

    for (const dust of this.dusts) {
      dust.remove()
    }

    clearTimeout(this.overflowTimeout)

    if (this.liveObserver) {
      this.liveObserver.disconnect()
    }
  }

  // pills pushed past the top of the stream turn to dust right away
  // (instead of being cut off until their time is up)
  dropOverflowing() {
    const live =
      this.$refs.live && ((this.$refs.live as Vue).$el as HTMLElement)

    if (!live || !live.clientHeight || this.open) {
      return
    }

    // the list is as tall as its pills: pills get cut off only once it
    // fills the whole stream area
    const zone = this.$el as HTMLElement
    const zoneTop =
      zone.getBoundingClientRect().top +
      parseFloat(getComputedStyle(zone).paddingTop || '0')
    const top = live.getBoundingClientRect().top

    if (top > zoneTop + 1) {
      return
    }

    let overflowing = 0

    for (const child of Array.from(live.children) as HTMLElement[]) {
      if (
        child.dataset.id &&
        !child.classList.contains('-dusting') &&
        // still growing in: checked again once full size
        !child.classList.contains('stream-enter-active') &&
        child.getBoundingClientRect().top < top - 1
      ) {
        overflowing++
      }
    }

    if (!overflowing) {
      return
    }

    // as many pills out, oldest first, the bubbles' trades last (they stay
    // their minute unless the stream is full of them)
    const ids = []
    const others = this.live.filter(item => !item.keep)
    const kept = this.live.filter(item => item.keep)

    for (const item of others.concat(kept)) {
      if (ids.length >= overflowing) {
        break
      }

      ids.push(item.id)
    }

    this.live = this.live.filter(item => ids.indexOf(item.id) === -1)
  }

  // a live pill leaving: turns to dust (fades when motion is reduced)
  disintegrate(el: HTMLElement, done: () => void) {
    const host = el.offsetParent as HTMLElement

    if (
      !host ||
      typeof el.animate !== 'function' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setTimeout(done, 600)
      return
    }

    const rect = el.getBoundingClientRect()
    const hostRect = host.getBoundingClientRect()
    const dust = document.createElement('div')

    dust.className = 'trades-stream-dust'

    // scoped styles
    for (const attribute of Array.from(el.attributes)) {
      if (/^data-v-/.test(attribute.name)) {
        dust.setAttribute(attribute.name, '')
      }
    }

    dust.style.left = rect.left - hostRect.left + host.scrollLeft + 'px'
    dust.style.top = rect.top - hostRect.top + host.scrollTop + 'px'
    dust.style.width = rect.width + 'px'
    dust.style.height = rect.height + 'px'
    // the pills' own size is relative to their list (smaller on phones)
    dust.style.fontSize = getComputedStyle(el.parentElement).fontSize

    for (let i = 0; i < DUST_LAYERS; i++) {
      const layer = el.cloneNode(true) as HTMLElement

      // the time left is over: no background bar in the dust
      layer.classList.remove('stream-leave-active', 'stream-leave-to', '-keep')
      layer.classList.add('-dust')
      dust.appendChild(layer)
      animateDustLayer(layer, i)
    }

    host.appendChild(dust)
    this.dusts.push(dust)
    // the pill keeps its place (hidden) until the dust is gone
    el.classList.add('-dusting')
    // out of the flow: the pills below don't make room for it any more
    el.style.position = 'absolute'

    setTimeout(() => {
      dust.remove()
      this.dusts = this.dusts.filter(d => d !== dust)
      done()
    }, DUST_TOTAL)
  }

  @Watch('soundKey', { immediate: true })
  async prepareSounds() {
    const state = this.paneState

    if (state.audioMuted || !this.$store.state.settings.useAudio) {
      this.sounds = null
      return
    }

    const build = async (liquidation: boolean, count: number) => {
      const list = []

      for (let i = 0; i < count; i++) {
        const sound = getThresholdSound(liquidation, i)

        list.push({
          buy: await audioService.buildAudioFunction(sound.buy, 'buy'),
          sell: await audioService.buildAudioFunction(sound.sell, 'sell')
        })
      }

      return list
    }

    // spot and futures share the trades sounds
    this.sounds = {
      spot: await build(false, state.streamSpot.length),
      futures: await build(false, state.streamFutures.length),
      liquidations: await build(true, state.streamLiquidations.length)
    }
  }

  getCategory(trade: Trade): StreamCategory {
    if (trade.liquidation) {
      return 'liquidations'
    }

    const market = trade.exchange + ':' + trade.pair

    if (!this.categories[market]) {
      const product =
        this.$store.state.panes.marketsListeners[market] ||
        getMarketProduct(trade.exchange, trade.pair)

      this.categories[market] = product.type === 'spot' ? 'spot' : 'futures'
    }

    return this.categories[market]
  }

  getThresholds(category: StreamCategory): Threshold[] {
    const state = this.paneState

    switch (category) {
      case 'spot':
        return state.streamShowSpot ? state.streamSpot : null
      case 'futures':
        return state.streamShowFutures ? state.streamFutures : null
      default:
        return state.streamShowLiquidations ? state.streamLiquidations : null
    }
  }

  // the step's sound, louder for bigger amounts, only for the trades
  // reaching the Audio tab's minimum of their category
  playSound(
    trade: Trade,
    category: StreamCategory,
    step: number,
    thresholds: Threshold[]
  ) {
    const state = this.paneState
    const min = {
      spot: state.audioMinSpot,
      futures: state.audioMinFutures,
      liquidations: state.audioMinLiquidation
    }[category]

    if (!this.sounds || trade.amount < (min || 0)) {
      return
    }

    const list = this.sounds[category]
    const sound = list && list[Math.min(step, list.length - 1)]

    if (sound && sound[trade.side]) {
      const significant = thresholds[Math.min(1, thresholds.length - 1)]

      sound[trade.side](audioService, trade.amount / significant.amount)
    }
  }

  onTrades(trades: Trade[]) {
    const markets = this.markets
    let added: StreamItem[] = null

    for (let i = 0; i < trades.length; i++) {
      const trade = trades[i]

      if (!markets[trade.exchange + ':' + trade.pair]) {
        continue
      }

      const category = this.getCategory(trade)
      const thresholds = this.getThresholds(category)

      if (!thresholds || !thresholds.length) {
        continue
      }

      const step = this.getStep(trade.amount, thresholds)

      if (step === null) {
        continue
      }

      if (!added) {
        added = []
      }

      added.push(
        this.toItem(
          trade,
          category,
          thresholds.length > 1 && step === thresholds.length - 1,
          this.paneState.bubbleStreamKeep !== false &&
            isBubbleTrade(this.paneState, category, trade.amount)
        )
      )
      this.playSound(trade, category, step, thresholds)
    }

    if (added) {
      this.add(added)
    }
  }

  // index of the threshold reached, null when not shown
  getStep(amount: number, thresholds: Threshold[]) {
    const last = thresholds[thresholds.length - 1]

    if (amount < thresholds[0].amount || (last.max && amount > last.amount)) {
      return null
    }

    let step = 0

    for (let i = 1; i < thresholds.length; i++) {
      if (amount >= thresholds[i].amount) {
        step = i
      }
    }

    return step
  }

  // market decimals when known, else same rule as the price axis
  formatPrice(trade: Trade) {
    const price = trade.avgPrice || trade.price
    const label = formatMarketPrice(price, trade.exchange + ':' + trade.pair)

    if (typeof label === 'string') {
      return label
    }

    return (+price).toFixed(price >= 1000 ? 0 : 2)
  }

  formatTime(timestamp: number) {
    const second = Math.floor(timestamp / 1000)

    if (second !== this.lastTimeSecond) {
      const date = new Date(second * 1000)

      this.lastTimeSecond = second
      this.lastTimeLabel = [
        date.getHours(),
        date.getMinutes(),
        date.getSeconds()
      ]
        .map(value => value.toString().padStart(2, '0'))
        .join(':')
    }

    return this.lastTimeLabel
  }

  // frozen: Vue doesn't need to watch each trade
  toItem(
    trade: Trade,
    category: StreamCategory,
    top: boolean,
    keep: boolean
  ): StreamItem {
    return Object.freeze({
      id: ++uid,
      side: trade.side,
      liquidation: !!trade.liquidation,
      category,
      tag: STREAM_TAGS[category],
      top,
      keep,
      logo: logos[trade.exchange],
      pair: trade.pair.toUpperCase(),
      amountLabel: '$' + String(formatAmount(trade.amount)).replace(/\s+/g, ''),
      priceLabel: this.formatPrice(trade),
      time: this.formatTime(+trade.timestamp || Date.now())
    })
  }

  add(items: StreamItem[]) {
    const scroll = this.getScrollState()

    this.history.push(...items)
    const removed = this.trimHistory()

    this.live.push(...items)

    // oldest out first when it gets crowded (the bubbles' trades last)
    let extra = this.live.length - MAX_LIVE

    if (extra > 0) {
      this.live = this.live.filter(item => item.keep || extra-- <= 0)
      this.live.splice(0, Math.max(0, this.live.length - MAX_LIVE))
    }

    // the bubbles' trades stay as long as their bubble
    this.removeLater(
      items.filter(item => !item.keep),
      (this.paneState.streamDuration || 10) * 1000
    )
    this.removeLater(
      items.filter(item => item.keep),
      BUBBLE_LIFETIME
    )

    // the new pills grow in (0.35s): check again once they are full size
    this.$nextTick(() => this.dropOverflowing())
    clearTimeout(this.overflowTimeout)
    this.overflowTimeout = window.setTimeout(() => this.dropOverflowing(), 400)

    if (scroll) {
      this.$nextTick(() => this.restoreScroll(scroll, removed))
    }
  }

  // out of the live stream after a while (turned to dust)
  removeLater(items: StreamItem[], delay: number) {
    if (!items.length) {
      return
    }

    const ids = items.map(item => item.id)
    const timer = window.setTimeout(() => {
      this.timers = this.timers.filter(t => t !== timer)
      this.live = this.live.filter(item => ids.indexOf(item.id) === -1)
    }, delay)

    this.timers.push(timer)
  }

  // history over Total trades: oldest out, returns how many were removed
  trimHistory() {
    const removed = this.history.length - this.maxTrades

    if (removed > 0) {
      this.history.splice(0, removed)
      return removed
    }

    return 0
  }

  getScrollState() {
    const list = this.open && this.$refs.list

    if (!list) {
      return null
    }

    const row = list.firstElementChild as HTMLElement

    return {
      top: list.scrollTop,
      rowHeight: row ? row.offsetHeight : 0
    }
  }

  // at the bottom: follow the new trades, scrolled up: keep the same trades
  // in view (older ones may have left the top)
  restoreScroll(scroll: { top: number; rowHeight: number }, removed: number) {
    const list = this.$refs.list

    if (!list) {
      return
    }

    if (this.followLatest) {
      list.scrollTop = list.scrollHeight
    } else {
      list.scrollTop = Math.max(0, scroll.top - removed * scroll.rowHeight)
    }
  }

  onListScroll() {
    const list = this.$refs.list

    if (list) {
      this.followLatest =
        list.scrollHeight - list.scrollTop - list.clientHeight < 8
    }
  }

  // mouse: hover opens (not while dragging the chart), leaving closes
  onPointerEnter(event: PointerEvent) {
    if (event.pointerType === 'mouse' && !event.buttons) {
      this.scheduleOpen(true)
    }
  }

  onPointerLeave(event: PointerEvent) {
    if (event.pointerType === 'mouse') {
      this.scheduleOpen(false)
    }
  }

  // touch screens: tap opens, tap outside the history closes
  onClick(event: MouseEvent) {
    if (this.pointerType === 'mouse') {
      return
    }

    const inHistory =
      this.open &&
      (event.target as HTMLElement).closest('.trades-stream__history')

    if (!inHistory) {
      this.setOpen(!this.open)
    }
  }

  onDocumentPointerDown(event: PointerEvent) {
    const zone = this.$refs.zone

    if (zone && !zone.contains(event.target as Node)) {
      this.setOpen(false)
    }
  }

  scheduleOpen(open: boolean) {
    clearTimeout(this.hoverTimeout)

    this.hoverTimeout = window.setTimeout(
      () => this.setOpen(open),
      open ? OPEN_DELAY : CLOSE_DELAY
    )
  }

  setOpen(open: boolean) {
    clearTimeout(this.hoverTimeout)

    if (open && !this.history.length) {
      open = false
    }

    if (open === this.open) {
      return
    }

    this.open = open

    if (open) {
      this.followLatest = true
      document.addEventListener('pointerdown', this.onDocumentPointerDown, true)

      this.$nextTick(() => {
        if (this.$refs.list) {
          this.$refs.list.scrollTop = this.$refs.list.scrollHeight
        }
      })
    } else {
      document.removeEventListener(
        'pointerdown',
        this.onDocumentPointerDown,
        true
      )
    }
  }
}
</script>

<style lang="scss" scoped>
.trades-stream {
  position: absolute;
  // the chart's left edge stays free (layout unlocked: drag the border
  // there to resize the charts)
  left: 0.75em;
  bottom: 2.5em;
  top: 2.5em;
  z-index: 4;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: flex-start;
  max-width: 100%;
  pointer-events: none;

  // trades to look back at: the stream's column opens the history
  &.-interactive {
    min-width: 9em;
    pointer-events: auto;
  }

  // touch screens: only the trades themselves open it (a tap), the rest of
  // the column lets the finger drag the chart
  @media (pointer: coarse) {
    &.-interactive:not(.-open) {
      pointer-events: none;

      .trades-stream__item {
        pointer-events: auto;
      }
    }
  }

  &.-open {
    z-index: 6;
  }

  // "Move header to bottom": above the footer, nothing on top
  #app.-chart-footer & {
    top: 0.75em;
    bottom: calc(var(--chart-time-axis, 0px) + 1.375em + 0.5em);
  }

  // "Car mode": the stats row is above the footer too
  #app.-chart-footer.-large-headers & {
    bottom: calc(var(--chart-time-axis, 0px) + 2.0625em + 2em + 0.5em);
  }

  // ... and under the header
  #app.-large-headers:not(.-chart-footer) & {
    top: 4.5em;
  }

  // phones: the stats row is above the footer
  @media screen and (max-width: 600px) {
    #app.-chart-footer:not(.-large-headers) & {
      bottom: calc(var(--chart-time-axis, 0px) + 1.375em + 1.375em + 0.5em);
    }
  }

  // top right chart: the action bar is there, small screens: the stream
  // (and its history) could reach it, they start below it
  @media screen and (max-width: 640px) {
    #app.-chart-footer .vue-grid-item:not(.-edge-right):not(.-edge-top) &,
    #app.-chart-footer .vue-grid-item.-maximized & {
      top: calc(var(--action-bar-bottom, 0px) + 0.5em);
    }
  }

  &__live {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: flex-start;
    gap: 0.375em;
    min-height: 0;
    overflow: hidden;
  }

  &__item {
    display: inline-flex;
    align-items: center;
    gap: 0.5em;
    flex-shrink: 0;
    padding: 0.3em 0.75em 0.3em 0.5em;
    border-radius: var(--radius-md, 6px);
    font-family: var(--font-numbers);
    font-size: 1em;
    white-space: nowrap;
    color: var(--stream-side);
    background-color: color-mix(
      in srgb,
      var(--stream-side) 18%,
      var(--theme-background-o75)
    );
    backdrop-filter: var(--glass);
    box-shadow: 0 0 0 1px var(--border-soft);

    // a bubble's trade: a stronger background that recedes from right to
    // left over its bubble's minute, then the pill turns to dust
    &.-keep {
      position: relative;
      isolation: isolate;
      overflow: hidden;
      box-shadow: 0 0 0 1px
        color-mix(in srgb, var(--stream-side) 45%, transparent);

      &:before {
        content: '';
        position: absolute;
        inset: 0;
        z-index: -1;
        background-color: color-mix(
          in srgb,
          var(--stream-side) 32%,
          transparent
        );
        transform-origin: left center;
        animation: stream-keep var(--stream-keep, 60s) linear forwards;
      }
    }

    // phones: a bit smaller
    @media screen and (max-width: 600px) {
      font-size: 0.875em;
    }
  }

  &__item,
  &__row {
    &.-buy {
      --stream-side: var(--theme-buy-base);
    }

    &.-sell {
      --stream-side: var(--theme-sell-base);
    }
  }

  &__logo {
    width: 1.2em;
    height: 1.2em;
    flex-shrink: 0;
  }

  &__pair {
    color: var(--theme-color-base);
    opacity: 0.8;
    font-size: 0.875em;
    letter-spacing: 0.02em;
  }

  // as big as the row allows: no taller rows
  &__star {
    font-size: 1.25em;
    line-height: 1;
    margin: -0.25em 0;
  }

  // at the end: SPOT teal, PERPS violet, LIQ orange-yellow
  &__tag {
    padding: 0.15em 0.45em;
    border-radius: 999px;
    background-color: var(--theme-accent-base);
    color: var(--theme-accent-color);

    &.-futures {
      background-color: #a78bfa;
      color: #160b33;
    }

    &.-liquidations {
      background-color: #ffb020;
      color: #1a1204;
    }

    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.05em;
    line-height: 1.2;
  }

  &__amount {
    font-weight: 700;
  }

  &__price {
    opacity: 0.75;
  }

  // history: hover the stream (tap on touch screens), scroll up for the
  // older trades
  &__history {
    display: flex;
    flex-direction: column;
    min-height: 0;
    max-height: 100%;
    max-width: 100%;
    border-radius: var(--radius-md, 6px);
    background-color: var(--theme-background-o75);
    backdrop-filter: var(--glass);
    box-shadow:
      0 0 0 1px var(--border-soft),
      0 0.5em 1.5em rgba(0, 0, 0, 0.25);
    overflow: hidden;
    animation: history-in 0.15s ease-out;
    // rows 14px (times and header 12px)
    font-size: 0.875em;
  }

  &__history-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1em;
    flex-shrink: 0;
    padding: 0.5em 0.75em;
    border-bottom: 1px solid var(--border-soft);
    font-size: calc(12em / 14);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--theme-color-200);
  }

  &__history-count {
    font-family: var(--font-numbers);
    opacity: 0.75;
  }

  &__history-list {
    flex: 1 1 auto;
    min-height: 0;
    padding: 0.25em 0;
    overflow-x: hidden;
    overflow-y: auto;
    overflow-anchor: none;
    overscroll-behavior: contain;
    touch-action: pan-y;
    -webkit-overflow-scrolling: touch;
  }

  &__row {
    display: flex;
    align-items: center;
    gap: 0.5em;
    height: 1.75em;
    padding: 0 0.75em 0 0.5em;
    font-family: var(--font-numbers);
    white-space: nowrap;
    color: var(--stream-side);

    &:hover {
      background-color: color-mix(in srgb, var(--stream-side) 12%, transparent);
    }
  }

  &__time {
    margin-left: auto;
    padding-left: 0.75em;
    color: var(--theme-color-base);
    opacity: 0.5;
    font-size: calc(12em / 14);
  }
}

// a bubble's trade: its background recedes to the left
@keyframes stream-keep {
  from {
    transform: scaleX(1);
  }

  to {
    transform: scaleX(0);
  }
}

@keyframes history-in {
  from {
    opacity: 0;
    transform: translateY(0.5em);
  }
}

// in: like a live chat message: the pill grows from nothing at the bottom
// (smoothly pushing the others up), fades in and flashes its side color;
// out: fade
.stream-enter-active {
  overflow: hidden;
  animation:
    stream-in 0.35s ease-out,
    stream-flash 0.6s ease-out;
}

@keyframes stream-in {
  from {
    max-height: 0;
    margin-top: -0.375em;
    padding-top: 0;
    padding-bottom: 0;
    opacity: 0;
  }

  to {
    max-height: 3em;
    opacity: 1;
  }
}

@keyframes stream-flash {
  from {
    background-color: color-mix(
      in srgb,
      var(--stream-side) 55%,
      var(--theme-background-o75)
    );
    box-shadow: 0 0 0.75em
      color-mix(in srgb, var(--stream-side) 60%, transparent);
  }
}

.stream-leave-active {
  transition: opacity 0.6s ease;
}

.stream-leave-to {
  opacity: 0;
}

// turning to dust: the pill keeps its place, its copies do the effect
.trades-stream__item.-dusting {
  visibility: hidden;
}

.trades-stream-dust {
  position: absolute;
  z-index: 4;
  pointer-events: none;

  > .trades-stream__item {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    margin: 0;
    visibility: visible;
    animation: none;
  }
}

.stream-move {
  transition: transform 0.25s ease-out;
}
</style>
