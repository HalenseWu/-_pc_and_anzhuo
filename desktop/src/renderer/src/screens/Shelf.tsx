import { useEffect, useMemo, useRef, useState } from 'react'
import { useLibrary } from '../stores/library'
import { useReader } from '../stores/reader'
import type { BookMeta } from '../../../shared/types'
import { Icon } from '../components/Icon'

type Layout = 'grid' | 'list'

function Cover({ book, onOpen }: { book: BookMeta; onOpen: (book: BookMeta) => void }): React.JSX.Element {
  const setOrganizing = useLibrary((state) => state.setOrganizing)
  return (
    <div className="cover" style={{ ['--c1' as string]: book.cover[0], ['--c2' as string]: book.cover[1] }}>
      {book.coverImage ? (
        <img className="cv-img" src={`wuya-media://book/${book.id}/${book.coverImage}`} alt="" />
      ) : (
        <>
          <div className="cv-frame" />
          <div className="cv-t">{book.title.length > 12 ? `${book.title.slice(0, 12)}…` : book.title}</div>
          <div className="cv-a">{book.author}</div>
          <div className="cv-s">涯</div>
        </>
      )}
      <div className="badge">{book.format}</div>
      <button
        className="cv-more"
        type="button"
        title="整理分组 / 标签"
        onClick={(event) => {
          event.stopPropagation()
          setOrganizing(book)
        }}
      >
        ⋯
      </button>
      <button
        className="hoverbtn"
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          onOpen(book)
        }}
      >
        {book.progress > 0 ? '继续阅读' : '开始阅读'}
      </button>
    </div>
  )
}

function BookCard({
  book,
  onOpen,
  onMenu,
  selectMode,
  checked,
  onToggle
}: {
  book: BookMeta
  onOpen: (book: BookMeta) => void
  onMenu: (book: BookMeta, x: number, y: number) => void
  selectMode: boolean
  checked: boolean
  onToggle: (id: string) => void
}): React.JSX.Element {
  return (
    <div
      className={`card ${selectMode ? 'selecting' : ''} ${checked ? 'checked' : ''}`}
      title={selectMode ? '点击选择' : '双击打开 · 右键更多'}
      onClick={selectMode ? () => onToggle(book.id) : undefined}
      onDoubleClick={() => {
        if (!selectMode) onOpen(book)
      }}
      onContextMenu={(event) => {
        if (selectMode) return
        event.preventDefault()
        event.stopPropagation()
        onMenu(book, event.clientX, event.clientY)
      }}
    >
      <div className="c-check">{checked ? '✓' : ''}</div>
      <Cover book={book} onOpen={onOpen} />
      <div className="c-info">
        <div className="c-title">{book.title}</div>
        <div className="c-meta">
          <span>{book.author}</span>
          <span>
            {book.progress > 0
              ? `${book.progress}%`
              : book.format === 'PDF'
                ? `${book.pageCount || 0} 页`
                : `${book.chapterCount} 章`}
          </span>
        </div>
        <div className="c-tags">
          {(book.tags ?? []).slice(0, 3).map((tag) => (
            <span key={tag} className="c-tag">
              {tag}
            </span>
          ))}
        </div>
        <div className="c-bar">
          <i style={{ width: `${book.progress}%` }} />
        </div>
      </div>
    </div>
  )
}

function EmptyShelf(): React.JSX.Element {
  const pickAndImport = useLibrary((state) => state.pickAndImport)
  return (
    <div className="empty">
      <div className="empty-seal">涯</div>
      <h2>书架还空着</h2>
      <p>把 TXT 拖进窗口，或者从这里选一本</p>
      <button className="btn-go" type="button" onClick={() => void pickAndImport()}>
        选择文件
        <Icon id="i-plus" size={12} />
      </button>
      <span className="empty-hint">支持 TXT / EPUB / PDF，自动识别编码、章节与分卷</span>
    </div>
  )
}

