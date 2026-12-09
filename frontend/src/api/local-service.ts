import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult, PhaseQuery, PendingReviewItem } from '@/data/types'
import { domainFor } from '@/domain'
import * as waterfallDomain from '@/domain/waterfall'
import * as lazyDomain from '@/domain/lazy'
import * as recheckDomain from '@/domain/recheck'

const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚', '放弃', '标记放弃']
const TERMINAL_STATUSES = ['已确认', '复测完成', '已撤回']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) throw new Error(`没有登记名为 ${key} 的业务模块`)
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (!pairs.length) return rows
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const domain = domainFor(key)
  const missing = domain.validate(values)
  if (missing.length) {
    return { ok: false, message: `校验失败：${missing.join('、')}` }
  }
  const crossIssues = domain.validateCrossModule ? domain.validateCrossModule(values) : []
  if (crossIssues.length) {
    const warnings = crossIssues.join('; ')
    if (!warnings.includes('未找到')) {
      return { ok: false, message: `跨模块校验警告：${warnings}` }
    }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  const extraMsg = crossIssues.length ? ` (跨模块提示：${crossIssues.join(', ')})` : ''
  return { ok: true, message: `${meta.entity}已登记${extraMsg}` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const domain = domainFor(key)
  const target = domain.actionTarget(action)
  if (!target) return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  // 领域级动作守卫：复测单据此保证并发换图时后到图片不能顶替原复测办成成功。
  const guard = (domain as { guardAction?: (row: EntryRow, action: string) => string | null }).guardAction
  if (guard) {
    const blocked = guard(rows[index], action)
    if (blocked) return { ok: false, message: blocked }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: !TERMINAL_STATUSES.includes(target) && target !== lastStatus,
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)

  // 复测单状态变更后同步原请求结局，保证复查人打开原申请即可辨明原因。
  if (key === 'recheck') {
    syncRecheckOutcome(updated)
  }

  // 跨模块联动: 确认剖面后同步更新基线
  if (key === 'profile' && action === '确认剖面') {
    syncBaselineOnProfileConfirm(updated)
  }
  if (key === 'bundle' && action === '确认捆包') {
    syncChunksOnBundleConfirm(updated)
  }

  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

function syncBaselineOnProfileConfirm(profile: EntryRow): void {
  const version = String(profile['生效版本'] || '').trim()
  if (!version) return
  const baselines = listRows('baseline')
  const hasBaseline = baselines.some(row => String(row['基线版本'] || '') === version)
  if (!hasBaseline) {
    const newId = Math.max(0, ...baselines.map(r => Number(r.id) || 0)) + 1
    const baselineEntry: EntryRow = {
      id: newId,
      基线版本: version,
      测量指标: 'profile_confirm_auto',
      基线数值: '0',
      登记编号: `BASE-${String(newId).padStart(4, '0')}`,
      负责人: String(profile['负责人'] || 'system'),
      生效版本: version,
      附注: `由${profile['剖面名称']}确认时自动生成`,
      status: '草稿',
      pending: true,
      abnormal: false,
    }
    saveRows('baseline', [...baselines, baselineEntry])
  }
}

function syncChunksOnBundleConfirm(bundle: EntryRow): void {
  const bundleName = String(bundle['捆包名称'] || '').trim()
  if (!bundleName) return
  const chunks = listRows('chunk')
  const affectedChunks = chunks.filter(row => String(row['所属捆包'] || '').includes(bundleName))
  if (!affectedChunks.length) return
  const updatedChunks = chunks.map(row => {
    if (String(row['所属捆包'] || '').includes(bundleName) && row.status === '草稿') {
      return { ...row, status: '待确认', pending: true }
    }
    return row
  })
  saveRows('chunk', updatedChunks)
}

export function batchCreate(key: string, entries: Record<string, string>[]): { results: ActionResult[]; successCount: number } {
  const results: ActionResult[] = []
  let successCount = 0
  for (const entry of entries) {
    const result = createEntry(key, entry)
    results.push(result)
    if (result.ok) successCount++
  }
  return { results, successCount }
}

export function batchAction(key: string, action: string): { results: ActionResult[]; successCount: number } {
  const rows = listRows(key)
  const results: ActionResult[] = []
  let successCount = 0
  for (const row of rows) {
    if (row.status === '草稿') {
      const result = runAction(key, Number(row.id), action)
      results.push(result)
      if (result.ok) successCount++
    }
  }
  return { results, successCount }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(key: string, filters: Record<string, string> = {}): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => String(row[field] ?? '')), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function exportAllModules(): { filename: string; content: string } {
  const allModuleRows = allRows()
  const lines: string[] = ['module,id,status,']
  for (const [key, rows] of Object.entries(allModuleRows)) {
    const meta = moduleMeta(key)
    if (!lines.length) lines.push(`module,id,${meta.fields.join(',')},status`)
    for (const row of rows) {
      lines.push([key, row.id, ...meta.fields.map(f => String(row[f] ?? '')), row.status].map(csvCell).join(','))
    }
  }
  return { filename: 'all-modules-export.csv', content: `\uFEFF${lines.join('\n')}` }
}

export function exportJSON(key: string, filters: Record<string, string> = {}): string {
  const rows = filterRows(listRows(key), filters)
  return JSON.stringify({ module: key, exportedAt: new Date().toISOString(), count: rows.length, rows }, null, 2)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}

export function crossModuleAnalysis(): { key: string; name: string; crossCheckCount: number }[] {
  const modules = [...MODULE_BY_KEY.values()]
  return modules.map(meta => {
    const rows = listRows(meta.key)
    let crossCheckCount = 0
    const domain = domainFor(meta.key)
    if (domain.validateCrossModule) {
      for (const row of rows) {
        const values: Record<string, string> = {}
        for (const field of meta.fields) {
          values[field] = String(row[field] ?? '')
        }
        const issues = domain.validateCrossModule(values)
        crossCheckCount += issues.length
      }
    }
    return { key: meta.key, name: meta.name, crossCheckCount }
  })
}

export function detectAnomalies(key: string): { rowId: number; message: string }[] {
  const domain = domainFor(key)
  if (domain.detectAnomalies) {
    return domain.detectAnomalies(listRows(key))
  }
  return []
}

export function getAggregations(key: string): Record<string, unknown> | null {
  const domain = domainFor(key)
  if (domain.aggregations) {
    return domain.aggregations(listRows(key))
  }
  return null
}

/** 按浏览器实际加载阶段查找资源（图片请求）。 */
export function findResourcesByPhase(query: PhaseQuery) {
  return waterfallDomain.findByPhase(query)
}

/** 懒加载项的待复核清单：只反映浏览器实际请求并显示过的图片，可按阶段检索。 */
export function listPendingReviews(query: PhaseQuery): PendingReviewItem[] {
  return lazyDomain.buildPendingReview(query)
}

/** 待复核清单的领用情况汇总。 */
export function pendingReviewSummary(query: PhaseQuery) {
  return lazyDomain.reviewSummary(query)
}

/**
 * 模拟浏览器侧阶段流转（滚动进视口、下载完成、换图丢弃请求）。
 * 同时把结局同步给所有引用该请求的复测单，复查人打开原申请即可看到能否继续。
 */
export function advanceRequestPhase(requestNo: string, phase: import('@/data/types').LoadPhase, costMs?: number): ActionResult {
  const before = waterfallDomain.phaseOfRequest(requestNo)
  if (!before) return { ok: false, message: `加载时序中未找到请求 ${requestNo}` }
  try {
    waterfallDomain.updatePhase(requestNo, phase, costMs)
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '阶段流转失败' }
  }
  syncRechecksForRequest(requestNo)
  return { ok: true, message: `请求 ${requestNo} 已从「${before}」流转到「${phase}」` }
}

/** 复测单引用的请求发生变化后，回写原请求结局；不改变复测单本身状态。 */
function syncRechecksForRequest(requestNo: string): void {
  const rechecks = listRows('recheck')
  if (!rechecks.length) return
  const updated = rechecks.map((row) =>
    String(row['原请求编号'] || '') === requestNo
      ? { ...row, 原请求结局: recheckDomain.currentOutcome(row) }
      : row,
  )
  saveRows('recheck', updated)
}

function syncRecheckOutcome(row: EntryRow): void {
  const rechecks = listRows('recheck')
  const index = rechecks.findIndex((item) => Number(item.id) === Number(row.id))
  if (index < 0) return
  const outcome = recheckDomain.currentOutcome(row)
  const next = [...rechecks]
  next[index] = { ...next[index], 原请求结局: outcome, 复测状态: String(row.status) }
  saveRows('recheck', next)
}

/**
 * 浏览器丢弃原请求后，为实际显示的新图另开一张可复测的记录。
 * 原复测单仍保留原申请与放弃原因，二者互不顶替。
 */
export function openRecheckForNewImage(input: {
  lazyRef: string
  requestNo: string
  imagePath: string
  reviewer?: string
  note?: string
}): ActionResult {
  const request = listRows('waterfall').find((row) => String(row['请求编号'] || '') === input.requestNo)
  if (!request) return { ok: false, message: `加载时序中未找到新请求 ${input.requestNo}` }
  const exists = listRows('recheck').some((row) => String(row['原请求编号'] || '') === input.requestNo)
  if (exists) return { ok: false, message: `新请求 ${input.requestNo} 已存在复测单，不能重复另开` }
  const entry = recheckDomain.openRecheckForNewImage(input)
  return { ok: true, message: `已为新图另开复测单 ${String(entry['复测编号'])}，原申请保留可查` }
}