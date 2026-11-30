import Vue from 'vue'
import Tuna from 'tunajs'
import store from '../store'
import {
  findClosingBracketMatchIndex,
  parseFunctionArguments
} from '@/utils/helpers'

export type AudioFunction = (audioService: AudioService, ratio: number) => void

export const audioDefaultParameters = {
  play: {
    frequency: 329.63,
    gain: 1,
    fadeOut: 1,
    delay: 0,
    fadeIn: 0,
    holdDuration: 0,
    osc: `'triangle'`,
    startGain: 0.001,
    endGain: 0.001
  }
}

class AudioService {
  context: AudioContext
  private releaseUserGesture: () => void

  output: any
  count = 0
  minTime = 0
  gainNode: any

  connect() {
    console.log(`[sfx] connect`)
    if (this.context) {
      console.debug(`[sfx] context already exists -> abort`)
      return
    }

    this.minTime = 0
    this.count = 0

    Vue.nextTick(() => {
      this.bindContext()
      this.bindOutput()
    })
  }

  bindContext() {
    // this.context = new AudioContext()
    this.context = new ((window as any).AudioContext ||
      (window as any).webkitAudioContext)()

    if (this.context.state === 'suspended') {
      this.waitForUserGesture()
    } else {
      store.dispatch('app/showNotice', {
        id: 'audio',
        type: 'success',
        title: 'Audio enabled 🔊'
      })
    }

    return this.context
  }

  bindOutput() {
    if (!this.context) {
      return
    }

    if (this.output) {
      this.output.disconnect()
      this.output = null
    }

    // fixed sound effects (same as the former default settings):
    // sounds -> ping pong delay -> high pass filter -> volume -> speakers
    const tuna = new Tuna(this.context)

    const effects = [
      new tuna.PingPongDelay({
        wetLevel: 0.5,
        feedback: 0.01,
        delayTimeLeft: 175,
        delayTimeRight: 100
      }),
      new tuna.Filter({
        frequency: 700,
        Q: 10,
        gain: -10,
        filterType: 'highpass',
        bypass: 0
      })
    ]

    this.gainNode = new tuna.Gain({
      gain: store.state.settings.audioVolume
    })

    effects.push(this.gainNode)

    for (let i = 0; i < effects.length - 1; i++) {
      effects[i].connect(effects[i + 1])
    }

    this.gainNode.connect(this.context.destination)

    this.output = effects[0]
  }

  setVolume(gain: number) {
    if (!this.gainNode) {
      return
    }

    this.gainNode.gain.value = gain
  }

  async play(
    frequency?: number,
    gain?: number,
    fadeOut?: number,
    delay?: number,
    fadeIn?: number,
    holdDuration?: number,
    osc?: OscillatorType,
    startGain?: number,
    endGain?: number
  ) {
    if (!this.context || this.context.state !== 'running') {
      return
    }

    let time = this.getNextTime(delay)

    setTimeout(
      () => {
        if (!this.context) {
          return
        }

        time = this.context.currentTime

        const source = this.context.createOscillator()
        const gainNode = this.context.createGain()
        source.frequency.value = frequency
        source.type = osc

        gainNode.connect(this.output)
        source.connect(gainNode)

        this.fade(
          source,
          gainNode,
          time,
          gain,
          startGain,
          fadeIn,
          holdDuration,
          fadeOut,
          endGain
        )
      },
      (time - this.context.currentTime) * 1000
    )
  }

  fade(
    source: OscillatorNode | AudioBufferSourceNode,
    gainNode,
    time,
    gain,
    startGain,
    fadeIn,
    holdDuration,
    fadeOut,
    endGain,
    startTime?
  ) {
    source.onended = () => {
      gainNode.disconnect()
      source.onended = null
      this.count--
    }

    if (fadeIn) {
      gainNode.gain.setValueAtTime(startGain, time)

      gainNode.gain.exponentialRampToValueAtTime(gain, time + fadeIn)

      if (fadeOut) {
        gainNode.gain.setValueAtTime(gain, time + fadeIn + holdDuration)

        setTimeout(
          () => {
            gainNode.gain.exponentialRampToValueAtTime(
              endGain,
              time + fadeIn + holdDuration + fadeOut
            )
          },
          (fadeIn + holdDuration) * 1000
        )
      }
    } else {
      gainNode.gain.setValueAtTime(gain, time)

      if (fadeOut) {
        gainNode.gain.exponentialRampToValueAtTime(
          endGain,
          time + fadeIn + holdDuration + fadeOut
        )
      }
    }

    if (typeof startTime !== 'undefined') {
      source.start(time, startTime)
    } else {
      source.start(time)
    }

    source.stop(time + fadeIn + holdDuration + fadeOut)
  }

  getNextTime(delay) {
    let cueTime = 0

    if (!this.minTime) {
      this.minTime = this.context.currentTime
    } else {
      this.minTime = Math.max(this.minTime, this.context.currentTime)
      if (!delay && this.count) {
        cueTime =
          this.count > 10
            ? this.count > 20
              ? this.count > 100
                ? 0.01
                : 0.02
              : 0.04
            : 0.08
      }
    }

    if (!cueTime && !delay) {
      cueTime = 0.08
    }

    const time = this.minTime + cueTime + delay

    this.minTime += cueTime
    this.count++

    return time
  }

