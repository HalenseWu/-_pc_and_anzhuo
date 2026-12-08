import { create } from 'zustand'
import type { BookMeta, DerivedGroup, ImportProgress, LibrarySearchGroup, Taxonomy } from '../../../shared/types'

interface LibraryState {
  books: BookMeta[]
  loaded: boolean
  busy: boolean
  progress: ImportProgress | null
  notice: string | null
  view: 'all' | 'recent' | 'reading' | 'unread' | 'done'
  /** 基础分组多选：TXT / EPUB / PDF */
  baseFilter: string[]
  /** 衍生分组多选：分组 id 或 'none'（未分类） */
  categoryFilter: string[]
  /** 标签多选 */
  tagFilter: string[]
  tagMode: 'all' | 'any'
  taxonomy: Taxonomy | null
  pendingMigration: string[] | null
  toggleBase: (format: string, additive: boolean) => void
  toggleCategory: (id: string, additive: boolean) => void
  toggleTag: (tag: string, additive: boolean) => void
  setTagMode: (mode: 'all' | 'any') => void
  clearFilters: () => void
  loadTaxonomy: () => Promise<void>
  addGroup: (name: string) => Promise<DerivedGroup | null>
  renameGroup: (id: string, name: string) => Promise<void>
  deleteGroup: (id: string) => Promise<void>
  addTags: (names: string[]) => Promise<void>
  renameTag: (from: string, to: string) => Promise<void>
  deleteTag: (name: string) => Promise<void>
  resolveMigration: (keep: string[]) => Promise<void>
  batchCategory: (ids: string[], category: string | null) => Promise<void>
  organizing: BookMeta | null
  setOrganizing: (book: BookMeta | null) => void
  bookmarksOpen: boolean
  setBookmarksOpen: (open: boolean) => void
  organize: (id: string, patch: { category?: string | null; tags?: string[] }) => Promise<void>
  setView: (view: 'all' | 'recent' | 'reading' | 'unread' | 'done') => void
  statsOpen: boolean
  setStatsOpen: (open: boolean) => void
  settingsOpen: boolean
  setSettingsOpen: (open: boolean) => void
  filter: string
  setFilter: (value: string) => void
  searchOpen: boolean
  searchQuery: string
  searchGroups: LibrarySearchGroup[]
  searching: boolean
  runLibrarySearch: (query: string) => Promise<void>
  closeSearch: () => void
  load: () => Promise<void>
  importPaths: (paths: string[]) => Promise<void>
  pickAndImport: () => Promise<void>
  remove: (id: string) => Promise<void>
  renameBook: (id: string, title: string) => Promise<void>
  batchRemove: (ids: string[]) => Promise<void>
  batchReload: (ids: string[]) => Promise<{ ok: number; failed: number }>
  batchTags: (ids: string[], payload: { add?: string[]; remove?: string[] }) => Promise<void>
  reloadBook: (id: string) => Promise<void>
  setNotice: (notice: string | null) => void
}

