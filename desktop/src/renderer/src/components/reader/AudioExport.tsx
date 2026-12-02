import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../Icon'
import { useReader } from '../../stores/reader'
import { useTts } from '../../stores/tts'
import type { ExportEstimate, ExportFormat, ExportOptions, ExportProgress } from '../../../../shared/types'

interface AudioExportProps {
  open: boolean
  onClose: () => void
}

function shortName(path: string): string {
  if (!path) return '未选择'
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] || path
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0'
  if (bytes > 1073741824) return `${(bytes / 1073741824).toFixed(1)} GB`
  if (bytes > 1048576) return `${(bytes / 1048576).toFixed(0)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function formatDuration(seconds: number): string {
  if (!seconds) return '0 分钟'
  const h = Math.floor(seconds / 3600)
  const m = Math.round((seconds % 3600) / 60)
  if (h > 0) return `${h} 小时 ${m} 分`
  return `${m} 分钟`
}

export function AudioExport({ open, onClose }: AudioExportProps): React.JSX.Element | null {
  const book = useReader((state) => state.book)
  const chapters = useReader((state) => state.chapters)
  const config = useTts((state) => state.config)
  const loadTts = useTts((state) => state.load)
  const ttsStatus = useTts((state) => state.status)
  const ttsPlaying = useTts((state) => state.playing)

  const [models, setModels] = useState<{ gpt: string[]; sovits: string[]; refs: string[] }>({
    gpt: [],
    sovits: [],
    refs: []
  })
  const [format, setFormat] = useState<ExportFormat>('mp3')
  const [bitrate, setBitrate] = useState(128)
  const [merge, setMerge] = useState(false)
  const [normalize, setNormalize] = useState(true)
  const [readTitle, setReadTitle] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [rangeType, setRangeType] = useState<'all' | 'current' | 'range'>('all')
  const [startIdx, setStartIdx] = useState(0)
  const [endIdx, setEndIdx] = useState(0)
  const [outputDir, setOutputDir] = useState('')
  const [diskFree, setDiskFree] = useState(0)
  const [estimate, setEstimate] = useState<ExportEstimate | null>(null)
  const [progress, setProgress] = useState<ExportProgress | null>(null)
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)
  const progressRef = useRef<HTMLDivElement>(null)

  const chapterIds = useMemo(() => {
    if (chapters.length === 0) return []
    if (rangeType === 'all') return chapters.map((node) => node.id)
    const from = rangeType === 'current' ? 0 : Math.min(startIdx, endIdx)
    const to = rangeType === 'current' ? chapters.length - 1 : Math.max(startIdx, endIdx)
    return chapters.slice(from, to + 1).map((node) => node.id)
  }, [chapters, rangeType, startIdx, endIdx])

  const options: ExportOptions | null = book
    ? {
        bookId: book.id,
        chapterIds,
        outputDir,
        format,
        bitrate,
        merge,
        normalize,
        readTitle,
        speed
      }
    : null

  const modelsReady = Boolean(config?.gptWeights && config?.sovitsWeights && config?.refAudio)

  const refreshEstimate = useCallback(async () => {
    if (!book || chapterIds.length === 0) {
      setEstimate(null)
      return
    }
    const result = await window.wuya?.export.estimate(book.id, chapterIds, { format, bitrate, speed })
    if (result) setEstimate(result)
  }, [book, chapterIds, format, bitrate, speed])

  useEffect(() => {
    if (!open) return
    void loadTts()
    void window.wuya?.tts.scan().then((result) => {
      if (result) setModels(result)
    })
    setEndIdx(Math.max(0, chapters.length - 1))
    void window.wuya?.export.defaults().then((saved) => {
      if (!saved) return
      if (saved.outputDir) setOutputDir(saved.outputDir)
      setFormat(saved.format)
      setBitrate(saved.bitrate)
      setMerge(saved.merge)
      setNormalize(saved.normalize)
      setReadTitle(saved.readTitle)
      setSpeed(saved.speed)
    })
    void window.wuya?.export.status().then((state) => {
      if (!state) return
      setRunning(state.running)
      setPaused(state.paused)
      if (state.progress) setProgress(state.progress)
    })
  }, [open, loadTts, chapters.length])

  useEffect(() => {
    if (!open) return
    const off = window.wuya?.export.onProgress((next) => {
      setProgress(next)
      if (next.phase === 'done' || next.phase === 'error') {
        setRunning(false)
        setPaused(false)
        if (next.phase === 'error' && next.message) setError(next.message)
      }
    })
    return () => off?.()
  }, [open])

  useEffect(() => {
    void refreshEstimate()
  }, [refreshEstimate])

  useEffect(() => {
    if (!outputDir) {
      setDiskFree(0)
      return
    }
    void window.wuya?.export.diskFree(outputDir).then((value) => setDiskFree(value ?? 0))
  }, [outputDir])

  useEffect(() => {
    if (progress && progressRef.current) {
      progressRef.current.scrollTop = progressRef.current.scrollHeight
    }
  }, [progress])

  if (!open) return null

  const pickDir = async (): Promise<void> => {
    const dir = await window.wuya?.export.pickDir()
    if (dir) setOutputDir(dir)
  }

  const startExport = async (confirmed = false): Promise<void> => {
    setError(null)
    if (!options) return
    if (!outputDir) {
      setError('请先选择输出文件夹')
      return
    }
    if (!modelsReady) {
      setError('请先选择声音模型和参考音频')
      return
    }
    if (ttsPlaying) {
      setError('请先停止朗读，再开始导出')
      return
    }
    if (rangeType === 'all' && !confirmed) {
      setConfirmAll(true)
      return
    }
    setConfirmAll(false)
    const result = await window.wuya?.export.start(options)
    if (!result || !result.ok) {
      setError(result?.error ?? '导出失败')
      return
    }
    setRunning(true)
    setPaused(false)
  }

  const patchModel = async (patch: Record<string, string>): Promise<void> => {
    const next = await window.wuya?.tts.config.set(patch)
    if (next) useTts.setState({ config: next })
  }

  const percent = progress?.percent ?? 0
  const etaText = progress?.etaSec ? formatDuration(progress.etaSec) : '计算中…'

  return (
    <div className="export-mask" onClick={onClose}>
      <div className="export-panel" onClick={(event) => event.stopPropagation()}>
        <div className="export-head">
          <div>
            <h3>音频导出</h3>
            <p>{book ? `《${book.title}》 · ${chapters.length} 章` : '未打开书籍'}</p>
          </div>
          <button className="x" type="button" onClick={onClose}>
            <Icon id="i-x" size={12} />
          </button>
        </div>

        <div className={`export-body${running ? ' locked' : ''}`}>
          <section>
            <div className="export-sec">① 音源</div>
            {!modelsReady ? (
              <div className="tts-hint">请先选择声音模型和参考音频（与朗读共用同一套配置）</div>
            ) : null}
            <div className="set-row">
              <div className="set-label">GPT</div>
              <div className="set-ctl tts-ref">
                <select
                  className="tts-select"
                  value={config?.gptWeights ?? ''}
                  onChange={(event) => void patchModel({ gptWeights: event.target.value })}
                >
                  <option value="">未选择</option>
                  {models.gpt.map((path) => (
                    <option key={path} value={path}>
                      {shortName(path)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="set-row">
              <div className="set-label">SoVITS</div>
              <div className="set-ctl tts-ref">
                <select
                  className="tts-select"
                  value={config?.sovitsWeights ?? ''}
                  onChange={(event) => void patchModel({ sovitsWeights: event.target.value })}
                >
                  <option value="">未选择</option>
                  {models.sovits.map((path) => (
                    <option key={path} value={path}>
                      {shortName(path)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="set-row">
              <div className="set-label">参考音频</div>
              <div className="set-ctl tts-ref">
                <select
                  className="tts-select"
                  value={config?.refAudio ?? ''}
                  onChange={(event) => void patchModel({ refAudio: event.target.value })}
                >
                  <option value="">未选择</option>
                  {models.refs.map((path) => (
                    <option key={path} value={path}>
                      {shortName(path)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          <section>
            <div className="export-sec">② 导出范围</div>
            <div className="set-row">
              <div className="set-label">范围</div>
              <div className="set-ctl">
                <div className="seg">
                  <button
                    className={rangeType === 'all' ? 'on' : ''}
                    type="button"
                    onClick={() => setRangeType('all')}
                  >
                    整本
                  </button>
                  <button
                    className={rangeType === 'current' ? 'on' : ''}
                    type="button"
                    onClick={() => setRangeType('current')}
                  >
                    当前章往后
                  </button>
                  <button
                    className={rangeType === 'range' ? 'on' : ''}
                    type="button"
                    onClick={() => setRangeType('range')}
                  >
                    章节区间
                  </button>
                </div>
              </div>
            </div>
            {rangeType === 'range' ? (
              <div className="set-row">
                <div className="set-label">从…到</div>
                <div className="set-ctl tts-ref">
                  <select
                    className="tts-select"
                    value={startIdx}
                    onChange={(event) => setStartIdx(Number(event.target.value))}
                  >
                    {chapters.map((node, index) => (
                      <option key={node.id} value={index}>
                        {index + 1}. {node.title}
                      </option>
                    ))}
                  </select>
                  <select
                    className="tts-select"
                    value={endIdx}
                    onChange={(event) => setEndIdx(Number(event.target.value))}
                  >
                    {chapters.map((node, index) => (
                      <option key={node.id} value={index}>
                        {index + 1}. {node.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}
            <div className="export-stat">
              选中 {estimate?.chapters ?? chapterIds.length} 章 ·{' '}
              {((estimate?.chars ?? 0) / 10000).toFixed(1)} 万字
            </div>
          </section>

          <section>
            <div className="export-sec">③ 输出</div>
            <div className="set-row">
              <div className="set-label">文件夹</div>
              <div className="set-ctl tts-ref">
                <button className="path" type="button" onClick={() => void pickDir()}>
                  {outputDir || '点击选择输出文件夹（必选）'}
                </button>
              </div>
            </div>
            <div className="set-row">
              <div className="set-label">格式</div>
              <div className="set-ctl">
                <div className="seg">
                  {(['mp3', 'wav', 'flac'] as const).map((value) => (
                    <button
                      key={value}
                      className={format === value ? 'on' : ''}
                      type="button"
                      onClick={() => setFormat(value)}
                    >
                      {value.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {format === 'mp3' ? (
              <div className="set-row">
                <div className="set-label">码率</div>
                <div className="set-ctl">
                  <div className="seg">
                    {[64, 96, 128, 192].map((value) => (
                      <button
                        key={value}
                        className={bitrate === value ? 'on' : ''}
                        type="button"
                        onClick={() => setBitrate(value)}
                      >
                        {value}k
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
            <div className="set-row">
              <div className="set-label">文件</div>
              <div className="set-ctl">
                <div className="seg">
                  <button className={!merge ? 'on' : ''} type="button" onClick={() => setMerge(false)}>
                    每章一个
                  </button>
                  <button className={merge ? 'on' : ''} type="button" onClick={() => setMerge(true)}>
                    合并单文件
                  </button>
                </div>
              </div>
            </div>
            <div className="set-row">
              <div className="set-label">语速</div>
              <div className="set-ctl">
                <div className="seg">
                  {[0.75, 1, 1.25, 1.5, 2].map((value) => (
                    <button
                      key={value}
                      className={speed === value ? 'on' : ''}
                      type="button"
                      onClick={() => setSpeed(value)}
                    >
                      {value}×
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="set-row">
              <div className="set-label">选项</div>
              <div className="set-ctl tts-ref">
                <button
                  className={`toggle ${normalize ? 'on' : ''}`}
                  type="button"
                  onClick={() => setNormalize(!normalize)}
                >
                  音量归一化
                </button>
                <button
                  className={`toggle ${readTitle ? 'on' : ''}`}
                  type="button"
                  onClick={() => setReadTitle(!readTitle)}
                >
                  朗读章节标题
                </button>
              </div>
            </div>
          </section>

          <section>
            <div className="export-sec">④ 预估</div>
            <div className="export-est">
              <div>
                <span>语音时长</span>
                <b>{formatDuration(estimate?.seconds ?? 0)}</b>
              </div>
              <div>
                <span>合成耗时</span>
                <b>
                  {formatDuration(estimate?.synthSecondsLow ?? 0)} ~{' '}
                  {formatDuration(estimate?.synthSecondsHigh ?? 0)}
                </b>
              </div>
              <div>
                <span>文件体积</span>
                <b>{formatBytes(estimate?.bytes ?? 0)}</b>
              </div>
              <div>
                <span>磁盘剩余</span>
                <b className={diskFree && estimate && estimate.bytes * 1.1 > diskFree ? 'danger' : ''}>
                  {diskFree ? formatBytes(diskFree) : '选择文件夹后显示'}
                </b>
              </div>
            </div>
          </section>

          <section>
            <div className="export-sec">⑤ 进度</div>
            <div className="export-bar">
              <i style={{ width: `${percent}%` }} />
            </div>
            <div className="export-progress-line">
              <span>{percent}%</span>
              <span>
                {progress
                  ? `第 ${Math.min(progress.chapterIndex + 1, progress.chapterTotal)}/${progress.chapterTotal} 章 · ${progress.message ?? ''}`
                  : '尚未开始'}
              </span>
              <span>{running ? `预计还需 ${etaText}` : ''}</span>
            </div>
            {progress?.failures?.length ? (
              <div className="export-fail">
                失败 {progress.failures.length} 章：
                {progress.failures
                  .slice(0, 3)
                  .map((item) => item.title)
                  .join('、')}
                {progress.failures.length > 3 ? ' …' : ''}
              </div>
            ) : null}
            <div className="export-log" ref={progressRef}>
              {progress?.message ? <div>{progress.message}</div> : <div>等待开始…</div>}
            </div>
          </section>

          {error ? <div className="tts-error">{error}</div> : null}
        </div>

        <div className="export-actions">
          {!running ? (
            <button
              className="btn-solid"
              type="button"
              disabled={!outputDir || !modelsReady}
              onClick={() => void startExport(false)}
            >
              开始导出
            </button>
          ) : (
            <>
              <button
                className="btn-ghost"
                type="button"
                onClick={() => {
                  if (paused) {
                    void window.wuya?.export.resume()
                    setPaused(false)
                  } else {
                    void window.wuya?.export.pause()
                    setPaused(true)
                  }
                }}
              >
                {paused ? '继续' : '暂停'}
              </button>
              <button
                className="btn-ghost"
                type="button"
                onClick={() => {
                  void window.wuya?.export.cancel()
                  setRunning(false)
                  setPaused(false)
                }}
              >
                取消
              </button>
            </>
          )}
          <button
            className="btn-ghost"
            type="button"
            disabled={!outputDir}
            onClick={() => void window.wuya?.export.openDir(outputDir)}
          >
            打开目录
          </button>
          {ttsStatus?.ready ? <span className="export-ok">朗读服务就绪</span> : null}
        </div>

        {confirmAll ? (
          <div className="export-confirm-mask" onClick={() => setConfirmAll(false)}>
            <div className="export-confirm" onClick={(event) => event.stopPropagation()}>
              <h3>导出整本《{book?.title}》？</h3>
              <p>
                共 {estimate?.chapters ?? chapters.length} 章，预计语音
                {formatDuration(estimate?.seconds ?? 0)}，文件约{' '}
                <b>{formatBytes(estimate?.bytes ?? 0)}</b>。
              </p>
              <p>
                目标磁盘剩余 <b>{formatBytes(diskFree)}</b>
                {diskFree && estimate && estimate.bytes * 1.1 > diskFree ? '（空间不足，请换目录）' : ''}
              </p>
              <p className="export-warn">整本导出耗时可能很长，导出期间请保持电脑不睡眠。</p>
              <div className="mini-actions">
                <button type="button" className="ghost" onClick={() => setConfirmAll(false)}>
                  取消
                </button>
                <button type="button" className="primary" onClick={() => void startExport(true)}>
                  确认导出
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