  reconnect() {
    this.disconnect()
    this.connect()
  }

  /**
   * Browsers only allow audio after a user gesture (no permission prompt exists):
   * ask the user to click anywhere, then resume the context on the first
   * click / tap / key press.
   */
  waitForUserGesture() {
    const events = ['pointerdown', 'touchend', 'keydown', 'click']

    const release = () => {
      for (const event of events) {
        window.removeEventListener(event, resume, true)
      }

      this.releaseUserGesture = null
    }

    const resume = async () => {
      if (!this.context || !store.state.settings.useAudio) {
        release()
        return
      }

      try {
        await this.context.resume()
      } catch (error) {
        console.debug('[sfx] AudioContext resume failed', error)
      }

      if (this.context && this.context.state === 'running') {
        release()

        store.dispatch('app/showNotice', {
          id: 'audio',
          type: 'success',
          title: 'Sound enabled 🔊'
        })
      }
    }

    if (this.releaseUserGesture) {
      this.releaseUserGesture()
    }

    for (const event of events) {
      window.addEventListener(event, resume, true)
    }

    this.releaseUserGesture = release

    store.dispatch('app/showNotice', {
      id: 'audio',
      type: 'info',
      title: 'Click anywhere to enable sound 🔊',
      timeout: 0
    })
  }

  disconnect() {
    console.log(`[sfx] disconnect`)

    if (this.releaseUserGesture) {
      this.releaseUserGesture()
    }

    if (this.context && this.context.state !== 'closed') {
      console.debug(`[sfx] close context`)
      this.context.close()
    }

    if (this.output) {
      this.output.disconnect()
    }

    this.context = null

    this.output = null

    store.dispatch('app/showNotice', {
      id: 'audio',
      title: 'Audio disabled 🔇'
    })
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async buildAudioFunction(
    litteral,
    side,
    frequencyMultiplier: number = null,
    gainMultiplier: number = null,
    test = false
  ) {
    litteral = `'use strict'; 
    var gain = Math.sqrt(ratio);
    ${litteral}`

    const FUNCTION_LOOKUP_REGEX = /play\(/g
    let functionMatch = null

    if (gainMultiplier === null) {
      gainMultiplier = 1
    }

    try {
      do {
        if ((functionMatch = FUNCTION_LOOKUP_REGEX.exec(litteral))) {
          const originalParameters = litteral.slice(
            functionMatch.index + functionMatch[0].length,
            findClosingBracketMatchIndex(
              litteral,
              functionMatch.index + functionMatch[0].length - 1
            )
          )

          const functionArguments = parseFunctionArguments(originalParameters)

          if (!functionArguments) {
            throw new Error(
              'Invalid argument(s) for ' + functionMatch[0] + ' function'
            )
          }

          const defaultArguments = Object.values(audioDefaultParameters.play)

          for (let i = 0; i < defaultArguments.length; i++) {
            let argumentValue = defaultArguments[i]
            if (typeof functionArguments[i] !== 'undefined') {
              if (typeof functionArguments[i] === 'string') {
                functionArguments[i] = functionArguments[i].trim()

                const stringProvided = /^('|").*('|")$/.test(
                  functionArguments[i]
                )
                const defaultExpectedString = /^('|").*('|")$/.test(
                  defaultArguments[i] as any
                )

                if (stringProvided && !defaultExpectedString) {
                  functionArguments[i] = defaultArguments[i]
                } else if (!stringProvided && defaultExpectedString) {
                  functionArguments[i] = `'${functionArguments[i]}'`
                }
              }

              try {
                argumentValue = JSON.parse(functionArguments[i])
              } catch (error) {
                argumentValue = functionArguments[i]
              }

              if (argumentValue === null || argumentValue === '') {
                argumentValue = defaultArguments[i]
              }
            }

            if (argumentValue === null) {
              functionArguments[i] = 'null'
            } else {
              functionArguments[i] = argumentValue
            }
          }

          if (
            +functionArguments[0] &&
            frequencyMultiplier &&
            frequencyMultiplier !== 1
          ) {
            functionArguments[0] *= frequencyMultiplier
          }

          // volume: multiply the gain argument (once)
          if (gainMultiplier && gainMultiplier !== 1) {
            if (+functionArguments[1]) {
              functionArguments[1] *= gainMultiplier
            } else {
              functionArguments[1] =
                gainMultiplier + '*(' + functionArguments[1] + ')'
            }
          }

          const finalParameters = functionArguments.join(', ')

          litteral = litteral.replace(
            '(' + originalParameters + ')',
            '(' + finalParameters + ')'
          )
        }
      } while (functionMatch)

      litteral = litteral.replace(/play\(/g, 'audioService.play(')

      return new Function('audioService', 'ratio', litteral) as AudioFunction
    } catch (error) {
      console.warn('invalid audio script', litteral)

      if (test) {
        throw error
      } else {
        store.dispatch('app/showNotice', {
          id: 'audio-script-error',
          type: 'error',
          title:
            `Please check that ${side} audio script is syntactically correct.` +
            (error.message ? `<br>${error.message}` : ''),
          timeout: 60000
        })

        return new Function() as AudioFunction
      }
    }
  }
}

export default new AudioService()
