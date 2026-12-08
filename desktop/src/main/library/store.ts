import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BookMeta, ChapterNode, DerivedGroup, LibraryIndex, Marks, Taxonomy } from '../../shared/types'

const EMPTY_INDEX: LibraryIndex = { version: 1, books: [] }

/** 有些工具写出来的 JSON 带 BOM，JSON.parse 会直接抛错 */
function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

export class LibraryStore {
  readonly root: string
  private index: LibraryIndex = { ...EMPTY_INDEX, books: [] }
  private taxonomyData: Taxonomy | null = null

  constructor(root: string) {
    this.root = root
  }

  init(): void {
    mkdirSync(this.root, { recursive: true })
    mkdirSync(join(this.root, 'books'), { recursive: true })
    const file = join(this.root, 'library.json')
    if (!existsSync(file)) {
      this.save()
      return
    }
    try {
      const parsed = JSON.parse(stripBom(readFileSync(file, 'utf-8'))) as LibraryIndex
      if (parsed && Array.isArray(parsed.books)) this.index = parsed
    } catch {
      // 索引损坏时保留空书库，不阻塞启动；原始数据仍在 books/ 下
      this.index = { ...EMPTY_INDEX, books: [] }
    }
    this.migrateGroups()
  }

  private taxonomyPath(): string {
    return join(this.root, 'taxonomy.json')
  }

  /** 分组 / 标签库（基础分组由 format 派生，不存在这里） */
  taxonomy(): Taxonomy {
    if (this.taxonomyData) return this.taxonomyData
    let data: Taxonomy | null = null
    try {
      data = JSON.parse(stripBom(readFileSync(this.taxonomyPath(), 'utf-8'))) as Taxonomy
    } catch {
      data = null
    }
    if (!data || !Array.isArray(data.groups)) {
      data = {
        version: 1,
        groups: [
          { id: 'g_novel', name: '小说' },
          { id: 'g_pro', name: '专业书籍' }
        ],
        tags: [],
        pendingGroups: []
      }
    }
    if (!Array.isArray(data.tags)) data.tags = []
    if (!Array.isArray(data.pendingGroups)) data.pendingGroups = []
    this.taxonomyData = data
    return data
  }

  private saveTaxonomy(next?: Taxonomy): void {
    this.taxonomyData = next ?? this.taxonomyData
    if (!this.taxonomyData) return
    writeFileSync(this.taxonomyPath(), JSON.stringify(this.taxonomyData, null, 2), 'utf-8')
  }

  /** 旧版自由分组 → 标签；首启动时把候选名放进 pendingGroups 交给向导 */
  private migrateGroups(): void {
    if (this.index.version >= 2) {
      this.taxonomy()
      return
    }
    const taxonomy = this.taxonomy()
    const candidates = new Set<string>()
    let changed = false
    for (const book of this.index.books) {
      const legacy = (book.group ?? '').trim()
      if (!legacy) {
        book.category = null
        continue
      }
      const tokens = legacy
        .split(/[、，,/／;；\s]+/)
        .map((item) => item.trim())
        .filter(Boolean)
      if (tokens.length > 0) {
        book.tags = [...new Set([...(book.tags ?? []), ...tokens])]
        for (const token of tokens) candidates.add(token)
      }
      book.category = null
      delete book.group
      changed = true
    }
    this.index.version = 2
    if (changed) this.save()
    for (const name of candidates) {
      if (!taxonomy.tags.includes(name)) taxonomy.tags.push(name)
    }
    if (candidates.size > 0) taxonomy.pendingGroups = [...candidates].sort()
    this.saveTaxonomy(taxonomy)
  }

