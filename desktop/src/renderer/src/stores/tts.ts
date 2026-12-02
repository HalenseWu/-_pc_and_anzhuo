import { create } from 'zustand'
import type { ReadChapter, TtsConfig, TtsStatus } from '../../../shared/types'
import { useReader } from './reader'

export interface TtsUnit {
  text: string
  block: number
}

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2]

let session = 0
let queue: TtsUnit[] = []
let cursor = 0
let audioEl: HTMLAudioElement | null = null
let onEnded: (() => Promise<TtsUnit[] | null>) | null = null
const cache = new Map<number, Promise<Uint8Array>>()

interface TtsState {
  config: TtsConfig | null
  status: TtsStatus | null
  playing: boolean
  paused: boolean
  speaking: TtsUnit | null
  progress: number
  follow: boolean
  error: string | null
  speed: number
  load: () => Promise<void>
  patch: (value: Partial<TtsConfig>) => Promise<void>
  refreshStatus: () => Promise<void>
  startService: () => Promise<void>
  stopService: () => Promise<void>
  testVoice: () => Promise<void>
  setSpeed: (value: number) => void
  setFollow: (value: boolean) => void
  speak: (units: TtsUnit[], next?: () => Promise<TtsUnit[] | null>) => void
  readFrom: (startBlock: number) => void
  pause: () => void
  resume: () => void
  stop: () => void
}

/** 把段落切成句子，避免一句合成失败就丢掉整段，也方便边读边预取 */
function splitSentences(text: string, maxLen = 60): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const parts = clean.match(/[^。！？；…!?;]+[。！？；…!?;]*/g) ?? [clean]
  const out: string[] = []
  for (const part of parts) {
    let rest = part.trim()
    while (rest.length > maxLen) {
      const cut = rest.lastIndexOf('，', maxLen)
      const index = cut > 10 ? cut + 1 : maxLen
      out.push(rest.slice(0, index))
      rest = rest.slice(index)
    }
    if (rest) out.push(rest)
  }
  return out.filter(Boolean)
}

const SYNTH_TIMEOUT = 200000

/** Electron 会把 IPC 错误包一层，显示前去掉 */
function cleanError(message: string): string {
  return message
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
}

async function synth(text: string, speed: number): Promise<Uint8Array> {
  const task = window.wuya!.tts.synthesize(text, speed)
  return Promise.race([
    task,
    new Promise<Uint8Array>((_, reject) =>
      setTimeout(() => reject(new Error('合成超时，已跳过这句')), SYNTH_TIMEOUT)
    )
  ])
}


function playBuffer(
  data: Uint8Array,
  speed: number,
  onProgress?: (value: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([data as unknown as BlobPart], { type: 'audio/wav' })
    const url = URL.createObjectURL(blob)
    const el = new Audio(url)
    audioEl = el
    el.playbackRate = speed
    const done = (): void => {
      URL.revokeObjectURL(url)
      if (audioEl === el) audioEl = null
      resolve()
    }
    el.ontimeupdate = () => {
      if (el.duration && onProgress) onProgress(Math.min(1, el.currentTime / el.duration))
    }
    el.onended = done
    el.onerror = () => {
      URL.revokeObjectURL(url)
      if (audioEl === el) audioEl = null
      reject(new Error('音频播放失败'))
    }
    void el.play().catch((error) => {
      URL.revokeObjectURL(url)
      reject(error instanceof Error ? error : new Error(String(error)))
    })
  })
}

