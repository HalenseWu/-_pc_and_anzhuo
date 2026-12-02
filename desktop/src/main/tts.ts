import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'

import type { TtsConfig, TtsStatus } from '../shared/types'

const DEFAULTS: TtsConfig = {
  engine: 'gpt-sovits',
  host: 'http://127.0.0.1',
  port: 9880,
  gsvRoot: '',
  gptWeights: '',
  sovitsWeights: '',
  refAudio: '',
  promptText: '',
  promptLang: 'zh',
  textLang: 'zh',
  sapiVoice: '',
  autoStart: true
}

/* 常见安装位置，首次启动时自动带上 */
const CANDIDATE_ROOTS = [
  'E:\\AI\\GPT-SoVITS-v5-20261005\\GPT-SoVITS-v2pro-20261006',
  'D:\\GPT-SoVITS',
  'E:\\GPT-SoVITS'
]

const CANDIDATE_REF_DIRS = [
  'E:\\AI翻唱\\AI双笙\\特选参考音频\\人声',
  'E:\\AI翻唱\\AI双笙\\参考音频'
]
/* 实测：这段参考音频偏闷（高频占比低），合成出来会发闷；默认改用明亮的片段 */
const BRIGHT_REF = '双笙001.wav'
const CURATED_REF_PROMPT =
  '但是我觉得，首先，如果你要从这种状态出来的话，第一步可以先尝试着去不要把他当成一个'
const OLD_SONG_REF = '双笙_陈元汐小满.mp3.reformatted_vocals.flac_0006800960_0006996160.wav'
const DULL_REF = '原生声音合集001.mp3_0004915520_0005072000.wav'
/* 推荐片段对应的文字（用户提供） */
const BRIGHT_REF_PROMPT = CURATED_REF_PROMPT

function pickCandidate(): Partial<TtsConfig> {
  const root = CANDIDATE_ROOTS.find((value) => existsSync(join(value, 'api_v2.py')))
  if (!root) return {}
  const gptDir = join(root, 'GPT_weights_v2ProPlus')
  const sovitsDir = join(root, 'SoVITS_weights_v2ProPlus')
  const gpt = existsSync(join(gptDir, '双笙001-e15.ckpt'))
    ? join(gptDir, '双笙001-e15.ckpt')
    : ''
  const sovits = existsSync(join(sovitsDir, '双笙001_e8_s352.pth'))
    ? join(sovitsDir, '双笙001_e8_s352.pth')
    : ''
  const refDir = CANDIDATE_REF_DIRS.find((value) => existsSync(value))
  const bright = refDir ? join(refDir, BRIGHT_REF) : ''
  const dull = refDir ? join(refDir, DULL_REF) : ''
  const ref = bright && existsSync(bright) ? bright : dull
  return {
    gsvRoot: root,
    gptWeights: gpt,
    sovitsWeights: sovits,
    refAudio: existsSync(ref) ? ref : '',
    ...(ref && existsSync(ref) && ref.endsWith(BRIGHT_REF) ? { promptText: BRIGHT_REF_PROMPT } : {})
  }
}

export class TtsManager {
  private readonly file: string
  private config: TtsConfig
  private child: ChildProcess | null = null
  private ready = false
  private message = '未启动'
  private starting: Promise<TtsStatus> | null = null
  private infoCache = new Map<string, { duration: number | null; brightness: number | null }>()
  /** 合成请求串行化：api_v2 单进程，多个请求同时进来会互相拖死 */
  private chain: Promise<unknown> = Promise.resolve()
  private appliedGpt = ''
  private appliedSovits = ''
  private lastError = ''

