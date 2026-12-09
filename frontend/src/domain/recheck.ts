import type { EntryRow } from '@/data/types'
import { listRows, saveRows } from '@/data/local-store'

export const MODULE = 'recheck'
export const ENTITY = '复测单'
export const NAME = '复测单'
export const OPERATION_TERM = "领取复测"
export const FIELDS = ["复测编号", "懒载编号", "原请求编号", "图片路径", "复测状态", "复测人", "原请求结局", "结论说明"]
export const REQUIRED_FIELDS = ["复测编号", "懒载编号", "原请求编号", "图片路径"]
export const STATUS_ORDER = ["待领取", "复测中", "复测完成", "原请求放弃", "已撤回"]
export const ACTION_RULES: Record<string, string> = {
  领取复测: "复测中",
  完成复测: "复测完成",
  标记放弃: "原请求放弃",
  撤回记录: "已撤回",
}

/** 复测单与浏览器请求阶段的结局映射。 */
const OUTCOME_BY_PHASE: Record<string, string> = {
  未请求: '未请求',
  加载中: '加载中',
  已完成: '已完成',
  已放弃: '浏览器已丢弃',
}

export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
  const warnings: string[] = []
  const no = (values['复测编号'] || '').trim()
  if (no && !/^RECH-\d{4}$/.test(no)) {
    warnings.push('复测编号格式应为RECH-XXXX')
  }
  const rows = listRows(MODULE)
  if (no && rows.some((row) => row['复测编号'] === no)) {
    warnings.push(`复测编号 ${no} 已被使用`)
  }
  const requestNo = (values['原请求编号'] || '').trim()
  if (requestNo) {
    const waterfalls = listRows('waterfall')
    const target = waterfalls.find((row) => String(row['请求编号'] || '') === requestNo)
    if (!target) {
      warnings.push(`原请求编号 ${requestNo} 在加载时序中未找到`)
    } else if (String(target['加载阶段'] || '') === '未请求') {
      warnings.push('该请求浏览器尚未发起下载（未请求阶段），不能领取复测')
    }
  }
  return missing.length ? missing : warnings
}

export function validateCrossModule(values: Record<string, string>): string[] {
  const issues: string[] = []
  const lazyRef = (values['懒载编号'] || '').trim()
  if (lazyRef) {
    const lazies = listRows('lazy')
    if (lazies.length && !lazies.some((row) => String(row['登记编号'] || '') === lazyRef)) {
      issues.push(`懒载编号 ${lazyRef} 在懒加载项中未找到`)
    }
  }
  const imagePath = (values['图片路径'] || '').trim()
  if (imagePath) {
    const images = listRows('image')
    if (images.length && !images.some((row) => String(row['图片路径'] || '') === imagePath)) {
      issues.push('该图片路径在图片加载模块中未找到')
    }
  }
  return issues
}

/**
 * 并发守卫：复测动作必须与原申请绑定的请求阶段一致。
 * 同一次复测期间即使出现第二个真实图片请求（换图），后到的请求也不能顶替原复测办成成功。
 */
export function guardAction(row: EntryRow, action: string): string | null {
  const status = String(row.status || '')
  const requestNo = String(row['原请求编号'] || '')
  const waterfalls = listRows('waterfall')
  const request = waterfalls.find((item) => String(item['请求编号'] || '') === requestNo)
  const phase = request ? String(request['加载阶段'] || '') : ''

  if (action === '领取复测') {
    if (status !== '待领取') return `复测单${row['复测编号']}已被领取或已结案，不能重复领取`
    if (!request) return `原请求 ${requestNo} 已不存在，无法领取`
    if (phase === '未请求') return '原请求浏览器尚未发起下载，无实际可见图片可复核'
    return null
  }

  if (action === '完成复测') {
    if (status !== '复测中') return '只有复测中的单据可以完成复测'
    if (!request) return `原申请绑定的请求 ${requestNo} 已找不到，不能按完成处理`
    // 关键守卫：只认原申请那张图。后来换图产生的新请求即使先完成，也不能让本单成功。
    if (phase !== '已完成') {
      return phase === '已放弃'
        ? `原请求 ${requestNo} 已被浏览器丢弃，不能完成复测；请改用「标记放弃」辨明原因，并对实际新图另开复测单`
        : `原请求 ${requestNo} 仍处于「${phase}」，尚未完成；换图后的并发新请求不能顶替本复测单`
    }
    return null
  }

  if (action === '标记放弃') {
    if (status !== '复测中') return '只有复测中的单据可以标记原请求放弃'
    if (!request) return `原申请绑定的请求 ${requestNo} 已找不到`
    if (phase !== '已放弃') {
      return `原请求 ${requestNo} 当前阶段为「${phase || '未知'}」，未被浏览器丢弃，不能标记放弃`
    }
    return null
  }

  return null
}

/** 从加载时序回写原请求结局，供复测人判断已领取的工作能否继续。 */
export function currentOutcome(row: EntryRow): string {
  const requestNo = String(row['原请求编号'] || '')
  const request = listRows('waterfall').find((item) => String(item['请求编号'] || '') === requestNo)
  if (!request) return '原请求缺失'
  return OUTCOME_BY_PHASE[String(request['加载阶段'] || '')] ?? String(request['加载阶段'] || '')
}

/** 浏览器丢弃原请求后，为实际显示的新图另开一张可复测的记录。 */
export function openRecheckForNewImage(input: {
  lazyRef: string
  requestNo: string
  imagePath: string
  reviewer?: string
  note?: string
}): EntryRow {
  const rows = listRows(MODULE)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const no = `RECH-${String(id).padStart(4, '0')}`
  const entry: EntryRow = {
    id,
    复测编号: no,
    懒载编号: input.lazyRef,
    原请求编号: input.requestNo,
    图片路径: input.imagePath,
    复测状态: '待领取',
    复测人: input.reviewer ?? '',
    原请求结局: '加载中',
    结论说明: input.note ?? `针对换图后实际显示的新图 ${input.imagePath} 另开的复测记录`,
    status: '待领取',
    pending: true,
    abnormal: false,
  }
  saveRows(MODULE, [...rows, entry])
  return entry
}

export function aggregations(rows: EntryRow[]) {
  const byStatus = Object.fromEntries(
    STATUS_ORDER.map((status) => [status, rows.filter((row) => String(row.status) === status).length]),
  )
  const inProgress = byStatus['复测中'] ?? 0
  const finished = byStatus['复测完成'] ?? 0
  const abandoned = byStatus['原请求放弃'] ?? 0
  return {
    totalRechecks: rows.length,
    ...byStatus,
    inProgress,
    finished,
    abandoned,
    distinctImages: new Set(rows.map((row) => String(row['图片路径'] || ''))).size,
  }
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
    const requestNo = String(row['原请求编号'] || '')
    const request = listRows('waterfall').find((item) => String(item['请求编号'] || '') === requestNo)
    const phase = request ? String(request['加载阶段'] || '') : ''
    if (phase === '已放弃' && String(row.status) === '复测中') {
      anomalies.push({
        rowId: Number(row.id),
        message: `复测单${row['复测编号']}的原请求 ${requestNo} 已被浏览器丢弃，需标记放弃并对新图另开复测`,
      })
    }
    if (phase && phase !== '未请求' && String(row.status) === '待领取') {
      anomalies.push({ rowId: Number(row.id), message: `复测单${row['复测编号']}对应图片已在浏览器可见，长期无人领取` })
    }
  }
  return anomalies
}
