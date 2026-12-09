<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
        <button class="btn" data-testid="export-json" type="button" @click="exportJson">
          导出JSON
        </button>
        <button class="btn" data-testid="batch-action" type="button" @click="batchAction">
          批量确认
        </button>
        <button class="btn ghost" data-testid="reset-module" type="button" @click="resetModule">
          重置数据
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <div v-if="crossModuleData" class="cross-module-panel">
      <h3>跨模块关联分析</h3>
      <div class="cross-grid">
        <article v-for="item in crossModuleData" :key="item.name" class="cross-card">
          <span class="cross-label">{{ item.name }}</span>
          <strong class="cross-value">{{ item.count }}</strong>
        </article>
      </div>
    </div>

    <div v-if="aggregationData" class="aggregation-panel">
      <h3>领域聚合摘要</h3>
      <div class="agg-grid">
        <article v-for="(value, key) in flatAggregations" :key="key" class="agg-card">
          <span class="agg-label">{{ key }}</span>
          <strong class="agg-value">{{ value }}</strong>
        </article>
      </div>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <section v-if="meta.key === 'waterfall'" class="phase-panel" data-testid="phase-query-panel">
      <h3>按实际加载阶段查找浏览器资源</h3>
      <p class="panel-hint">冷打开至滚入视口前图片为「未请求」，浏览器没有任何图片请求；滚入视口后才出现加载中/已完成/已放弃的真实下载。</p>
      <form class="phase-bar" @submit.prevent="runPhaseQuery">
        <label class="filter-item">
          <span>资源路径</span>
          <input v-model="phaseQuery.resourcePath" data-testid="phase-path" placeholder="如 /static/gallery/" />
        </label>
        <label class="filter-item">
          <span>加载阶段</span>
          <select v-model="phaseQuery.phase" data-testid="phase-select">
            <option v-for="phase in loadPhases" :key="phase" :value="phase">{{ phase }}</option>
          </select>
        </label>
        <button class="btn primary" data-testid="phase-query" type="submit">查找资源</button>
      </form>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>请求编号</th><th>资源路径</th><th>加载阶段</th><th>耗时毫秒</th><th>关联懒载</th><th>关联图片</th></tr>
          </thead>
          <tbody>
            <tr v-for="item in phaseResources" :key="item.requestNo" :data-testid="`phase-row-${item.requestNo}`">
              <td>{{ item.requestNo }}</td>
              <td>{{ item.resourcePath }}</td>
              <td>{{ item.phase }}</td>
              <td>{{ item.costMs }}</td>
              <td>{{ item.lazyRef || '-' }}</td>
              <td>{{ item.imagePath || '-' }}</td>
            </tr>
            <tr v-if="queried && !phaseResources.length">
              <td colspan="6" class="empty-state">该阶段没有命中的浏览器资源（未请求阶段本就不存在图片请求）</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="meta.key === 'lazy'" class="phase-panel" data-testid="review-panel">
      <h3>待复核清单（按实际加载阶段检索）</h3>
      <p class="panel-hint">只收录浏览器真实发起请求、复查人员实际能看到的图片；检索结论可领用进入复测。</p>
      <form class="phase-bar" @submit.prevent="runReviewQuery">
        <label class="filter-item">
          <span>资源路径</span>
          <input v-model="reviewQuery.resourcePath" data-testid="review-path" placeholder="按图片路径过滤" />
        </label>
        <label class="filter-item">
          <span>加载阶段</span>
          <select v-model="reviewQuery.phase" data-testid="review-phase-select">
            <option v-for="phase in reviewPhases" :key="phase" :value="phase">{{ phase }}</option>
          </select>
        </label>
        <button class="btn primary" data-testid="review-query" type="submit">检索待复核图片</button>
      </form>
      <p class="review-summary" data-testid="review-summary">
        共 {{ reviewStats.total }} 条，可领用 {{ reviewStats.claimable }} 条，已领用 {{ reviewStats.claimed }} 条
      </p>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>复核编号</th><th>懒载编号</th><th>组件路径</th><th>请求编号</th><th>实际图片</th><th>加载阶段</th><th>领用状态</th><th>操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="item in reviewItems" :key="item.reviewNo" :data-testid="`review-row-${item.requestNo}`">
              <td>{{ item.reviewNo }}</td>
              <td>{{ item.lazyRef || '-' }}</td>
              <td>{{ item.componentPath || '-' }}</td>
              <td>{{ item.requestNo }}</td>
              <td>{{ item.imagePath }}</td>
              <td>{{ item.phase }}</td>
              <td>{{ item.claimed ? '已领用' : '可领用' }}</td>
              <td>
                <button
                  v-if="!item.claimed"
                  class="link"
                  type="button"
                  :data-testid="`claim-${item.requestNo}`"
                  @click="claimReview(item)"
                >领用复测</button>
                <span v-else class="claimed-text">已在复测单跟踪</span>
              </td>
            </tr>
            <tr v-if="reviewQueried && !reviewItems.length">
              <td colspan="8" class="empty-state">没有可复核的图片：未请求阶段浏览器尚未下载，或该路径下暂无匹配资源</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="meta.key === 'recheck'" class="phase-panel" data-testid="recheck-sim-panel">
      <h3>浏览器换图并发模拟</h3>
      <p class="panel-hint">
        复测单只绑定领取时的原请求：原请求完成才能完成复测；若浏览器丢弃原请求，原申请保留放弃原因，再对实际新图另开复测单，后到图片不会顶替原单。
      </p>
      <form class="phase-bar" @submit.prevent="runAdvance">
        <label class="filter-item">
          <span>请求编号</span>
          <select v-model="simRequestNo" data-testid="sim-request">
            <option v-for="row in requestOptions" :key="row.requestNo" :value="row.requestNo">
              {{ row.requestNo }}（{{ row.phase }}）
            </option>
          </select>
        </label>
        <label class="filter-item">
          <span>目标阶段</span>
          <select v-model="simPhase" data-testid="sim-phase">
            <option v-for="phase in loadPhases.filter(p => p !== '未请求')" :key="phase" :value="phase">{{ phase }}</option>
          </select>
        </label>
        <button class="btn primary" data-testid="sim-apply" type="submit">应用浏览器阶段</button>
      </form>
      <div class="page-actions">
        <button class="btn" type="button" data-testid="sim-open-new" @click="openNewImageRecheck">
          对换图后的新图另开复测
        </button>
      </div>
    </section>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '-' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="anomalies.length" class="anomaly-panel">
      <h3>异常检测</h3>
      <ul>
        <li v-for="a in anomalies" :key="a.rowId + a.message" class="anomaly-item">{{ a.message }}</li>
      </ul>
    </div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  advanceRequestPhase,
  createEntry,
  crossModuleAnalysis,
  detectAnomalies,
  downloadEntries,
  exportJSON,
  findResourcesByPhase,
  getAggregations,
  listEntries,
  listPendingReviews,
  moduleMeta,
  openRecheckForNewImage,
  pendingReviewSummary,
  runAction as applyAction,
  batchAction as batchActionService,
  resetModule as resetModuleService,
} from '@/api/local-service'
import { LOAD_PHASES } from '@/data/types'
import type { EntryRow, LoadPhase, PhaseResource, PendingReviewItem } from '@/data/types'
import { listRows } from '@/data/local-store'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const crossModuleData = ref<{ name: string; count: number }[]>([])
const aggregationData = ref<Record<string, unknown> | null>(null)
const anomalies = ref<{ rowId: number; message: string }[]>([])

