import { useMemo, useState } from 'react'
import { Icon } from './Icon'
import { useLibrary } from '../stores/library'
import { BASE_GROUPS } from '../../../shared/types'

type Dialog =
  | { kind: 'add-group' }
  | { kind: 'rename-group'; id: string; name: string }
  | { kind: 'add-tag' }
  | { kind: 'rename-tag'; name: string }
  | { kind: 'delete-group'; id: string; name: string; count: number }
  | { kind: 'delete-tag'; name: string; count: number }
  | null

export function Sidebar(): React.JSX.Element {
  const books = useLibrary((state) => state.books)
  const view = useLibrary((state) => state.view)
  const setView = useLibrary((state) => state.setView)
  const baseFilter = useLibrary((state) => state.baseFilter)
  const categoryFilter = useLibrary((state) => state.categoryFilter)
  const tagFilter = useLibrary((state) => state.tagFilter)
  const tagMode = useLibrary((state) => state.tagMode)
  const taxonomy = useLibrary((state) => state.taxonomy)
  const toggleBase = useLibrary((state) => state.toggleBase)
  const toggleCategory = useLibrary((state) => state.toggleCategory)
  const toggleTag = useLibrary((state) => state.toggleTag)
  const setTagMode = useLibrary((state) => state.setTagMode)
  const clearFilters = useLibrary((state) => state.clearFilters)
  const addGroup = useLibrary((state) => state.addGroup)
  const renameGroup = useLibrary((state) => state.renameGroup)
  const deleteGroup = useLibrary((state) => state.deleteGroup)
  const addTags = useLibrary((state) => state.addTags)
  const renameTag = useLibrary((state) => state.renameTag)
  const deleteTag = useLibrary((state) => state.deleteTag)
  const setSettingsOpen = useLibrary((state) => state.setSettingsOpen)
  const setStatsOpen = useLibrary((state) => state.setStatsOpen)
  const setBookmarksOpen = useLibrary((state) => state.setBookmarksOpen)

  const [dialog, setDialog] = useState<Dialog>(null)
  const [draft, setDraft] = useState('')

  const total = books.length
  const recent = books.filter((book) => book.lastReadAt).length
  const reading = books.filter((book) => book.progress > 0 && book.progress < 100).length
  const finished = books.filter((book) => book.progress >= 100).length

  const baseCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const key of ['TXT', 'EPUB', 'PDF']) map.set(key, 0)
    for (const book of books) map.set(book.format, (map.get(book.format) ?? 0) + 1)
    return map
  }, [books])

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>()
    let none = 0
    for (const book of books) {
      const id = book.category
      if (!id) none += 1
      else map.set(id, (map.get(id) ?? 0) + 1)
    }
    return { map, none }
  }, [books])

  const tagCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const book of books) {
      for (const tag of book.tags ?? []) map.set(tag, (map.get(tag) ?? 0) + 1)
    }
    return map
  }, [books])

  const tagList = useMemo(() => {
    const names = new Set<string>([...(taxonomy?.tags ?? []), ...tagCounts.keys()])
    return [...names].sort((a, b) => (tagCounts.get(b) ?? 0) - (tagCounts.get(a) ?? 0))
  }, [taxonomy?.tags, tagCounts])

  const activeFilters = baseFilter.length + categoryFilter.length + tagFilter.length

  const nav = (
    id: 'all' | 'recent' | 'reading' | 'unread' | 'done',
    label: string,
    icon: string,
    count: number
  ): React.JSX.Element => (
    <button
      className={`nav-item ${view === id && activeFilters === 0 ? 'active' : ''}`}
      type="button"
      onClick={() => {
        setView(id)
        clearFilters()
      }}
    >
      <Icon id={icon} size={15} />
      {label}
      <span className="n">{count}</span>
    </button>
  )

  const openDialog = (next: Dialog): void => {
    setDialog(next)
    setDraft('')
  }

  const submit = async (): Promise<void> => {
    if (!dialog) return
    const value = draft.trim()
    if (dialog.kind === 'add-group' && value) await addGroup(value)
    if (dialog.kind === 'rename-group' && value) await renameGroup(dialog.id, value)
    if (dialog.kind === 'add-tag' && value) {
      const names = value
        .split(/[/／,，、;；\s]+/)
        .map((item) => item.trim())
        .filter(Boolean)
      await addTags(names)
    }
    if (dialog.kind === 'rename-tag' && value) await renameTag(dialog.name, value)
    setDialog(null)
    setDraft('')
  }

  const confirmDelete = async (): Promise<void> => {
    if (!dialog) return
    if (dialog.kind === 'delete-group') await deleteGroup(dialog.id)
    if (dialog.kind === 'delete-tag') await deleteTag(dialog.name)
    setDialog(null)
  }

  return (
    <aside className="side">
      <div className="side-label">书架</div>
      {nav('all', '全部书籍', 'i-book', total)}
      {nav('recent', '最近阅读', 'i-clock', recent)}
      {nav('reading', '未读完', 'i-bm', reading)}
      {nav('done', '已读完', 'i-check', finished)}

      <div className="divider" />
      <div className="side-label row">
        分组
        <button className="side-add" type="button" onClick={() => openDialog({ kind: 'add-group' })}>
          + 添加
        </button>
      </div>

      {BASE_GROUPS.map((group) => {
        const selected = baseFilter.includes(group.key)
        return (
          <button
            key={group.key}
            className={`nav-item group-row ${selected ? 'active' : ''}`}
            type="button"
            title="基础分组：按文件类型自动归类，不可删除"
            onClick={(event) => {
              toggleBase(group.key, event.ctrlKey || event.metaKey)
              setView('all')
            }}
          >
            <span className={`box ${selected ? 'on' : ''}`} />
            <span className="g-name">{group.name}</span>
            <span className="n">{baseCounts.get(group.key) ?? 0}</span>
          </button>
        )
      })}

      <div className="side-sub">衍生分组</div>
      {(taxonomy?.groups ?? []).map((group) => {
        const count = categoryCounts.map.get(group.id) ?? 0
        const selected = categoryFilter.includes(group.id)
        return (
          <button
            key={group.id}
            className={`nav-item group-row ${selected ? 'active' : ''}`}
            type="button"
            onClick={(event) => {
              toggleCategory(group.id, event.ctrlKey || event.metaKey)
              setView('all')
            }}
          >
            <span className={`box ${selected ? 'on' : ''}`} />
            <span className="g-name">{group.name}</span>
            <span className="n">{count}</span>
            <span className="g-tools" onClick={(event) => event.stopPropagation()}>
              <em
                title="改名"
                onClick={() => {
                  setDraft(group.name)
                  setDialog({ kind: 'rename-group', id: group.id, name: group.name })
                }}
              >
                ✎
              </em>
              <em
                title="删除分组"
                onClick={() =>
                  setDialog({ kind: 'delete-group', id: group.id, name: group.name, count })
                }
              >
                ✕
              </em>
            </span>
          </button>
        )
      })}

      <button
        className={`nav-item group-row ${categoryFilter.includes('none') ? 'active' : ''}`}
        type="button"
        onClick={(event) => {
          toggleCategory('none', event.ctrlKey || event.metaKey)
          setView('all')
        }}
      >
        <span className={`box ${categoryFilter.includes('none') ? 'on' : ''}`} />
        <span className="g-name">未分类</span>
        <span className="n">{categoryCounts.none}</span>
      </button>

      <div className="divider" />
      <div className="side-label row">
        标签
        <button className="side-add" type="button" onClick={() => openDialog({ kind: 'add-tag' })}>
          + 添加
        </button>
      </div>

      {tagFilter.length > 1 ? (
        <div className="tag-mode">
          <button
            className={tagMode === 'all' ? 'on' : ''}
            type="button"
            onClick={() => setTagMode('all')}
          >
            全部具备
          </button>
          <button
            className={tagMode === 'any' ? 'on' : ''}
            type="button"
            onClick={() => setTagMode('any')}
          >
            任一
          </button>
        </div>
      ) : null}

      {tagList.length === 0 ? (
        <div className="side-hint">还没有标签，点右上角「添加」</div>
      ) : (
        <div className="chips">
          {tagList.map((tag) => {
            const selected = tagFilter.includes(tag)
            return (
              <span key={tag} className="chip-wrap">
                <button
                  className={`chip tag ${selected ? 'on' : ''}`}
                  type="button"
                  onClick={(event) => {
                    toggleTag(tag, event.ctrlKey || event.metaKey)
                    setView('all')
                  }}
                >
                  {tag}
                  <i>{tagCounts.get(tag) ?? 0}</i>
                </button>
                <span className="chip-tools">
                  <em
                    title="改名"
                    onClick={() => {
                      setDraft(tag)
                      setDialog({ kind: 'rename-tag', name: tag })
                    }}
                  >
                    ✎
                  </em>
                  <em
                    title="删除标签"
                    onClick={() =>
                      setDialog({ kind: 'delete-tag', name: tag, count: tagCounts.get(tag) ?? 0 })
                    }
                  >
                    ✕
                  </em>
                </span>
              </span>
            )
          })}
        </div>
      )}

      {tagFilter.length > 0 ? (
        <div className="side-actions">
          <span>
            {tagFilter.length} 个标签{tagMode === 'all' ? '（同时具备）' : '（任一具备）'}
          </span>
          <button type="button" onClick={() => useLibrary.setState({ tagFilter: [] })}>
            清除
          </button>
        </div>
      ) : null}

      <div className="side-foot">
        <div className="store-row">
          <Icon id="i-folder" size={13} />
          <span>本机书库</span>
          <b>{total} 本</b>
        </div>
        <button className="side-link" type="button" onClick={() => setBookmarksOpen(true)}>
          <Icon id="i-bm" size={13} />
          全部书签
        </button>
        <button className="side-link" type="button" onClick={() => setStatsOpen(true)}>
          <Icon id="i-chart" size={13} />
          阅读统计
        </button>
        <button className="side-link" type="button" onClick={() => setSettingsOpen(true)}>
          <Icon id="i-set" size={13} />
          设置
        </button>
      </div>

      {dialog ? (
        <div className="ctx-mask" onClick={() => setDialog(null)}>
          <div className="mini-dialog" onClick={(event) => event.stopPropagation()}>
            {dialog.kind === 'add-group' ? <h3>新建分组</h3> : null}
            {dialog.kind === 'rename-group' ? <h3>重命名分组</h3> : null}
            {dialog.kind === 'add-tag' ? <h3>新建标签</h3> : null}
            {dialog.kind === 'rename-tag' ? <h3>重命名标签</h3> : null}
            {dialog.kind === 'delete-group' ? (
              <>
                <h3>删除分组「{dialog.name}」？</h3>
                <p>
                  组内 {dialog.count} 本书会变成「未分类」，书籍本身不会被删除。分组删除后不可恢复。
                </p>
              </>
            ) : null}
            {dialog.kind === 'delete-tag' ? (
              <>
                <h3>删除标签「{dialog.name}」？</h3>
                <p>会从 {dialog.count} 本书上移除这个标签，删除后不可恢复。</p>
              </>
            ) : null}

            {dialog.kind === 'add-group' ||
            dialog.kind === 'rename-group' ||
            dialog.kind === 'add-tag' ||
            dialog.kind === 'rename-tag' ? (
              <input
                autoFocus
                value={draft}
                placeholder={
                  dialog.kind === 'add-tag' ? '例如：历史/政治/经济（用 / 分隔多个）' : '输入名称'
                }
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void submit()
                  if (event.key === 'Escape') setDialog(null)
                }}
              />
            ) : null}

            <div className="mini-actions">
              <button type="button" className="ghost" onClick={() => setDialog(null)}>
                取消
              </button>
              {dialog.kind === 'delete-group' || dialog.kind === 'delete-tag' ? (
                <button type="button" className="danger" onClick={() => void confirmDelete()}>
                  删除
                </button>
              ) : (
                <button type="button" className="primary" disabled={!draft.trim()} onClick={() => void submit()}>
                  保存
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </aside>
  )
}
