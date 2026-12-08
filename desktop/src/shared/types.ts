export type BookFormat = 'TXT' | 'EPUB' | 'PDF'

export interface ChapterNode {
  id: string
  title: string
  /** 1 = 卷，2 = 章 */
  level: 1 | 2
  /** 在 content.txt 中的字符偏移（含） */
  start: number
  /** 字符偏移（不含） */
  end: number
  chars: number
  children?: ChapterNode[]
}

export interface ReadAnchor {
  /** 章内段落序号（0 起） */
  block: number
  /** 段内字符偏移 */
  offset: number
}

export interface BookMeta {
  id: string
  title: string
  author: string
  format: BookFormat
  sourcePath: string
  sourceSize: number
  sourceMtime: number
  sourceHash: string
  totalChars: number
  chapterCount: number
  /** PDF 专用：总页数，其他格式为 0 */
  pageCount: number
  volumeCount: number
  encoding: string
  addedAt: number
  updatedAt: number
  lastReadAt: number | null
  /** 0–100 */
  progress: number
  currentChapterId: string | null
  anchor: ReadAnchor | null
  cover: [string, string]
  /** 真实封面文件名（相对 images 目录），没有则为 null */
  coverImage: string | null
  /** 旧版自由分组名（已迁移为标签，保留字段兼容旧数据） */
  group?: string | null
  /** 衍生分组 id（小说/专业书籍/自定义），null 表示未分类 */
  category?: string | null
  /** 标签 */
  tags: string[]
}

export interface LibraryIndex {
  /** 1 = 旧版自由分组；2 = 基础分组 + 衍生分组 + 标签 */
  version: 1 | 2
  books: BookMeta[]
}

export type SuspiciousKind = 'short' | 'duplicate' | 'gap' | 'fallback'

export interface SuspiciousItem {
  chapterId: string
  title: string
  kind: SuspiciousKind
  detail: string
}

export interface ParseReport {
  encoding: string
  encodingConfidence: number
  totalChars: number
  volumeCount: number
  chapterCount: number
  elapsedMs: number
  suspicious: SuspiciousItem[]
  fallback: boolean
}

export type ImportPhase = 'hash' | 'decode' | 'clean' | 'chapters' | 'write' | 'done' | 'error'

export interface ImportProgress {
  taskId: string
  file: string
  fileName: string
  phase: ImportPhase
  percent: number
  message?: string
}

export interface ImportResult {
  ok: boolean
  book?: BookMeta
  skipped?: 'duplicate'
  error?: string
}

export interface ReadChapter {
  id: string
  title: string
  volumeTitle: string | null
  index: number
  total: number
  paragraphs: string[]
  /** 每段相对本章开头的字符偏移，用于定位搜索命中 */
  starts: number[]
}

export interface Bookmark {
  id: string
  chapterId: string
  chapterTitle: string
  anchor: ReadAnchor
  excerpt: string
  createdAt: number
}

export interface Note {
  id: string
  chapterId: string
  chapterTitle: string
  anchor: ReadAnchor
  quote: string
  text: string
  createdAt: number
}

export interface Marks {
  bookmarks: Bookmark[]
  notes: Note[]
}

export interface SearchHit {
  chapterId: string
  chapterTitle: string
  /** 相对本章开头的字符偏移 */
  offsetInChapter: number
  excerpt: string
  matchStart: number
  matchLength: number
}
export interface LibrarySearchGroup {
  bookId: string
  title: string
  author: string
  format: string
  hits: SearchHit[]
}
export interface StatsDay {
  date: string
  seconds: number
  chars: number
  minutes: Record<string, { s: number; c: number }>
}

export interface StatsBook {
  bookId: string
  title: string
  seconds: number
  chars: number
}

export interface StatsSnapshot {
  days: StatsDay[]
  today: StatsDay | null
  books: StatsBook[]
  streak: number
  totalSeconds: number
  totalChars: number
}

export interface TtsConfig {
  engine: 'gpt-sovits' | 'sapi'
  host: string
  port: number
  gsvRoot: string
  gptWeights: string
  sovitsWeights: string
  refAudio: string
  promptText: string
  promptLang: string
  textLang: string
  sapiVoice: string
  autoStart: boolean
}

export interface TtsStatus {
  running: boolean
  ready: boolean
  message: string
}
/* ---------- 音频导出 ---------- */

export type ExportFormat = 'mp3' | 'wav' | 'flac'

export interface ExportOptions {
  bookId: string
  /** 为空表示整本 */
  chapterIds?: string[]
  outputDir: string
  format: ExportFormat
  /** mp3 码率 kbps */
  bitrate: number
  /** 合并为单文件 */
  merge: boolean
  /** 响度归一化 */
  normalize: boolean
  /** 每章开头朗读章节标题 */
  readTitle: boolean
  speed: number
}

export interface ExportEstimate {
  chapters: number
  chars: number
  seconds: number
  bytes: number
  synthSecondsLow: number
  synthSecondsHigh: number
  diskFree: number
}

export interface ExportProgress {
  phase: 'scan' | 'synth' | 'encode' | 'merge' | 'done' | 'paused' | 'error'
  chapterIndex: number
  chapterTotal: number
  chapterTitle: string
  sentenceIndex: number
  sentenceTotal: number
  charsDone: number
  charsTotal: number
  percent: number
  elapsedMs: number
  etaSec: number
  bytesWritten: number
  message?: string
  failures: { index: number; title: string; reason: string }[]
}

/* ---------- 分组 / 标签 ---------- */

export interface DerivedGroup {
  id: string
  name: string
}

export interface Taxonomy {
  version: 1
  /** 衍生分组（基础分组由书籍 format 派生，不在此列） */
  groups: DerivedGroup[]
  /** 全部标签（含暂时没用的） */
  tags: string[]
  /** 旧分组迁移向导里待用户决定的名字 */
  pendingGroups: string[]
}

export const BASE_GROUPS: { key: 'TXT' | 'EPUB' | 'PDF'; name: string }[] = [
  { key: 'TXT', name: 'TXT' },
  { key: 'EPUB', name: 'EPUB' },
  { key: 'PDF', name: 'PDF' }
]