// 按实际加载阶段查找浏览器资源
const loadPhases = LOAD_PHASES
const phaseQuery = ref<{ resourcePath: string; phase: LoadPhase }>({ resourcePath: '', phase: '加载中' })
const phaseResources = ref<PhaseResource[]>([])
const queried = ref(false)

// 懒加载待复核清单：未请求阶段没有浏览器资源，不提供该入口
const reviewPhases = LOAD_PHASES.filter((phase) => phase !== '未请求')
const reviewQuery = ref<{ resourcePath: string; phase: LoadPhase }>({ resourcePath: '', phase: '加载中' })
const reviewItems = ref<PendingReviewItem[]>([])
const reviewQueried = ref(false)
const reviewStats = ref({ total: 0, claimable: 0, claimed: 0 })

// 复测单的浏览器换图并发模拟
const simRequestNo = ref('')
const simPhase = ref<LoadPhase>('已完成')
const requestOptions = ref<{ requestNo: string; phase: string }[]>([])

function runPhaseQuery() {
  phaseResources.value = findResourcesByPhase({
    resourcePath: phaseQuery.value.resourcePath,
    phase: phaseQuery.value.phase,
  })
  queried.value = true
}

function runReviewQuery() {
  const query = { resourcePath: reviewQuery.value.resourcePath, phase: reviewQuery.value.phase }
  reviewItems.value = listPendingReviews(query)
  reviewStats.value = pendingReviewSummary(query)
  reviewQueried.value = true
}

async function claimReview(item: PendingReviewItem) {
  errorMessage.value = ''
  const result = openRecheckForNewImage({
    lazyRef: item.lazyRef,
    requestNo: item.requestNo,
    imagePath: item.imagePath,
    note: `从懒加载待复核清单领用：${item.componentPath || item.lazyRef} 的实际可见图片`,
  })
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  runReviewQuery()
  await reload()
}

function loadRequestOptions() {
  requestOptions.value = listRows('waterfall')
    .filter((row) => String(row['加载阶段'] || '') !== '未请求')
    .map((row) => ({
      requestNo: String(row['请求编号'] || ''),
      phase: String(row['加载阶段'] || ''),
    }))
  if (!simRequestNo.value && requestOptions.value.length) {
    simRequestNo.value = requestOptions.value[0].requestNo
  }
}