  constructor(private readonly root: string) {
    this.file = join(root, 'tts.json')
    this.config = this.load()
    const curatedDir = CANDIDATE_REF_DIRS[0]
    const curated = join(curatedDir, BRIGHT_REF)
    const oldPair =
      this.config.promptText.includes('暮景斜阳') ||
      this.config.refAudio.includes('AI双笙\\参考音频')
    const staleRef =
      !this.config.refAudio ||
      !existsSync(this.config.refAudio) ||
      this.config.refAudio.endsWith(OLD_SONG_REF) ||
      this.config.refAudio.endsWith('双笙_陈元汐小满.mp3.reformatted_vocals.flac_0006800960_0006996160.wav') ||
      oldPair
    if (staleRef && existsSync(curated)) {
      this.config.refAudio = curated
      this.config.promptText = CURATED_REF_PROMPT
      try {
        writeFileSync(this.file, JSON.stringify(this.config, null, 2), 'utf-8')
      } catch {
        /* 忽略 */
      }
    } else if (
      this.config.refAudio.endsWith(BRIGHT_REF) &&
      (!this.config.promptText.trim() || this.config.promptText.includes('暮景斜阳'))
    ) {
      this.config.promptText = CURATED_REF_PROMPT
      try {
        writeFileSync(this.file, JSON.stringify(this.config, null, 2), 'utf-8')
      } catch {
        /* 忽略 */
      }
    }
    if (this.config.refAudio.endsWith(BRIGHT_REF) && !this.config.promptText.trim()) {
      this.config.promptText = BRIGHT_REF_PROMPT
      try {
        writeFileSync(this.file, JSON.stringify(this.config, null, 2), 'utf-8')
      } catch {
        /* 忽略 */
      }
    }
    if (this.config.refAudio.endsWith(DULL_REF)) {
      const refDir = CANDIDATE_REF_DIRS.find((value) => existsSync(value))
      const bright = refDir ? join(refDir, BRIGHT_REF) : ''
      if (bright && existsSync(bright)) {
        this.config.refAudio = bright
        try {
          writeFileSync(this.file, JSON.stringify(this.config, null, 2), 'utf-8')
        } catch {
          /* 忽略 */
        }
      }
    }
  }

