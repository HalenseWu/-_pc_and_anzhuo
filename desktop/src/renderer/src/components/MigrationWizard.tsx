import { useEffect, useState } from 'react'
import { useLibrary } from '../stores/library'

/** 旧版"分组"迁移向导：勾选保留为衍生分组的名字，其余转为标签 */
export function MigrationWizard(): React.JSX.Element | null {
  const pending = useLibrary((state) => state.pendingMigration)
  const resolveMigration = useLibrary((state) => state.resolveMigration)
  const [keep, setKeep] = useState<string[]>([])

  useEffect(() => {
    setKeep([])
  }, [pending?.join('|')])

  if (!pending || pending.length === 0) return null

  const toggle = (name: string): void => {
    setKeep((prev) => (prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]))
  }

  return (
    <div className="ctx-mask wizard-mask">
      <div className="wizard" onClick={(event) => event.stopPropagation()}>
        <h3>分组升级</h3>
        <p>
          新版把「分组」拆成了：<b>基础分组</b>（TXT / EPUB / PDF，自动）+
          <b>衍生分组</b>（小说 / 专业书籍 / 自定义）。
          你以前用过的分组名可以勾选保留为衍生分组，没勾选的会自动变成同名标签，不会丢数据。
        </p>
        <div className="wizard-list">
          {pending.map((name) => (
            <label key={name} className={`wizard-item ${keep.includes(name) ? 'on' : ''}`}>
              <input type="checkbox" checked={keep.includes(name)} onChange={() => toggle(name)} />
              <span className="box">{keep.includes(name) ? '✓' : ''}</span>
              <span className="wizard-name">{name}</span>
            </label>
          ))}
        </div>
        <div className="wizard-actions">
          <button type="button" className="btn-ghost" onClick={() => void resolveMigration([])}>
            全部转为标签
          </button>
          <button type="button" className="btn-solid" onClick={() => void resolveMigration(keep)}>
            确认（保留 {keep.length} 个分组）
          </button>
        </div>
      </div>
    </div>
  )
}