async function runAdvance() {
  errorMessage.value = ''
  if (!simRequestNo.value) {
    errorMessage.value = '请选择要模拟的请求'
    return
  }
  const result = advanceRequestPhase(simRequestNo.value, simPhase.value)
  errorMessage.value = result.ok ? '' : result.message
  loadRequestOptions()
  await reload()
}

async function openNewImageRecheck() {
  errorMessage.value = ''
  // 默认取当前选中请求；实际场景由复查人在换图后的新请求上操作
  const target = requestOptions.value.find((row) => row.requestNo === simRequestNo.value)
  if (!target) {
    errorMessage.value = '请先选择换图后的新请求'
    return
  }
  const request = listRows('waterfall').find((row) => String(row['请求编号'] || '') === target.requestNo)
  const result = openRecheckForNewImage({
    lazyRef: String(request?.['关联懒载'] || ''),
    requestNo: target.requestNo,
    imagePath: String(request?.['关联图片'] || request?.['资源路径'] || ''),
  })
  errorMessage.value = result.ok ? '' : result.message
  await reload()
}

const flatAggregations = computed(() => {
  if (!aggregationData.value) return {}
  const flat: Record<string, string> = {}
  const walk = (obj: unknown, prefix: string) => {
    if (typeof obj !== 'object' || obj === null) {
      flat[prefix] = String(obj)
      return
    }
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      walk(value, prefix ? `${prefix}_${key}` : key)
    }
  }
  walk(aggregationData.value, '')
  return Object.fromEntries(Object.entries(flat).slice(0, 8))
})

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) =>
      row.status === (meta.key === 'recheck' ? '复测完成' : meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1]),
    ).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出CSV失败'
  }
}

async function exportJson() {
  errorMessage.value = ''
  try {
    const json = exportJSON(meta.key, filters.value)
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${meta.key}.json`
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
    URL.revokeObjectURL(url)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出JSON失败'
  }
}

async function batchAction() {
  errorMessage.value = ''
  try {
    const action = meta.actions[0]
    const result = batchActionService(meta.key, action)
    errorMessage.value = result.successCount > 0 ? `批量操作完成，成功${result.successCount}条` : '批量操作失败'
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '批量操作失败'
  }
}

async function resetModule() {
  errorMessage.value = ''
  if (!confirm(`确认重置${meta.name}所有数据？`)) return
  try {
    resetModuleService(meta.key)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '重置失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

async function loadCrossModuleData() {
  try {
    const analysis = crossModuleAnalysis()
    const item = analysis.find(a => a.key === meta.key)
    if (item && item.crossCheckCount > 0) {
      crossModuleData.value = analysis
        .filter(a => a.key !== meta.key && a.crossCheckCount > 0)
        .slice(0, 6)
        .map(a => ({ name: a.name, count: a.crossCheckCount }))
    }
  } catch { /* ignore */ }
}

async function loadAggregations() {
  try {
    aggregationData.value = getAggregations(meta.key)
  } catch { /* ignore */ }
}

async function loadAnomalies() {
  try {
    anomalies.value = detectAnomalies(meta.key)
  } catch { /* ignore */ }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
    await Promise.all([loadCrossModuleData(), loadAggregations(), loadAnomalies()])
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(() => {
  void reload()
  if (meta.key === 'waterfall') runPhaseQuery()
  if (meta.key === 'lazy') runReviewQuery()
  if (meta.key === 'recheck') loadRequestOptions()
})
</script>

<style scoped>
.cross-module-panel, .aggregation-panel, .anomaly-panel {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 16px;
}
.cross-module-panel h3, .aggregation-panel h3, .anomaly-panel h3 {
  margin: 0 0 12px;
  font-size: 14px;
  color: #475569;
}
.cross-grid, .agg-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px;
}
.cross-card, .agg-card {
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 10px 14px;
  text-align: center;
}
.cross-label, .agg-label {
  display: block;
  font-size: 12px;
  color: #64748b;
  margin-bottom: 4px;
}
.cross-value, .agg-value {
  display: block;
  font-size: 18px;
  font-weight: 700;
  color: #0f172a;
}
.anomaly-item {
  color: #dc2626;
  font-size: 13px;
  padding: 4px 0;
}
.phase-panel {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 16px;
  margin-bottom: 16px;
}
.phase-panel h3 {
  margin: 0 0 6px;
  font-size: 15px;
}
.panel-hint {
  font-size: 12px;
  color: var(--muted);
  margin: 0 0 12px;
}
.phase-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-end;
  margin-bottom: 12px;
}
.phase-bar select {
  font: inherit;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 8px;
  min-width: 140px;
}
.review-summary {
  font-size: 13px;
  margin: 0 0 10px;
}
.claimed-text {
  color: var(--muted);
  font-size: 12px;
}
.page-actions button {
  margin-right: 6px;
}
</style>