  addGroup(name: string): DerivedGroup | null {
    const value = name.trim()
    if (!value) return null
    const taxonomy = this.taxonomy()
    if (taxonomy.groups.some((group) => group.name === value)) return null
    const id = `g_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const group: DerivedGroup = { id, name: value }
    taxonomy.groups.push(group)
    this.saveTaxonomy(taxonomy)
    return group
  }

  renameGroup(id: string, name: string): DerivedGroup | null {
    const value = name.trim()
    const taxonomy = this.taxonomy()
    const group = taxonomy.groups.find((item) => item.id === id)
    if (!group || !value) return null
    group.name = value
    this.saveTaxonomy(taxonomy)
    return group
  }

  deleteGroup(id: string): void {
    const taxonomy = this.taxonomy()
    taxonomy.groups = taxonomy.groups.filter((group) => group.id !== id)
    this.saveTaxonomy(taxonomy)
    let changed = false
    for (const book of this.index.books) {
      if (book.category === id) {
        book.category = null
        changed = true
      }
    }
    if (changed) this.save()
  }

  setCategory(ids: string[], categoryId: string | null): void {
    let changed = false
    for (const book of this.index.books) {
      if (!ids.includes(book.id)) continue
      book.category = categoryId
      book.updatedAt = Date.now()
      changed = true
    }
    if (changed) this.save()
  }

  addTags(names: string[]): string[] {
    const taxonomy = this.taxonomy()
    for (const raw of names) {
      const value = raw.trim()
      if (!value) continue
      if (!taxonomy.tags.includes(value)) taxonomy.tags.push(value)
    }
    this.saveTaxonomy(taxonomy)
    return taxonomy.tags
  }

  renameTag(from: string, to: string): void {
    const value = to.trim()
    if (!value) return
    const taxonomy = this.taxonomy()
    taxonomy.tags = [...new Set(taxonomy.tags.map((tag) => (tag === from ? value : tag)))]
    this.saveTaxonomy(taxonomy)
    let changed = false
    for (const book of this.index.books) {
      const tags = book.tags ?? []
      if (tags.includes(from)) {
        book.tags = [...new Set(tags.map((tag) => (tag === from ? value : tag)))]
        changed = true
      }
    }
    if (changed) this.save()
  }

  deleteTag(name: string): void {
    const taxonomy = this.taxonomy()
    taxonomy.tags = taxonomy.tags.filter((tag) => tag !== name)
    this.saveTaxonomy(taxonomy)
    let changed = false
    for (const book of this.index.books) {
      const tags = book.tags ?? []
      if (tags.includes(name)) {
        book.tags = tags.filter((tag) => tag !== name)
        changed = true
      }
    }
    if (changed) this.save()
  }

  /** 迁移向导：保留为衍生分组的名字，其余保持标签 */
  resolveMigration(keep: string[]): void {
    const taxonomy = this.taxonomy()
    for (const name of keep) {
      let group = taxonomy.groups.find((item) => item.name === name)
      if (!group) {
        group = { id: `g_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name }
        taxonomy.groups.push(group)
      }
      for (const book of this.index.books) {
        const tags = book.tags ?? []
        if (!tags.includes(name)) continue
        book.tags = tags.filter((tag) => tag !== name)
        book.category = group.id
        book.updatedAt = Date.now()
      }
      taxonomy.tags = taxonomy.tags.filter((tag) => tag !== name)
    }
    taxonomy.pendingGroups = []
    this.saveTaxonomy(taxonomy)
    this.save()
  }

  /** 启动时校正 meta.chapterCount 与 toc.json 不一致的书（旧实例写回旧数据等） */
  reconcileChapters(): number {
    let fixed = 0
    for (const book of this.index.books) {
      if (book.format === 'PDF') continue
      try {
        const toc = this.readToc(book.id)
        if (!Array.isArray(toc) || toc.length === 0) continue
        if (toc.length !== book.chapterCount) {
          const first = toc.find((node) => node.level === 2) ?? toc[0]
          const next: BookMeta = {
            ...book,
            chapterCount: toc.length,
            currentChapterId: first ? first.id : book.currentChapterId,
            updatedAt: Date.now()
          }
          this.upsert(next)
          writeFileSync(this.metaPath(book.id), JSON.stringify(next, null, 2), 'utf-8')
          fixed += 1
        }
      } catch {
        /* 单本损坏不影响其它书 */
      }
    }
    return fixed
  }

  list(): BookMeta[] {
    return [...this.index.books].sort((a, b) => (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt))
  }

  get(id: string): BookMeta | undefined {
    return this.index.books.find((book) => book.id === id)
  }

  findByHash(hash: string): BookMeta | undefined {
    return this.index.books.find((book) => book.sourceHash === hash)
  }

  upsert(book: BookMeta): void {
    const at = this.index.books.findIndex((item) => item.id === book.id)
    if (at >= 0) this.index.books[at] = book
    else this.index.books.push(book)
    this.save()
  }

  remove(id: string): void {
    this.index.books = this.index.books.filter((book) => book.id !== id)
    this.save()
    rmSync(join(this.root, 'books', id), { recursive: true, force: true })
  }

  bookDir(id: string): string {
    return join(this.root, 'books', id)
  }

  contentPath(id: string): string {
    return join(this.bookDir(id), 'content.txt')
  }

  tocPath(id: string): string {
    return join(this.bookDir(id), 'toc.json')
  }

  writeSourcePdf(id: string, data: Buffer): void {
    mkdirSync(this.bookDir(id), { recursive: true })
    writeFileSync(join(this.bookDir(id), 'source.pdf'), data)
  }

  pdfPath(id: string): string {
    return join(this.bookDir(id), 'source.pdf')
  }

  /** 写入真实封面（放在 images 目录，复用 wuya-media 协议） */
  writeCover(id: string, data: Buffer, ext: string): string {
    const dir = this.imagesDir(id)
    mkdirSync(dir, { recursive: true })
    const name = `__cover.${ext}`
    writeFileSync(join(dir, name), data)
    return name
  }

  imagesDir(id: string): string {
    return join(this.bookDir(id), 'images')
  }

  writeImages(id: string, images: { name: string; data: Buffer }[]): void {
    const dir = this.imagesDir(id)
    mkdirSync(dir, { recursive: true })
    for (const image of images) writeFileSync(join(dir, image.name), image.data)
  }

  tocOverridePath(id: string): string {
    return join(this.bookDir(id), 'toc.override.json')
  }

  readTocOverride(id: string): ChapterNode[] | null {
    try {
      const raw = readFileSync(this.tocOverridePath(id), 'utf-8')
      const parsed = JSON.parse(stripBom(raw)) as ChapterNode[]
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : null
    } catch {
      return null
    }
  }

  writeTocOverride(id: string, toc: ChapterNode[]): void {
    writeFileSync(this.tocOverridePath(id), JSON.stringify(toc), 'utf-8')
  }

  clearTocOverride(id: string): void {
    rmSync(this.tocOverridePath(id), { force: true })
  }

  marksPath(id: string): string {
    return join(this.bookDir(id), 'marks.json')
  }

  readMarks(id: string): Marks {
    try {
      return JSON.parse(stripBom(readFileSync(this.marksPath(id), 'utf-8'))) as Marks
    } catch {
      return { bookmarks: [], notes: [] }
    }
  }

  writeMarks(id: string, marks: Marks): void {
    mkdirSync(this.bookDir(id), { recursive: true })
    writeFileSync(this.marksPath(id), JSON.stringify(marks, null, 2), 'utf-8')
  }

  metaPath(id: string): string {
    return join(this.bookDir(id), 'meta.json')
  }

  writeMeta(id: string, meta: BookMeta): void {
    mkdirSync(this.bookDir(id), { recursive: true })
    writeFileSync(this.metaPath(id), JSON.stringify(meta, null, 2), 'utf-8')
  }

  writeBookFiles(id: string, content: string, toc: ChapterNode[], meta: BookMeta): void {
    const dir = this.bookDir(id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(this.contentPath(id), content, 'utf-8')
    writeFileSync(this.tocPath(id), JSON.stringify(toc), 'utf-8')
    writeFileSync(this.metaPath(id), JSON.stringify(meta, null, 2), 'utf-8')
  }

  readToc(id: string): ChapterNode[] {
    return JSON.parse(stripBom(readFileSync(this.tocPath(id), 'utf-8'))) as ChapterNode[]
  }

  private save(): void {
    const file = join(this.root, 'library.json')
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.index, null, 2), 'utf-8')
    renameSync(tmp, file)
  }
}
