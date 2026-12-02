import { spawn, type ChildProcess } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statfsSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import type {
  ChapterNode,
  ExportEstimate,
  ExportOptions,
  ExportProgress
} from '../shared/types'
import type { LibraryStore } from './library/store'
import type { TtsManager } from './tts'

const CHARS_PER_SECOND = 4.4
const SENTENCE_GAP_MS = 260
const CHAPTER_GAP_MS = 900

export interface ExportDeps {
  store: LibraryStore
  tts: TtsManager
  emit: (progress: ExportProgress) => void
  ffmpeg: () => string
}

function flattenToc(nodes: ChapterNode[]): ChapterNode[] {
  const out: ChapterNode[] = []
  for (const node of nodes) {
    if (node.children?.length) out.push(...node.children)
    else out.push(node)
  }
  return out
}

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

function sanitize(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || '未命名'
}

function bytesPerSecond(format: ExportOptions['format'], bitrate: number): number {
  if (format === 'mp3') return (bitrate * 1000) / 8
  if (format === 'flac') return 32000 * 2 * 0.55
  return 32000 * 2
}

/** 生成 32kHz 单声道 16bit 的 WAV 头 */
function wavHeader(dataBytes: number, sampleRate = 32000): Buffer {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataBytes, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataBytes, 40)
  return header
}

export class ExportManager {
  private job: {
    id: string
    options: ExportOptions
    bookTitle: string
    chapters: ChapterNode[]
    content: string
    index: number
    charsDone: number
    totalChars: number
    bytesWritten: number
    startedAt: number
    failures: { index: number; title: string; reason: string }[]
    tempDir: string
    mergedParts: string[]
  } | null = null
  private paused = false
  private canceled = false
  private running = false

  constructor(private readonly deps: ExportDeps) {}

  private settingsFile(): string {
    return join(this.deps.store.root, 'export.json')
  }

  /** 上次导出设置（界面打开时回填，尤其是输出目录） */
  defaults(): {
    outputDir: string
    format: ExportOptions['format']
    bitrate: number
    merge: boolean
    normalize: boolean
    readTitle: boolean
    speed: number
  } {
    const fallback = {
      outputDir: '',
      format: 'mp3' as const,
      bitrate: 128,
      merge: false,
      normalize: true,
      readTitle: false,
      speed: 1
    }
    try {
      const raw = JSON.parse(readFileSync(this.settingsFile(), 'utf-8')) as Partial<typeof fallback>
      return { ...fallback, ...raw }
    } catch {
      return fallback
    }
  }

  private saveDefaults(options: ExportOptions): void {
    try {
      writeFileSync(
        this.settingsFile(),
        JSON.stringify(
          {
            outputDir: options.outputDir,
            format: options.format,
            bitrate: options.bitrate,
            merge: options.merge,
            normalize: options.normalize,
            readTitle: options.readTitle,
            speed: options.speed
          },
          null,
          2
        ),
        'utf-8'
      )
    } catch {
      /* 忽略 */
    }
  }

  private chaptersFor(bookId: string, ids?: string[]): { title: string; chapters: ChapterNode[]; content: string } {
    const book = this.deps.store.get(bookId)
    if (!book) throw new Error('书籍不存在')
    const toc = this.deps.store.readTocOverride(bookId) ?? this.deps.store.readToc(bookId)
    const all = flattenToc(toc)
    const chapters = ids && ids.length > 0 ? all.filter((node) => ids.includes(node.id)) : all
    if (chapters.length === 0) throw new Error('没有可导出的章节')
    return { title: book.title, chapters, content: readFileSync(this.deps.store.contentPath(bookId), 'utf-8') }
  }

  estimate(bookId: string, ids: string[] | undefined, options: Pick<ExportOptions, 'format' | 'bitrate' | 'speed'>): ExportEstimate {
    const { chapters } = this.chaptersFor(bookId, ids)
    const chars = chapters.reduce((sum, node) => sum + Math.max(0, node.chars), 0)
    const seconds = Math.round(chars / (CHARS_PER_SECOND * Math.max(0.5, options.speed)))
    const bytes = Math.round(seconds * bytesPerSecond(options.format, options.bitrate))
    const dir = ''
    return {
      chapters: chapters.length,
      chars,
      seconds,
      bytes,
      synthSecondsLow: Math.round(seconds * 0.35),
      synthSecondsHigh: Math.round(seconds * 1.1),
      diskFree: dir ? 0 : this.diskFree(process.cwd())
    }
  }

  diskFree(dir: string): number {
    try {
      const stat = statfsSync(dir)
      return Number(stat.bavail) * Number(stat.bsize)
    } catch {
      return 0
    }
  }