  private load(): TtsConfig {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf-8')) as Partial<TtsConfig>
      return { ...DEFAULTS, ...pickCandidate(), ...raw }
    } catch {
      const seeded = { ...DEFAULTS, ...pickCandidate() }
      try {
        writeFileSync(this.file, JSON.stringify(seeded, null, 2), 'utf-8')
      } catch {
        /* 目录不可写时忽略 */
      }
      return seeded
    }
  }

  getConfig(): TtsConfig {
    return { ...this.config }
  }

  setConfig(patch: Partial<TtsConfig>): TtsConfig {
    this.config = { ...this.config, ...patch }
    writeFileSync(this.file, JSON.stringify(this.config, null, 2), 'utf-8')
    return this.getConfig()
  }

  status(): TtsStatus {
    return {
      running: !!this.child && !this.child.killed,
      ready: this.ready,
      message: this.message
    }
  }

  private base(): string {
    return `${this.config.host.replace(/\/+$/, '')}:${this.config.port}`
  }

  private async waitReady(timeoutMs: number): Promise<void> {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      try {
        const response = await fetch(`${this.base()}/docs`, {
          method: 'GET',
          signal: AbortSignal.timeout(4000)
        })
        if (response.ok) return
      } catch {
        /* 还没起来 */
      }
      await new Promise((resolve) => setTimeout(resolve, 800))
    }
    throw new Error('朗读服务启动超时（120 秒）')
  }

  private async applyWeights(): Promise<void> {
    const jobs: [string, string][] = []
    if (this.config.gptWeights && this.config.gptWeights !== this.appliedGpt) {
      jobs.push(['set_gpt_weights', this.config.gptWeights])
    }
    if (this.config.sovitsWeights && this.config.sovitsWeights !== this.appliedSovits) {
      jobs.push(['set_sovits_weights', this.config.sovitsWeights])
    }
    for (const [endpoint, path] of jobs) {
      const response = await this.request(
        `/${endpoint}?weights_path=${encodeURIComponent(path)}`,
        { method: 'GET' },
        180000
      )
      if (!response.ok) throw new Error(`加载权重失败：${basename(path)}`)
      const body = (await response.json()) as { message?: string }
      if (body.message && body.message !== 'success') {
        throw new Error(`加载权重失败：${body.message}`)
      }
      if (endpoint === 'set_gpt_weights') this.appliedGpt = path
      else this.appliedSovits = path
    }
  }

  /** 带超时的 fetch，避免服务卡住时 Promise 永远不 resolve */
  private async request(path: string, init: RequestInit = {}, timeoutMs = 120000): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await fetch(`${this.base()}${path}`, { ...init, signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
  }

  /** 串行执行，保证同一时刻只有一个合成请求在跑 */
  private withLock<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task)
    this.chain = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  /** 服务没起来/已退出时重新拉起 */
  private async ensureReady(): Promise<void> {
    const alive = !!this.child && !this.child.killed
    if (this.ready && alive) return
    if (this.child) this.stop()
    this.ready = false
    this.appliedGpt = ''
    this.appliedSovits = ''
    await this.start()
    if (!this.ready) throw new Error(this.message || '朗读服务未就绪')
  }

  private restart(): void {
    this.stop()
    this.appliedGpt = ''
    this.appliedSovits = ''
  }

  /** 扫描 GPT / SoVITS 权重与参考音频，供设置里下拉选择 */
  scanModels(): { gpt: string[]; sovits: string[]; refs: string[] } {
    const gpt: string[] = []
    const sovits: string[] = []
    const refs: string[] = []
    const root = this.config.gsvRoot
    const collect = (dir: string, exts: string[], out: string[], depth = 2): void => {
      if (!existsSync(dir) || depth < 0) return
      let entries: import('node:fs').Dirent[] = []
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) collect(full, exts, out, depth - 1)
        else if (exts.includes(extname(entry.name).toLowerCase())) out.push(full)
      }
    }
    if (root) {
      collect(join(root, 'GPT_weights_v2ProPlus'), ['.ckpt'], gpt)
      collect(join(root, 'GPT_weights_v2Pro'), ['.ckpt'], gpt)
      collect(join(root, 'GPT_weights_v2'), ['.ckpt'], gpt)
      collect(join(root, 'GPT_weights'), ['.ckpt'], gpt)
      collect(join(root, 'SoVITS_weights_v2ProPlus'), ['.pth'], sovits)
      collect(join(root, 'SoVITS_weights_v2Pro'), ['.pth'], sovits)
      collect(join(root, 'SoVITS_weights_v2'), ['.pth'], sovits)
      collect(join(root, 'SoVITS_weights'), ['.pth'], sovits)
      /* 兜底：有些安装把权重放在根目录下 */
      if (gpt.length === 0) collect(root, ['.ckpt'], gpt, 1)
      if (sovits.length === 0) collect(root, ['.pth'], sovits, 1)
    }
    for (const dir of CANDIDATE_REF_DIRS) collect(dir, ['.wav', '.mp3', '.flac', '.m4a'], refs)
    if (this.config.refAudio && existsSync(this.config.refAudio) && !refs.includes(this.config.refAudio)) {
      refs.unshift(this.config.refAudio)
    }
    return { gpt: gpt.sort(), sovits: sovits.sort(), refs: refs.sort() }
  }

  /** 判断合成结果是不是"几乎没声音"（模型偶尔会吐出一段静音） */
  private isSilentWav(data: Uint8Array, text: string): boolean {
    if (data.length < 44) return true
    const header = Buffer.from(data.buffer, data.byteOffset, Math.min(data.length, 44))
    const sampleRate = header.readUInt32LE(24) || 32000
    const expect = Math.max(0.25, Math.min(3, text.trim().length * 0.08))
    /* 16bit PCM：数据量 / (采样率 × 2) = 时长 */
    let dataBytes = data.length - 44
    for (let i = 12; i < Math.min(header.length - 8, 200); i += 1) {
      if (header.toString('latin1', i, i + 4) === 'data') {
        dataBytes = header.readUInt32LE(i + 4) || dataBytes
        break
      }
    }
    const duration = dataBytes / (sampleRate * 2)
    if (duration < expect) return true
    let peak = 0
    const step = Math.max(2, Math.floor(dataBytes / 2000)) & ~1
    for (let offset = 44; offset + 1 < data.length; offset += step) {
      const value = Math.abs(data[offset] | (data[offset + 1] << 8))
      if (value > peak) peak = value
    }
    return peak < 400
  }

  private friendlyError(error: unknown): Error {
    const message = error instanceof Error ? error.message : String(error)
    if (/aborted|abort/i.test(message)) return new Error('合成超时（服务长时间无响应，已自动重启）')
    if (/fetch failed|ECONNREFUSED|ECONNRESET|socket hang up/i.test(message)) {
      return new Error('朗读服务连接中断（已尝试自动重启）')
    }
    return error instanceof Error ? error : new Error(message)
  }

  async start(): Promise<TtsStatus> {
    if (this.ready) return this.status()
    if (this.starting) return this.starting
    this.starting = this.doStart().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private async doStart(): Promise<TtsStatus> {
    const { gsvRoot, port } = this.config
    if (!gsvRoot || !existsSync(join(gsvRoot, 'api_v2.py'))) {
      this.message = '未找到 GPT-SoVITS 目录（缺少 api_v2.py）'
      return this.status()
    }
    const python = join(gsvRoot, 'runtime', 'python.exe')
    if (!existsSync(python)) {
      this.message = '未找到 runtime\\python.exe'
      return this.status()
    }

    /* 端口上已经有服务在跑（上次残留或用户手动启动）：直接复用，避免重复起进程 */
    try {
      const alive = await fetch(`${this.base()}/docs`, { signal: AbortSignal.timeout(1500) })
      if (alive.ok) {
        this.message = '正在加载权重…'
        await this.applyWeights()
        this.ready = true
        this.message = '就绪'
        return this.status()
      }
    } catch {
      /* 端口没服务，正常启动 */
    }

    this.message = '正在启动朗读服务…'
    this.child = spawn(python, [join(gsvRoot, 'api_v2.py'), '-a', '127.0.0.1', '-p', String(port)], {
      cwd: gsvRoot,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true
    })
    this.child.on('exit', () => {
      this.child = null
      this.ready = false
      if (this.message === '就绪') this.message = '服务已退出'
    })

    try {
      await this.waitReady(120000)
      this.message = '正在加载权重…'
      await this.applyWeights()
      this.ready = true
      this.message = '就绪'
    } catch (error) {
      this.ready = false
      this.message = error instanceof Error ? error.message : String(error)
    }
    return this.status()
  }

  stop(): TtsStatus {
    if (this.child) {
      this.child.kill()
      this.child = null
    }
    this.ready = false
    this.message = '已停止'
    return this.status()
  }

  /** 参考音频先做响度归一化（参考太轻会让合成出来又小又闷） */
  private async prepareRef(): Promise<string> {
    const source = this.config.refAudio
    if (!source || !existsSync(source)) return source
    const stamp = String(existsSync(source) ? statSync(source).mtimeMs : Date.now())
    const target = join(this.root, 'tts-ref-normalized.wav')
    const marker = join(this.root, 'tts-ref-normalized.json')
    try {
      const meta = JSON.parse(readFileSync(marker, 'utf-8')) as { source?: string; stamp?: string }
      if (meta.source === source && meta.stamp === stamp && existsSync(target)) return target
    } catch {
      /* 需要重新生成 */
    }
    const ffmpeg = existsSync(join(this.config.gsvRoot, 'runtime', 'ffmpeg.exe'))
      ? join(this.config.gsvRoot, 'runtime', 'ffmpeg.exe')
      : 'ffmpeg'
    await new Promise<void>((resolve, reject) => {
      execFile(
        ffmpeg,
        ['-hide_banner', '-loglevel', 'error', '-y', '-i', source, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '32000', '-ac', '1', target],
        { windowsHide: true, timeout: 30000 },
        (error) => (error ? reject(error) : resolve())
      )
    })
    writeFileSync(marker, JSON.stringify({ source, stamp }), 'utf-8')
    return target
  }

  async synthesize(text: string, speed: number): Promise<Uint8Array> {
    if (this.config.engine === 'sapi') return this.speakSapi(text, speed)
    const trimmed = text.trim()
    if (!trimmed) throw new Error('空文本，跳过')

    return this.withLock(async () => {
      let lastError: unknown = null
      let split = 'cut5'
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await this.ensureReady()
          await this.applyWeights()
          const refPath = await this.prepareRef().catch(() => this.config.refAudio)
          /* 超时按字数放宽：最多 3 分钟 */
          const timeout = Math.min(180000, 45000 + trimmed.length * 120)
          const response = await this.request(
            '/tts',
            {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                text: trimmed,
                text_lang: this.config.textLang,
                ref_audio_path: refPath,
                prompt_text: this.config.promptText,
                prompt_lang: this.config.promptLang,
                text_split_method: split,
                speed_factor: 1,
                media_type: 'wav',
                streaming_mode: false
              })
            },
            timeout
          )
          if (!response.ok) {
            const detail = await response.text().catch(() => '')
            throw new Error(`合成失败（${response.status}）${detail.slice(0, 120)}`)
          }
          const data = new Uint8Array(await response.arrayBuffer())
          if (this.isSilentWav(data, trimmed)) {
            /* 模型偶尔吐静音：第一轮换成不切分重试，第二轮明确报错让前端跳过这句 */
            if (attempt === 0) {
              split = 'cut0'
              lastError = new Error('合成结果没有声音，正在重试')
              continue
            }
            throw new Error('这句合成出来没有声音（已跳过）')
          }
          this.lastError = ''
          return data
        } catch (error) {
          lastError = error
          const message = error instanceof Error ? error.message : String(error)
          if (/没有声音|空文本/.test(message)) break
          /* 连接断开/超时：重启服务后重试一次 */
          this.restart()
          await new Promise((resolve) => setTimeout(resolve, 1200))
        }
      }
      this.lastError = lastError instanceof Error ? lastError.message : String(lastError)
      throw this.friendlyError(lastError)
    })
  }

  private async speakSapi(text: string, speed: number): Promise<Uint8Array> {
    const dir = mkdtempSync(join(tmpdir(), 'wuya-tts-'))
    const wav = join(dir, 'out.wav')
    const txt = join(dir, 'in.txt')
    writeFileSync(txt, text, 'utf-8')
    const rate = Math.max(-10, Math.min(10, Math.round((speed - 1) * 10)))
    const voice = this.config.sapiVoice
    const script = [
      'Add-Type -AssemblyName System.Speech',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      voice ? `$s.SelectVoice('${voice.replace(/'/g, "''")}')` : '',
      `$s.Rate = ${rate}`,
      `$s.SetOutputToWaveFile('${wav.replace(/'/g, "''")}')`,
      `$s.Speak([IO.File]::ReadAllText('${txt.replace(/'/g, "''")}', [Text.Encoding]::UTF8))`,
      '$s.Dispose()'
    ]
      .filter(Boolean)
      .join('; ')

    try {
      await new Promise<void>((resolve, reject) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', script],
          { windowsHide: true, timeout: 30000 },
          (error) => (error ? reject(error) : resolve())
        )
      })
      return new Uint8Array(readFileSync(wav))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  async listVoices(): Promise<string[]> {
    const script =
      'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }'
    try {
      const output = await new Promise<string>((resolve, reject) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', script],
          { windowsHide: true, timeout: 15000, encoding: 'utf8' },
          (error, stdout) => (error ? reject(error) : resolve(stdout))
        )
      })
      return output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    } catch {
      return []
    }
  }

  private async ffmpegRms(path: string, highpass: boolean): Promise<number | null> {
    const ffmpeg = existsSync(join(this.config.gsvRoot, 'runtime', 'ffmpeg.exe'))
      ? join(this.config.gsvRoot, 'runtime', 'ffmpeg.exe')
      : 'ffmpeg'
    const filter = highpass ? 'highpass=f=3000,astats=metadata=0:reset=0' : 'astats=metadata=0:reset=0'
    try {
      const output = await new Promise<string>((resolve, reject) => {
        execFile(
          ffmpeg,
          ['-hide_banner', '-nostats', '-i', path, '-af', filter, '-f', 'null', '-'],
          { windowsHide: true, timeout: 20000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
          (error, stdout, stderr) => (error && !stderr ? reject(error) : resolve(stderr || stdout))
        )
      })
      const match = output.match(/RMS level dB:\s*(-?[\d.]+)/)
      return match ? Number(match[1]) : null
    } catch {
      return null
    }
  }

  /** 推荐的明亮参考音频（不存在则 null） */
  suggestRef(): string | null {
    const dir = CANDIDATE_REF_DIRS.find((value) => existsSync(value))
    if (!dir) return null
    const path = join(dir, BRIGHT_REF)
    return existsSync(path) ? path : null
  }

  /** 参考音频信息：时长 + 高频占比（相对总 RMS 的 dB，越高越明亮） */
  async audioInfo(path: string): Promise<{ duration: number | null; brightness: number | null }> {
    const cached = this.infoCache.get(path)
    if (cached) return cached
    const duration = await this.audioDuration(path)
    const total = await this.ffmpegRms(path, false)
    const high = await this.ffmpegRms(path, true)
    const brightness = total !== null && high !== null ? Math.round((high - total) * 10) / 10 : null
    const result = { duration, brightness }
    this.infoCache.set(path, result)
    return result
  }

  /** 参考音频时长（秒），失败返回 null */
  async audioDuration(path: string): Promise<number | null> {
    const ffprobe = join(this.config.gsvRoot, 'runtime', 'ffprobe.exe')
    const probe = existsSync(ffprobe) ? ffprobe : 'ffprobe'
    try {
      const output = await new Promise<string>((resolve, reject) => {
        execFile(
          probe,
          ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', path],
          { windowsHide: true, timeout: 15000, encoding: 'utf8' },
          (error, stdout) => (error ? reject(error) : resolve(stdout))
        )
      })
      const value = Number(output.trim())
      return Number.isFinite(value) ? value : null
    } catch {
      return null
    }
  }

  dispose(): void {
    this.stop()
  }
}