export function Shelf(): React.JSX.Element {
  const books = useLibrary((state) => state.books)
  const view = useLibrary((state) => state.view)
  const baseFilter = useLibrary((state) => state.baseFilter)
  const categoryFilter = useLibrary((state) => state.categoryFilter)
  const tagFilter = useLibrary((state) => state.tagFilter)
  const tagMode = useLibrary((state) => state.tagMode)
  const taxonomy = useLibrary((state) => state.taxonomy)
  const clearFilters = useLibrary((state) => state.clearFilters)
  const filter = useLibrary((state) => state.filter).trim()

  const byView =
    view === 'recent'
      ? books.filter((book) => book.lastReadAt)
      : view === 'reading'
        ? books.filter((book) => book.progress > 0 && book.progress < 100)
        : view === 'unread'
          ? books.filter((book) => book.progress === 0)
          : view === 'done'
            ? books.filter((book) => book.progress >= 100)
            : books
  const byBase = baseFilter.length > 0 ? byView.filter((book) => baseFilter.includes(book.format)) : byView
  const byCategory =
    categoryFilter.length > 0
      ? byBase.filter((book) => categoryFilter.includes(book.category ?? 'none'))
      : byBase
  const byTag =
    tagFilter.length > 0
      ? byCategory.filter((book) => {
          const tags = book.tags ?? []
          return tagMode === 'all'
            ? tagFilter.every((tag) => tags.includes(tag))
            : tagFilter.some((tag) => tags.includes(tag))
        })
      : byCategory
  const visible = filter
    ? byTag.filter((book) => `${book.title}${book.author}`.toLowerCase().includes(filter.toLowerCase()))
    : byTag
  const filterCount = baseFilter.length + categoryFilter.length + tagFilter.length
  const groupName = (id: string): string =>
    id === 'none'
      ? '未分类'
      : (taxonomy?.groups.find((group) => group.id === id)?.name ?? '已删除分组')
  const filterText = [
    ...baseFilter,
    ...categoryFilter.map(groupName),
    ...(tagFilter.length > 0
      ? [`${tagFilter.join(tagMode === 'all' ? ' + ' : ' / ')}`]
      : [])
  ].join(' · ')

  const loaded = useLibrary((state) => state.loaded)
  const removeBook = useLibrary((state) => state.remove)
  const renameBook = useLibrary((state) => state.renameBook)
  const reloadBook = useLibrary((state) => state.reloadBook)
  const batchRemove = useLibrary((state) => state.batchRemove)
  const batchReload = useLibrary((state) => state.batchReload)
  const batchTags = useLibrary((state) => state.batchTags)
  const batchCategory = useLibrary((state) => state.batchCategory)

  const [layout, setLayout] = useState<Layout>(() => {
    const saved = window.localStorage.getItem('wuya:shelf-layout')
    return saved === 'list' ? 'list' : 'grid'
  })
  const [ctxMenu, setCtxMenu] = useState<{ book: BookMeta; x: number; y: number } | null>(null)
  const [renaming, setRenaming] = useState<{ book: BookMeta; text: string } | null>(null)
  const [deleting, setDeleting] = useState<BookMeta | null>(null)
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [batchDialog, setBatchDialog] = useState<
    'delete' | 'reload' | 'tags-add' | 'tags-remove' | 'category' | null
  >(null)
  const [tagInput, setTagInput] = useState('')
  const [batchBusy, setBatchBusy] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    window.localStorage.setItem('wuya:shelf-layout', layout)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [layout])

  const current = books[0]
  const onOpen = (book: BookMeta): void => {
    void useReader.getState().start(book)
  }

  const selectedBooks = useMemo(() => books.filter((book) => selected.has(book.id)), [books, selected])

  /* 所选书籍共有的标签：删除标签时只允许删这些 */
  const commonTags = useMemo(() => {
    if (selectedBooks.length === 0) return []
    const [first, ...rest] = selectedBooks
    const base = new Set((first.tags ?? []).map((tag) => tag.trim()).filter(Boolean))
    for (const book of rest) {
      const own = new Set((book.tags ?? []).map((tag) => tag.trim()))
      for (const tag of [...base]) if (!own.has(tag)) base.delete(tag)
    }
    return [...base].sort()
  }, [selectedBooks])

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const book of books) for (const tag of book.tags ?? []) if (tag.trim()) set.add(tag.trim())
    return [...set].sort()
  }, [books])

  const exitSelect = (): void => {
    setSelectMode(false)
    setSelected(new Set())
    setBatchDialog(null)
    setTagInput('')
  }

  const toggleSelect = (id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const runBatch = async (action: 'remove' | 'reload'): Promise<void> => {
    const ids = [...selected]
    if (ids.length === 0) return
    setBatchBusy(action === 'remove' ? '正在删除…' : '正在重新识别…')
    try {
      if (action === 'remove') await batchRemove(ids)
      else await batchReload(ids)
    } finally {
      setBatchBusy(null)
      setBatchDialog(null)
      exitSelect()
    }
  }

  const runCategory = async (category: string | null): Promise<void> => {
    const ids = [...selected]
    if (ids.length === 0) return
    setBatchBusy('正在设置分组…')
    try {
      await batchCategory(ids, category)
    } finally {
      setBatchBusy(null)
      setBatchDialog(null)
    }
  }

  const runTags = async (payload: { add?: string[]; remove?: string[] }): Promise<void> => {
    const ids = [...selected]
    if (ids.length === 0) return
    setBatchBusy('正在保存标签…')
    try {
      await batchTags(ids, payload)
    } finally {
      setBatchBusy(null)
      setBatchDialog(null)
      setTagInput('')
    }
  }

  return (
    <main className={`main ${selectMode ? 'select-mode' : ''}`}>
      <div className="main-head">
        <div>
          <h1>我的书架</h1>
          <p>
            {visible.length} 本
            {books.length > 0 ? ` · 共 ${books.reduce((sum, book) => sum + book.chapterCount, 0)} 章` : ''}
            {' · '}继续上次阅读
          </p>
        </div>
        <div className="head-actions">
          <button
            className={`batchbtn ${selectMode ? 'on' : ''}`}
            type="button"
            onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
          >
            <Icon id="i-check" size={12} />
            批量
          </button>
          <button className="sortbtn" type="button">
            最近阅读
            <Icon id="i-down" size={12} />
          </button>
          <div className="viewtog">
            <button
              className={layout === 'grid' ? 'on' : ''}
              type="button"
              title="网格"
              onClick={() => setLayout('grid')}
            >
              <Icon id="i-grid" size={13} />
            </button>
            <button
              className={layout === 'list' ? 'on' : ''}
              type="button"
              title="列表"
              onClick={() => setLayout('list')}
            >
              <Icon id="i-list" size={13} />
            </button>
          </div>
        </div>
      </div>

      {filterCount > 0 ? (
        <div className="filter-summary">
          <span>
            筛选：{filterText}（{filterCount} 个条件）
          </span>
          <button type="button" onClick={clearFilters}>
            清除筛选
          </button>
        </div>
      ) : null}

      <div className="shelf-scroll" ref={scrollRef}>
        {loaded && books.length === 0 ? (
          <EmptyShelf />
        ) : (
          <>
            {current && !selectMode ? (
              <div className="hero">
                <div className="hc">
                  {current.coverImage ? (
                    <img src={`wuya-media://book/${current.id}/${current.coverImage}`} alt="" />
                  ) : (
                    <span className="hc-t">{current.title}</span>
                  )}
                </div>
                <div className="hi">
                  <div className="hl">继续阅读</div>
                  <div className="ht">{current.title}</div>
                  <div className="hm">
                    {current.format === 'PDF'
                      ? `${current.pageCount || 0} 页 · ${current.author} · PDF`
                      : `${current.chapterCount} 章 · ${current.author} · ${current.encoding}`}
                  </div>
                </div>
                <div className="hp">
                  <div className="track">
                    <i style={{ width: `${current.progress}%` }} />
                  </div>
                  <div className="pct">{current.progress}%</div>
                  <button className="btn-go" type="button" onClick={() => onOpen(current)}>
                    继续
                    <Icon id="i-right" size={12} />
                  </button>
                </div>
              </div>
            ) : null}

            <div className={`grid ${layout === 'list' ? 'list' : ''}`}>
              {visible.map((book) => (
                <BookCard
                  key={book.id}
                  book={book}
                  onOpen={onOpen}
                  onMenu={(target, x, y) => setCtxMenu({ book: target, x, y })}
                  selectMode={selectMode}
                  checked={selected.has(book.id)}
                  onToggle={toggleSelect}
                />
              ))}
            </div>
            {visible.length === 0 && books.length > 0 ? (
              <div className="shelf-empty-filter">
                {filter ? `没有匹配「${filter}」的书` : '这个分类下还没有书'}
                <button
                  className="btn-ghost"
                  type="button"
                  onClick={() => {
                    useLibrary.getState().setFilter('')
                    useLibrary.getState().setView('all')
                    clearFilters()
                  }}
                >
                  看全部
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className="shelf-foot">
        <span>{filter ? `筛选「${filter}」：${visible.length} 本` : '阅读数据只存在本机'}</span>
        <span>拖入文件即可导入 · 支持 TXT / EPUB / PDF</span>
      </div>

      {selectMode ? (
        <div className="batch-bar">
          <span className="batch-count">已选 {selected.size} 本</span>
          <button
            type="button"
            className="batch-link"
            onClick={() => setSelected(new Set(visible.map((book) => book.id)))}
          >
            全选
          </button>
          <button type="button" className="batch-link" onClick={() => setSelected(new Set())}>
            清空
          </button>
          <div className="batch-sp" />
          <button
            type="button"
            className="batch-act"
            disabled={selected.size === 0 || batchBusy !== null}
            onClick={() => setBatchDialog('reload')}
          >
            重新载入
          </button>
          <button
            type="button"
            className="batch-act"
            disabled={selected.size === 0 || batchBusy !== null}
            onClick={() => setBatchDialog('category')}
          >
            设分组
          </button>
          <button
            type="button"
            className="batch-act"
            disabled={selected.size === 0 || batchBusy !== null}
            onClick={() => setBatchDialog('tags-add')}
          >
            加标签
          </button>
          <button
            type="button"
            className="batch-act"
            disabled={selected.size === 0 || commonTags.length === 0 || batchBusy !== null}
            title={commonTags.length === 0 ? '所选书籍没有共同标签' : '只列出所有选中书都有的标签'}
            onClick={() => setBatchDialog('tags-remove')}
          >
            删标签
          </button>
          <button
            type="button"
            className="batch-act danger"
            disabled={selected.size === 0 || batchBusy !== null}
            onClick={() => setBatchDialog('delete')}
          >
            删除
          </button>
          <button type="button" className="batch-act ghost" onClick={exitSelect}>
            退出
          </button>
          {batchBusy ? <span className="batch-busy">{batchBusy}</span> : null}
        </div>
      ) : null}

      {ctxMenu ? (
        <div
          className="ctx-mask"
          onClick={() => setCtxMenu(null)}
          onContextMenu={(event) => {
            event.preventDefault()
            setCtxMenu(null)
          }}
        >
          <div
            className="ctx-menu"
            style={{
              left: Math.min(ctxMenu.x, window.innerWidth - 190),
              top: Math.min(ctxMenu.y, window.innerHeight - 160)
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                setRenaming({ book: ctxMenu.book, text: ctxMenu.book.title })
                setCtxMenu(null)
              }}
            >
              重命名
            </button>
            <button
              type="button"
              onClick={() => {
                setDeleting(ctxMenu.book)
                setCtxMenu(null)
              }}
            >
              删除
            </button>
            <button
              type="button"
              onClick={() => {
                const target = ctxMenu.book
                setCtxMenu(null)
                void reloadBook(target.id)
              }}
            >
              重新载入
            </button>
          </div>
        </div>
      ) : null}

      {renaming ? (
        <div className="ctx-mask" onClick={() => setRenaming(null)}>
          <div className="mini-dialog" onClick={(event) => event.stopPropagation()}>
            <h3>重命名</h3>
            <input
              autoFocus
              value={renaming.text}
              onChange={(event) => setRenaming({ ...renaming, text: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void renameBook(renaming.book.id, renaming.text)
                  setRenaming(null)
                }
                if (event.key === 'Escape') setRenaming(null)
              }}
            />
            <div className="mini-actions">
              <button type="button" className="ghost" onClick={() => setRenaming(null)}>
                取消
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  void renameBook(renaming.book.id, renaming.text)
                  setRenaming(null)
                }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {deleting ? (
        <div className="ctx-mask" onClick={() => setDeleting(null)}>
          <div className="mini-dialog" onClick={(event) => event.stopPropagation()}>
            <h3>删除《{deleting.title}》？</h3>
            <p>只会删除阅读器里的副本，不会动你的原始文件。</p>
            <div className="mini-actions">
              <button type="button" className="ghost" onClick={() => setDeleting(null)}>
                取消
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  void removeBook(deleting.id)
                  setDeleting(null)
                }}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {batchDialog === 'delete' ? (
        <div className="ctx-mask" onClick={() => setBatchDialog(null)}>
          <div className="mini-dialog" onClick={(event) => event.stopPropagation()}>
            <h3>删除选中的 {selected.size} 本书？</h3>
            <p>只会删除阅读器里的副本，不会动你的原始文件。</p>
            <div className="mini-actions">
              <button type="button" className="ghost" onClick={() => setBatchDialog(null)}>
                取消
              </button>
              <button type="button" className="danger" onClick={() => void runBatch('remove')}>
                删除
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {batchDialog === 'reload' ? (
        <div className="ctx-mask" onClick={() => setBatchDialog(null)}>
          <div className="mini-dialog" onClick={(event) => event.stopPropagation()}>
            <h3>重新载入选中的 {selected.size} 本？</h3>
            <p>会重新解码、清洗并识别目录，逐本进行，可能需要一会儿。</p>
            <div className="mini-actions">
              <button type="button" className="ghost" onClick={() => setBatchDialog(null)}>
                取消
              </button>
              <button type="button" className="primary" onClick={() => void runBatch('reload')}>
                开始
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {batchDialog === 'tags-add' ? (
        <div className="ctx-mask" onClick={() => setBatchDialog(null)}>
          <div className="mini-dialog" onClick={(event) => event.stopPropagation()}>
            <h3>给 {selected.size} 本书加标签</h3>
            <input
              autoFocus
              placeholder="输入标签，多个用空格或逗号分隔"
              value={tagInput}
              onChange={(event) => setTagInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  const tags = tagInput
                    .split(/[\s,，]+/)
                    .map((tag) => tag.trim())
                    .filter(Boolean)
                  if (tags.length > 0) void runTags({ add: tags })
                }
              }}
            />
            {allTags.length > 0 ? (
              <div className="tag-suggest">
                {allTags.slice(0, 12).map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className="c-tag"
                    onClick={() => setTagInput((prev) => (prev ? `${prev} ${tag}` : tag))}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="mini-actions">
              <button type="button" className="ghost" onClick={() => setBatchDialog(null)}>
                取消
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const tags = tagInput
                    .split(/[\s,，]+/)
                    .map((tag) => tag.trim())
                    .filter(Boolean)
                  if (tags.length > 0) void runTags({ add: tags })
                }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {batchDialog === 'category' ? (
        <div className="ctx-mask" onClick={() => setBatchDialog(null)}>
          <div className="mini-dialog" onClick={(event) => event.stopPropagation()}>
            <h3>给 {selected.size} 本书设置分组</h3>
            <p>衍生分组只能选一个；基础分组（TXT/EPUB/PDF）由文件类型自动决定。</p>
            <div className="tag-list">
              {(taxonomy?.groups ?? []).map((group) => (
                <button key={group.id} type="button" className="c-tag" onClick={() => void runCategory(group.id)}>
                  {group.name}
                </button>
              ))}
              <button type="button" className="c-tag" onClick={() => void runCategory(null)}>
                清除分组（未分类）
              </button>
            </div>
            <div className="mini-actions">
              <button type="button" className="ghost" onClick={() => setBatchDialog(null)}>
                取消
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {batchDialog === 'tags-remove' ? (
        <div className="ctx-mask" onClick={() => setBatchDialog(null)}>
          <div className="mini-dialog" onClick={(event) => event.stopPropagation()}>
            <h3>删除共同标签</h3>
            <p>只列出所选 {selected.size} 本书都有的标签；点一下即可删除。</p>
            <div className="tag-list">
              {commonTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="c-tag removable"
                  onClick={() => void runTags({ remove: [tag] })}
                >
                  {tag} ×
                </button>
              ))}
            </div>
            <div className="mini-actions">
              <button type="button" className="ghost" onClick={() => setBatchDialog(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  )
}