export const useLibrary = create<LibraryState>((set, get) => ({
  books: [],
  loaded: false,
  busy: false,
  progress: null,
  notice: null,
  view: 'all',
  setView: (view) => set({ view }),
  baseFilter: [],
  categoryFilter: [],
  tagFilter: [],
  tagMode: 'all',
  taxonomy: null,
  pendingMigration: null,
  toggleBase: (format, additive) =>
    set((state) => ({
      baseFilter: additive
        ? state.baseFilter.includes(format)
          ? state.baseFilter.filter((item) => item !== format)
          : [...state.baseFilter, format]
        : state.baseFilter.length === 1 && state.baseFilter[0] === format
          ? []
          : [format]
    })),
  toggleCategory: (id, additive) =>
    set((state) => ({
      categoryFilter: additive
        ? state.categoryFilter.includes(id)
          ? state.categoryFilter.filter((item) => item !== id)
          : [...state.categoryFilter, id]
        : state.categoryFilter.length === 1 && state.categoryFilter[0] === id
          ? []
          : [id]
    })),
  toggleTag: (tag, additive) =>
    set((state) => ({
      tagFilter: additive
        ? state.tagFilter.includes(tag)
          ? state.tagFilter.filter((item) => item !== tag)
          : [...state.tagFilter, tag]
        : state.tagFilter.length === 1 && state.tagFilter[0] === tag
          ? []
          : [tag]
    })),
  setTagMode: (mode) => set({ tagMode: mode }),
  clearFilters: () => set({ baseFilter: [], categoryFilter: [], tagFilter: [] }),
  loadTaxonomy: async () => {
    const taxonomy = await window.wuya?.taxonomy.get()
    if (!taxonomy) return
    set({
      taxonomy,
      pendingMigration: taxonomy.pendingGroups.length > 0 ? taxonomy.pendingGroups : null
    })
  },
  addGroup: async (name) => {
    const group = await window.wuya?.taxonomy.addGroup(name)
    await get().loadTaxonomy()
    return group ?? null
  },
  renameGroup: async (id, name) => {
    await window.wuya?.taxonomy.renameGroup(id, name)
    await get().loadTaxonomy()
  },
  deleteGroup: async (id) => {
    const books = await window.wuya?.taxonomy.deleteGroup(id)
    if (books) set({ books })
    await get().loadTaxonomy()
  },
  addTags: async (names) => {
    await window.wuya?.taxonomy.addTags(names)
    await get().loadTaxonomy()
  },
  renameTag: async (from, to) => {
    const books = await window.wuya?.taxonomy.renameTag(from, to)
    if (books) set({ books })
    await get().loadTaxonomy()
  },
  deleteTag: async (name) => {
    const books = await window.wuya?.taxonomy.deleteTag(name)
    if (books) set({ books })
    await get().loadTaxonomy()
  },
  resolveMigration: async (keep) => {
    const result = await window.wuya?.taxonomy.resolveMigration(keep)
    if (result) set({ books: result.books, taxonomy: result.taxonomy, pendingMigration: null })
  },
  batchCategory: async (ids, category) => {
    if (ids.length === 0) return
    const result = await window.wuya?.library.batch('category', ids, { category })
    if (result) set({ books: result.books })
  },
  organizing: null,
  setOrganizing: (book) => set({ organizing: book }),
  bookmarksOpen: false,
  setBookmarksOpen: (open) => set({ bookmarksOpen: open }),
  organize: async (id, patch) => {
    const updated = await window.wuya?.library.organize(id, patch)
    if (!updated) return
    set((state) => ({
      books: state.books.map((book) => (book.id === id ? updated : book)),
      organizing: null
    }))
  },
  statsOpen: false,
  setStatsOpen: (open) => set({ statsOpen: open }),
  settingsOpen: false,
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  filter: '',
  setFilter: (value) => set({ filter: value }),
  searchOpen: false,
  searchQuery: '',
  searchGroups: [],
  searching: false,
  closeSearch: () => set({ searchOpen: false }),
  runLibrarySearch: async (query) => {
    const keyword = query.trim()
    if (!keyword) return
    set({ searchOpen: true, searchQuery: keyword, searching: true, searchGroups: [] })
    const groups = (await window.wuya?.search.library(keyword)) ?? []
    set({ searchGroups: groups, searching: false })
  },

  load: async () => {
    const books = (await window.wuya?.library.list()) ?? []
    set({ books, loaded: true })
    await get().loadTaxonomy()
  },

  importPaths: async (paths) => {
    if (!paths.length || get().busy) return
    const api = window.wuya
    if (!api) return
    set({ busy: true, progress: null })
    try {
      const result = await api.importer.run(paths)
      set({ books: result.books })
      const skipped = result.results.filter((item) => item.skipped === 'duplicate').length
      const failed = result.results.filter((item) => !item.ok)
      if (skipped > 0) set({ notice: `${skipped} 本已在书架中，已跳过` })
      if (failed.length > 0) set({ notice: `导入失败：${failed[0].error ?? '未知错误'}` })
    } catch (error) {
      set({ notice: error instanceof Error ? error.message : String(error) })
    } finally {
      set({ busy: false })
      setTimeout(() => {
        if (!useLibrary.getState().busy) useLibrary.setState({ progress: null })
      }, 900)
    }
  },

  pickAndImport: async () => {
    const paths = (await window.wuya?.importer.pick()) ?? []
    if (paths.length) await get().importPaths(paths)
  },

  remove: async (id) => {
    const books = (await window.wuya?.library.remove(id)) ?? []
    set({ books })
  },

  batchRemove: async (ids) => {
    if (ids.length === 0) return
    const result = await window.wuya?.library.batch('remove', ids)
    set({ books: result?.books ?? (await window.wuya?.library.list()) ?? [] })
  },

  batchReload: async (ids) => {
    if (ids.length === 0) return { ok: 0, failed: 0 }
    set({ busy: true, notice: `正在重新识别 ${ids.length} 本…` })
    try {
      const result = await window.wuya?.library.batch('reload', ids)
      const books = result?.books ?? (await window.wuya?.library.list()) ?? []
      const failed = (result?.results ?? []).filter((item) => !item.ok)
      const ok = (result?.results ?? []).filter((item) => item.ok)
      const chapters = ok.reduce((sum, item) => sum + (item.chapterCount ?? 0), 0)
      set({
        books,
        notice: failed.length
          ? `完成 ${ok.length} 本，失败 ${failed.length} 本：${failed[0].error ?? ''}`
          : `已重新识别 ${ok.length} 本，共 ${chapters} 章`
      })
      return { ok: ok.length, failed: failed.length }
    } catch (error) {
      set({ notice: `批量重新载入失败：${error instanceof Error ? error.message : String(error)}` })
      return { ok: 0, failed: ids.length }
    } finally {
      set({ busy: false })
    }
  },

  batchTags: async (ids, payload) => {
    if (ids.length === 0) return
    const result = await window.wuya?.library.batch('tags', ids, payload)
    set({ books: result?.books ?? (await window.wuya?.library.list()) ?? [] })
  },

  renameBook: async (id, title) => {
    const trimmed = title.trim()
    if (!trimmed) return
    const updated = await window.wuya?.library.rename(id, { title: trimmed })
    if (!updated) return
    set((state) => ({ books: state.books.map((book) => (book.id === id ? updated : book)) }))
  },

  reloadBook: async (id) => {
    set({ busy: true, notice: '正在重新识别…' })
    try {
      const result = await window.wuya?.library.reload(id)
      if (!result || !result.ok) {
        set({ notice: result?.error ?? '重新载入失败' })
        return
      }
      const books = (await window.wuya?.library.list()) ?? []
      set({ books, notice: `已重新识别：${result.book?.chapterCount ?? 0} 章` })
    } catch (error) {
      set({ notice: `重新载入失败：${error instanceof Error ? error.message : String(error)}` })
    } finally {
      set({ busy: false })
    }
  },

  setNotice: (notice) => set({ notice })
}))

export function subscribeImportProgress(): () => void {
  const api = window.wuya
  if (!api) return () => {}
  return api.importer.onProgress((progress) => {
    useLibrary.setState({ progress })
  })
}