export const useTts = create<TtsState>((set, get) => {
  const getBuffer = (index: number): Promise<Uint8Array> => {
    if (index >= queue.length) return Promise.reject(new Error('朗读结束'))
    const hit = cache.get(index)
    if (hit) return hit
    const speed = get().speed
    const task = synth(queue[index].text, speed)
    cache.set(index, task)
    return task
  }

  const run = async (id: number): Promise<void> => {
    while (id === session) {
      if (cursor >= queue.length) {
        if (onEnded) {
          const more = await onEnded().catch(() => null)
          if (id !== session) return
          if (more && more.length > 0) {
            queue = more
            cursor = 0
            cache.clear()
            continue
          }
        }
        set({ playing: false, speaking: null, paused: false })
        return
      }
      const unit = queue[cursor]
      set({ speaking: unit, progress: 0 })
      try {
        const data = await getBuffer(cursor)
        if (id !== session) return
        void getBuffer(cursor + 1).catch(() => undefined)
        await playBuffer(data, get().speed, (value) => set({ progress: value }))
        if (get().error) set({ error: null })
      } catch (error) {
        if (id !== session) return
        const message = cleanError(error instanceof Error ? error.message : String(error))
        /* 单句失败不终止整场朗读：记一笔、清掉缓存、跳到下一句 */
        cache.delete(cursor)
        const soft = /没有声音|超时|跳过|空文本/.test(message)
        set({ error: soft ? `${message}（继续读下一句）` : message })
        if (!soft) {
          set({ playing: false, speaking: null })
          return
        }
        cursor += 1
        continue
      }
      if (id !== session) return
      cursor += 1
    }
  }

  return {
    config: null,
    status: null,
    playing: false,
    paused: false,
    speaking: null,
    progress: 0,
    follow: true,
    error: null,
    speed: 1,

    load: async () => {
      const config = await window.wuya?.tts.config.get()
      if (config) set({ config })
      const status = await window.wuya?.tts.status()
      if (status) set({ status })
    },

    patch: async (value) => {
      const config = await window.wuya?.tts.config.set(value)
      if (config) set({ config })
      const status = await window.wuya?.tts.status()
      if (status) set({ status })
    },

    refreshStatus: async () => {
      const status = await window.wuya?.tts.status()
      if (status) set({ status })
    },

    startService: async () => {
      set({ status: { running: true, ready: false, message: '正在启动朗读服务…' } })
      const status = await window.wuya?.tts.start()
      if (status) set({ status })
      if (!status?.ready && get().config?.engine === 'gpt-sovits') {
        set({ error: status?.message ?? '朗读服务未就绪' })
      }
    },

    stopService: async () => {
      const status = await window.wuya?.tts.stop()
      if (status) set({ status })
    },

    testVoice: async () => {
      set({ error: null })
      try {
        if (!window.wuya) return
        const status = await window.wuya.tts.status()
        if (get().config?.engine === 'gpt-sovits' && !status?.ready) {
          await get().startService()
          if (!get().status?.ready) return
        }
        const data = await window.wuya.tts.synthesize('无涯朗读测试，风吹过江面。', 1)
        await playBuffer(data, 1)
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    setFollow: (value) => set({ follow: value }),

  setSpeed: (value) => {
      set({ speed: value })
      if (audioEl) audioEl.playbackRate = value
    },

    readFrom: (startBlock) => {
      /* 段落再拆成句子：单句失败只影响一句，预取也更顺 */
      const build = (chapter: ReadChapter): TtsUnit[] => {
        const units: TtsUnit[] = []
        chapter.paragraphs.forEach((text, index) => {
          const clean = text.replace(/^\[\[img:[^\]]+\]\]$/, '').trim()
          if (!clean) return
          for (const sentence of splitSentences(clean)) units.push({ text: sentence, block: index })
        })
        return units
      }

      const state = useReader.getState()
      if (!state.chapter) return
      const units = build(state.chapter).filter((unit) => unit.block >= startBlock)
      if (units.length === 0) {
        set({ error: '从这一段往后没有可朗读的文字' })
        return
      }
      get().speak(units, async () => {
        const current = useReader.getState()
        const index = current.chapters.findIndex((item) => item.id === current.chapter?.id)
        const next = current.chapters[index + 1]
        if (!next) return null
        await current.loadChapter(next.id)
        const loaded = useReader.getState().chapter
        if (!loaded || loaded.id !== next.id) return null
        return build(loaded)
      })
    },

    speak: (units, next) => {
      onEnded = next ?? null
      session += 1
      if (audioEl) {
        audioEl.pause()
        audioEl = null
      }
      cache.clear()
      queue = units.filter((unit) => unit.text.trim().length > 0)
      cursor = 0
      if (queue.length === 0) {
        set({ error: '这一章没有可朗读的文字' })
        return
      }
      set({ playing: true, paused: false, speaking: null, progress: 0, error: null })
      void run(session)
    },

    pause: () => {
      audioEl?.pause()
      set({ paused: true })
    },

    resume: () => {
      void audioEl?.play()
      set({ paused: false })
    },

    stop: () => {
      session += 1
      if (audioEl) {
        audioEl.pause()
        audioEl = null
      }
      queue = []
      cursor = 0
      cache.clear()
      onEnded = null
      set({ playing: false, paused: false, speaking: null, progress: 0 })
    }
  }
})
