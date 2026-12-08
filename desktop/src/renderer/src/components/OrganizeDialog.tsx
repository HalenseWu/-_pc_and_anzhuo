import { useEffect, useState } from 'react'
import { Icon } from './Icon'
import { useLibrary } from '../stores/library'

export function OrganizeDialog(): React.JSX.Element | null {
  const book = useLibrary((state) => state.organizing)
  const taxonomy = useLibrary((state) => state.taxonomy)
  const addTags = useLibrary((state) => state.addTags)
  const setOrganizing = useLibrary((state) => state.setOrganizing)
  const organize = useLibrary((state) => state.organize)

  const [category, setCategory] = useState<string | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const [draft, setDraft] = useState('')

  useEffect(() => {
    if (!book) return
    setCategory(book.category ?? null)
    setTags(book.tags ?? [])
    setDraft('')
  }, [book?.id])

  if (!book) return null

  const groups = taxonomy?.groups ?? []
  const tagOptions = [...new Set([...(taxonomy?.tags ?? []), ...(book.tags ?? [])])]
    .filter((tag) => !tags.includes(tag))
    .sort()

  const addTag = (value: string): void => {
    const names = value
      .split(/[/／,，、;；]+/)
      .map((item) => item.trim().replace(/\s+/g, ' '))
      .filter(Boolean)
    if (names.length === 0) {
      setDraft('')
      return
    }
    setTags((prev) => [...new Set([...prev, ...names])])
    setDraft('')
  }

  const save = (): void => {
    void addTags(tags)
    void organize(book.id, { category, tags })
  }

  return (
    <div className="org-mask" onClick={() => setOrganizing(null)}>
      <div className="org-panel" onClick={(event) => event.stopPropagation()}>
        <div className="org-head">
          <span>整理《{book.title}》</span>
          <button className="org-x" type="button" onClick={() => setOrganizing(null)}>
            <Icon id="i-x" size={13} />
          </button>
        </div>

        <div className="org-row column">
          <span className="org-label">基础分组（按文件类型自动）</span>
          <div className="org-base">
            <span className={`box on`} />
            {book.format}
          </div>
        </div>

        <div className="org-row column">
          <span className="org-label">衍生分组（只能选一个）</span>
          <div className="org-groups">
            <button
              type="button"
              className={`org-group ${category === null ? 'on' : ''}`}
              onClick={() => setCategory(null)}
            >
              未分类
            </button>
            {groups.map((group) => (
              <button
                key={group.id}
                type="button"
                className={`org-group ${category === group.id ? 'on' : ''}`}
                onClick={() => setCategory(group.id)}
              >
                {group.name}
              </button>
            ))}
          </div>
        </div>

        <div className="org-row column">
          <span className="org-label">标签（可多选）</span>
          <div className="org-tags">
            {tags.length === 0 ? <span className="org-empty">还没有标签</span> : null}
            {tags.map((tag) => (
              <span className="org-tag" key={tag}>
                {tag}
                <button
                  type="button"
                  title="移除"
                  onClick={() => setTags(tags.filter((item) => item !== tag))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <input
            className="org-input"
            value={draft}
            placeholder="输入标签后回车（支持 历史/政治 一次多个）"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                addTag(draft)
              }
            }}
          />
          {tagOptions.length > 0 ? (
            <div className="org-suggest">
              {tagOptions.slice(0, 14).map((tag) => (
                <button key={tag} type="button" onClick={() => addTag(tag)}>
                  + {tag}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="org-actions">
          <button className="btn-ghost" type="button" onClick={() => setOrganizing(null)}>
            取消
          </button>
          <button className="btn-solid" type="button" onClick={save}>
            保存
          </button>
        </div>
      </div>
    </div>
  )
}