  status(): { running: boolean; paused: boolean; progress: ExportProgress | null } {
    return {
      running: this.running,
      paused: this.paused,
      progress: this.job
        ? {
            phase: this.paused ? 'paused' : 'synth',
            chapterIndex: this.job.index,
            chapterTotal: this.job.chapters.length,
            chapterTitle: this.job.chapters[this.job.index]?.title ?? '',
            sentenceIndex: 0,
            sentenceTotal: 0,
            charsDone: this.job.charsDone,
            charsTotal: this.job.totalChars,
            percent: this.job.totalChars ? Math.round((this.job.charsDone / this.job.totalChars) * 100) : 0,
            elapsedMs: Date.now() - this.job.startedAt,
            etaSec: 0,
            bytesWritten: this.job.bytesWritten,
            failures: this.job.failures
          }
        : null
    }
  }

  pause(): void {
    this.paused = true
  }

  resume(): void {
    this.paused = false
  }

  cancel(): void {
    this.canceled = true
    this.paused = false
  }

  async start(options: ExportOptions): Promise<{ ok: boolean; error?: string }> {
    if (this.running) return { ok: false, error: '已有导出任务在进行' }
    if (!options.outputDir) return { ok: false, error: '请先选择输出文件夹' }
    const tts = this.deps.tts.getConfig()
    if (tts.engine !== 'sapi' && (!tts.gptWeights || !tts.sovitsWeights || !tts.refAudio)) {
      return { ok: false, error: '请先选择声音模型和参考音频' }
    }

    let chapters: ChapterNode[]
    let content: string
    let bookTitle: string
    try {
      const info = this.chaptersFor(options.bookId, options.chapterIds)
      chapters = info.chapters
      content = info.content
      bookTitle = info.title
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }

    const chars = chapters.reduce((sum, node) => sum + Math.max(0, node.chars), 0)
    const free = this.diskFree(options.outputDir)
    const needed = Math.round((chars / (CHARS_PER_SECOND * options.speed)) * bytesPerSecond(options.format, options.bitrate) * 1.1)
    if (free > 0 && needed > free) {
      return { ok: false, error: `磁盘空间不足：需要约 ${(needed / 1073741824).toFixed(1)} GB，剩余 ${(free / 1073741824).toFixed(1)} GB` }
    }

    const bookDir = join(options.outputDir, sanitize(bookTitle))
    mkdirSync(bookDir, { recursive: true })
    const tempDir = mkdtempSync(join(tmpdir(), 'wuya-export-'))

    this.job = {
      id: `e${Date.now()}`,
      options,
      bookTitle,
      chapters,
      content,
      index: 0,
      charsDone: 0,
      totalChars: chars,
      bytesWritten: 0,
      startedAt: Date.now(),
      failures: [],
      tempDir,
      mergedParts: []
    }
    this.saveDefaults(options)
    this.paused = false
    this.canceled = false
    this.running = true
    void this.runLoop().catch(() => undefined)
    return { ok: true }
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms))
  }

  private async waitWhilePaused(): Promise<boolean> {
    while (this.paused && !this.canceled) await this.sleep(300)
    return !this.canceled
  }

  private async runLoop(): Promise<void> {
    const job = this.job!
    const width = String(job.chapters.length).length
    try {
      for (let i = 0; i < job.chapters.length; i += 1) {
        if (this.canceled) break
        if (!(await this.waitWhilePaused())) break
        job.index = i
        const node = job.chapters[i]
        const raw = job.content.slice(node.start, node.end)
        const text = job.options.readTitle ? `${node.title}。\n${raw}` : raw
        try {
          const file = await this.renderChapter(i, node, text, width)
          job.bytesWritten += this.fileSize(file)
          if (job.options.merge) job.mergedParts.push(file)
        } catch (error) {
          job.failures.push({
            index: i,
            title: node.title,
            reason: error instanceof Error ? error.message : String(error)
          })
          this.emit('encode', i, 0, 0, `第 ${i + 1} 章失败：${node.title}`)
        }
        job.charsDone += node.chars
        this.emit('encode', i + 1, 0, 0, `完成 ${i + 1}/${job.chapters.length}`)
      }

      if (!this.canceled && job.options.merge && job.mergedParts.length > 0) {
        this.emit('merge', job.chapters.length, 0, 0, '正在合并为单文件…')
        await this.mergeAll()
      }

      this.emit(this.canceled ? 'error' : 'done', job.chapters.length, 0, 0, this.canceled ? '已取消' : '导出完成')
    } finally {
      this.running = false
      if (this.canceled || job.options.merge) {
        try {
          rmSync(job.tempDir, { recursive: true, force: true })
        } catch {
          /* 忽略 */
        }
      }
    }
  }

  private fileSize(path: string): number {
    try {
      return readFileSync(path).length
    } catch {
      return 0
    }
  }

  private emit(
    phase: ExportProgress['phase'],
    chapterIndex: number,
    sentenceIndex: number,
    sentenceTotal: number,
    message: string
  ): void {
    const job = this.job
    if (!job) return
    const elapsed = Date.now() - job.startedAt
    const doneChars = Math.max(1, job.charsDone)
    const etaSec =
      job.charsDone > 0 ? Math.round(((job.totalChars - job.charsDone) / job.charsDone) * (elapsed / 1000)) : 0
    this.deps.emit({
      phase,
      chapterIndex,
      chapterTotal: job.chapters.length,
      chapterTitle: job.chapters[Math.min(chapterIndex, job.chapters.length - 1)]?.title ?? '',
      sentenceIndex,
      sentenceTotal,
      charsDone: job.charsDone,
      charsTotal: job.totalChars,
      percent: Math.min(100, Math.round((job.charsDone / Math.max(1, job.totalChars)) * 100)),
      elapsedMs: elapsed,
      etaSec,
      bytesWritten: job.bytesWritten,
      message,
      failures: job.failures
    })
    void doneChars
  }

  /** 合成一章 → 写文件，返回文件路径 */
  private async renderChapter(index: number, node: ChapterNode, text: string, width: number): Promise<string> {
    const job = this.job!
    const sentences = splitSentences(text)
    const pcmFile = join(job.tempDir, `ch-${index}.pcm`)
    const pcm = Buffer.alloc(0)
    const parts: Buffer[] = []
    for (let s = 0; s < sentences.length; s += 1) {
      if (this.canceled) throw new Error('已取消')
      if (!(await this.waitWhilePaused())) throw new Error('已取消')
      const data = await this.deps.tts.synthesize(sentences[s], job.options.speed)
      parts.push(this.wavToPcm32k(Buffer.from(data)))
      if (s % 8 === 0) this.emit('synth', index, s, sentences.length, `第 ${index + 1} 章 ${s + 1}/${sentences.length} 句`)
      if (SENTENCE_GAP_MS > 0) parts.push(Buffer.alloc((SENTENCE_GAP_MS / 1000) * 32000 * 2))
    }
    const all = Buffer.concat(parts.length > 0 ? parts : [pcm])
    writeFileSync(pcmFile, all)
    const chapterWav = join(job.tempDir, `ch-${index}.wav`)
    writeFileSync(chapterWav, Buffer.concat([wavHeader(all.length), all]))

    const name = `${String(index + 1).padStart(width, '0')} ${sanitize(node.title)}`
    const ext = job.options.format
    const bookDir = join(job.options.outputDir, sanitize(job.bookTitle))
    const target = join(bookDir, `${name}.${ext}`)
    const tmpOut = job.options.merge ? join(job.tempDir, `part-${index}.${ext}`) : target

    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', chapterWav]
    if (job.options.normalize) args.push('-af', 'loudnorm=I=-16:TP=-1.5:LRA=11')
    if (job.options.format === 'mp3') {
      args.push('-c:a', 'libmp3lame', '-b:a', `${job.options.bitrate}k`, '-ar', '44100', '-ac', '1')
    } else if (job.options.format === 'flac') {
      args.push('-c:a', 'flac', '-ar', '32000', '-ac', '1')
    } else {
      args.push('-c:a', 'pcm_s16le', '-ar', '32000', '-ac', '1')
    }
    args.push(tmpOut)
    await this.runFfmpeg(args)
    if (job.options.merge) return tmpOut
    return target
  }

  /** 把任意采样率/声道的 wav 转成 32k 单声道 PCM（调用 ffmpeg） */
  private wavToPcm32k(data: Buffer): Buffer {
    /* 已经是 32k 单声道 16bit 的常见情况：直接去头 */
    if (data.length > 44 && data.readUInt32LE(24) === 32000 && data.readUInt16LE(22) === 1) {
      return data.subarray(44)
    }
    /* 其它情况交给 ffmpeg 同步转换（罕见） */
    const dir = mkdtempSync(join(tmpdir(), 'wuya-pcm-'))
    const src = join(dir, 'in.wav')
    const dst = join(dir, 'out.pcm')
    writeFileSync(src, data)
    try {
      const { execFileSync } = require('node:child_process') as typeof import('node:child_process')
      execFileSync(
        this.deps.ffmpeg(),
        ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-f', 's16le', '-ar', '32000', '-ac', '1', dst],
        { windowsHide: true, timeout: 60000 }
      )
      return readFileSync(dst)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  private runFfmpeg(args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const child: ChildProcess = spawn(this.deps.ffmpeg(), args, { windowsHide: true })
      child.on('error', reject)
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg 退出码 ${code}`))))
    })
  }

  private async mergeAll(): Promise<void> {
    const job = this.job!
    const ext = job.options.format
    const listFile = join(job.tempDir, 'parts.txt')
    writeFileSync(listFile, job.mergedParts.map((path) => `file '${path.replace(/\\/g, '/')}'`).join('\n'), 'utf-8')
    const target = join(job.options.outputDir, `${sanitize(job.bookTitle)}.${ext}`)
    await this.runFfmpeg([
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFile,
      '-c',
      'copy',
      target
    ])
    job.bytesWritten = this.fileSize(target)
    void basename(target)
  }
}
