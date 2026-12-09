import type { EntryRow, LoadPhase, PhaseQuery, PhaseResource } from '@/data/types'
import { LOAD_PHASES } from '@/data/types'
import { listRows, saveRows } from '@/data/local-store'

export const MODULE = 'waterfall'
export const ENTITY = '加载时序'
export const NAME = '加载时序'
export const OPERATION_TERM = "记录时序"
export const FIELDS = ["请求编号", "资源路径", "耗时毫秒", "加载阶段", "关联懒载", "关联图片", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["请求编号", "资源路径", "耗时毫秒", "加载阶段"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"记录时序": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

/** 图片资源后缀，用于区分浏览器图片请求与脚本/接口请求。 */
const IMAGE_PATTERN = /\.(png|jpg|jpeg|gif|svg|webp|avif|bmp|ico)($|\?)/i

export function isImageResource(path: string): boolean {
  return IMAGE_PATTERN.test(String(path || ''))
}

export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
  const warnings: string[] = []
  const requestId = (values['请求编号'] || '').trim()
  if (requestId && !/^WATE-\d{4}$/.test(requestId)) {
    warnings.push('请求编号格式应为WATE-XXXX')
  }
  const cost = parseInt((values['耗时毫秒'] || '').trim(), 10)
  if (isNaN(cost) || cost < 0) {
    warnings.push('耗时毫秒必须为非负整数')
  }
  if (cost > 60000) {
    warnings.push('单请求耗时超过60秒，请确认是否为长轮询或慢请求')
  }
  const phase = (values['加载阶段'] || '').trim()
  if (phase && !LOAD_PHASES.includes(phase as LoadPhase)) {
    warnings.push(`加载阶段应为${LOAD_PHASES.join('、')}之一`)
  }
  // 未请求表示浏览器尚未发起下载，不应已有耗时；已放弃同理保留已发生耗时但不允许记为完成态。
  if (phase === '未请求' && !isNaN(cost) && cost > 0) {
    warnings.push('加载阶段为未请求时浏览器尚未发起下载，耗时毫秒应为0')
  }
  const registeredId = (values['登记编号'] || '').trim()
  const waterfalls = listRows(MODULE)
  if (registeredId && waterfalls.some(row => row['登记编号'] === registeredId)) {
    warnings.push(`登记编号 ${registeredId} 已被使用`)
  }
  return missing.length ? missing : warnings
}

export function validateCrossModule(values: Record<string, string>): string[] {
  const issues: string[] = []
  const resourcePath = (values['资源路径'] || '').trim()
  if (resourcePath) {
    const caches = listRows('cache')
    if (caches.length && !caches.some(row => String(row['资源路径'] || '').includes(resourcePath))) {
      issues.push('未找到与该资源路径匹配的缓存策略')
    }
  }
  return issues
}

/**
 * 按浏览器实际加载阶段查找资源。
 * 图片在冷打开到滚入视口前处于“未请求”，此时没有任何浏览器资源可查；
 * 只有真实发起过下载的阶段（加载中/已完成/已放弃）才会命中。
 */
export function findByPhase(query: PhaseQuery): PhaseResource[] {
  const keyword = (query.resourcePath || '').trim()
  return listRows(MODULE)
    .filter((row) => String(row['加载阶段'] || '') === query.phase)
    .filter((row) => !keyword || String(row['资源路径'] || '').includes(keyword))
    .map((row) => ({
      rowId: Number(row.id),
      requestNo: String(row['请求编号'] || ''),
      resourcePath: String(row['资源路径'] || ''),
      phase: String(row['加载阶段'] || '') as LoadPhase,
      costMs: parseInt(String(row['耗时毫秒'] || '0'), 10) || 0,
      lazyRef: String(row['关联懒载'] || ''),
      imagePath: String(row['关联图片'] || ''),
    }))
}

/** 取一条时序记录当前的加载阶段。 */
export function phaseOfRequest(requestNo: string): LoadPhase | undefined {
  const row = listRows(MODULE).find((item) => String(item['请求编号'] || '') === requestNo)
  return row ? (String(row['加载阶段'] || '') as LoadPhase) : undefined
}

/** 阶段流转：模拟浏览器侧资源生命周期更新（滚动触发、下载完成、请求被丢弃）。 */
export function updatePhase(requestNo: string, phase: LoadPhase, costMs?: number): EntryRow {
  const rows = listRows(MODULE)
  const index = rows.findIndex((row) => String(row['请求编号'] || '') === requestNo)
  if (index < 0) throw new Error(`加载时序中未找到请求 ${requestNo}`)
  const current = String(rows[index]['加载阶段'] || '') as LoadPhase
  const allowed: Record<LoadPhase, LoadPhase[]> = {
    未请求: ['加载中', '已放弃'],
    加载中: ['已完成', '已放弃'],
    已完成: [],
    已放弃: [],
  }
  if (phase !== current && !allowed[current].includes(phase)) {
    throw new Error(`请求 ${requestNo} 当前阶段「${current}」不能流转到「${phase}」`)
  }
  const next: EntryRow = {
    ...rows[index],
    加载阶段: phase,
    ...(costMs === undefined ? {} : { 耗时毫秒: costMs }),
  }
  const updated = [...rows]
  updated[index] = next
  saveWaterfall(updated)
  return next
}

// 局部引入避免与服务层形成循环依赖。
function saveWaterfall(rows: EntryRow[]): void {
  saveRows(MODULE, rows)
}

export function aggregations(rows: EntryRow[]) {
  const totalCost = rows.reduce((sum, row) => {
    const cost = parseInt(String(row['耗时毫秒'] || '0'), 10)
    return sum + (isNaN(cost) ? 0 : cost)
  }, 0)
  const confirmed = rows.filter(row => row.status === '已确认').length
  const slowRequests = rows.filter(row => {
    const cost = parseInt(String(row['耗时毫秒'] || '0'), 10)
    return !isNaN(cost) && cost > 5000
  }).length
  const resourceTypes = categorizeResources(rows)
  const phaseDistribution = Object.fromEntries(
    LOAD_PHASES.map((phase) => [phase, rows.filter((row) => String(row['加载阶段'] || '') === phase).length]),
  ) as Record<LoadPhase, number>
  return {
    totalCostMs: totalCost,
    totalCostSec: Math.round(totalCost / 1000 * 100) / 100,
    avgCostMs: rows.length ? Math.round(totalCost / rows.length) : 0,
    slowRequests,
    confirmedTimelines: confirmed,
    resourceTypes,
    phaseDistribution,
    p50: calcPercentile(rows, 50),
    p90: calcPercentile(rows, 90),
    p99: calcPercentile(rows, 99),
    waterfallScore: calcWaterfallHealth(rows),
  }
}

function categorizeResources(rows: EntryRow[]): Record<string, number> {
  const cats: Record<string, number> = {}
  for (const row of rows) {
    const path = String(row['资源路径'] || '')
    let category = 'other'
    if (/\.(js|mjs)($|\?)/i.test(path)) category = 'js'
    else if (/\.(css)($|\?)/i.test(path)) category = 'css'
    else if (isImageResource(path)) category = 'image'
    else if (/\.(woff2?|ttf|otf|eot)($|\?)/i.test(path)) category = 'font'
    else if (/\.(json|xml)($|\?)/i.test(path)) category = 'data'
    else if (/\/api\//i.test(path)) category = 'api'
    cats[category] = (cats[category] || 0) + 1
  }
  return cats
}

function calcPercentile(rows: EntryRow[], p: number): number {
  if (!rows.length) return 0
  const costs = rows.map(row => {
    const cost = parseInt(String(row['耗时毫秒'] || '0'), 10)
    return isNaN(cost) ? 0 : cost
  }).sort((a, b) => a - b)
  const idx = Math.ceil(p / 100 * costs.length) - 1
  return costs[Math.max(0, Math.min(idx, costs.length - 1))]
}

function calcWaterfallHealth(rows: EntryRow[]): number {
  if (!rows.length) return 0
  const avg = parseInt(String(rows.reduce((s, r) => {
    const c = parseInt(String(r['耗时毫秒'] || '0'), 10)
    return s + (isNaN(c) ? 0 : c)
  }, 0) / rows.length))
  const confirmed = rows.filter(row => row.status === '已确认').length
  const perfScore = Math.max(0, 100 - Math.min(avg / 10, 100))
  const statusScore = rows.length ? confirmed / rows.length * 100 : 0
  return Math.round((perfScore * 0.6 + statusScore * 0.4))
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}聚合快照`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
    aggregations: aggregations(rows),
  }
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function detectAnomalies(rows: EntryRow[]): { rowId: number; message: string }[] {
  const anomalies: { rowId: number; message: string }[] = []
  for (const row of rows) {
    const cost = parseInt(String(row['耗时毫秒'] || '0'), 10)
    if (!isNaN(cost) && cost > 30000) {
      anomalies.push({ rowId: Number(row.id), message: `请求${row['请求编号']}耗时${cost}ms，超过30秒` })
    }
    if (!isNaN(cost) && cost === 0 && String(row['加载阶段'] || '') !== '未请求') {
      anomalies.push({ rowId: Number(row.id), message: `请求${row['请求编号']}耗时为0，可能为缓存命中` })
    }
    if (String(row['加载阶段'] || '') === '已放弃') {
      anomalies.push({ rowId: Number(row.id), message: `请求${row['请求编号']}已被浏览器丢弃，需核对换图原因` })
    }
  }
  return anomalies
}
