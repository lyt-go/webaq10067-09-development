# 性能剖析分析台

登记性能剖析剖面，核对操作前后的资源传输时间序列及脚本加载差异。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 剖析剖面 | `profile` | 剖析剖面 | 剖面名称、采集时刻、页面URL |
| 资源捆包 | `bundle` | 资源捆包 | 捆包名称、文件数量、总体积 |
| 拆包分片 | `chunk` | 拆包分片 | 分片编号、所属捆包、分片尺寸 |
| 加载时序 | `waterfall` | 加载时序 | 请求编号、资源路径、耗时毫秒 |
| 脚本开销 | `scriptcost` | 脚本开销 | 脚本路径、解析耗时、执行耗时 |
| 布局偏移 | `layout` | 布局偏移 | 偏移分数、触发元素、记录时刻 |
| 绘制事件 | `paint` | 绘制事件 | 事件类型、涉及元素、发生时刻 |
| 缓存策略 | `cache` | 缓存策略 | 资源路径、缓存命中、过期策略 |
| 预加载项 | `prefetch` | 预加载项 | 目标路径、预载策略、触发时机 |
| 字体加载 | `font` | 字体加载 | 字体名称、文件格式、加载耗时 |
| 图片加载 | `image` | 图片加载 | 图片路径、原始尺寸、压缩比 |
| 三方脚本 | `thirdparty` | 三方脚本 | 脚本来源、注入方式、加载后果 |
| DOM节点 | `dom` | DOM节点 | 节点标签、子节点数、渲染时刻 |
| 懒加载项 | `lazy` | 懒加载项 | 组件路径、可见阈值、触发滚动 |
| 复测单 | `recheck` | 复测单 | 复测编号、懒载编号、原请求编号、图片路径、复测状态、原请求结局 |
| 摇树结果 | `tree` | 摇树结果 | 入口模块、移除导出、回收体积 |
| 性能报告 | `report` | 性能报告 | 报告标题、覆盖版本、生成时刻 |
| 性能基线 | `baseline` | 性能基线 | 基线版本、测量指标、基线数值 |
| 对比分析 | `compare` | 对比分析 | 基准剖面、目标剖面、差异比率 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `perf-profile-desk:entries` 这一项，或调用 `resetModule(模块)`。

## 懒加载图片的阶段检索与并发复测

图册里的图片懒加载在本工具中按浏览器真实生命周期建模，加载时序新增「加载阶段」字段，
取值为 `未请求 / 加载中 / 已完成 / 已放弃`：

- 冷打开到滚入视口前图片处于 **未请求**，浏览器没有任何图片请求；加载时序页可按阶段查到
  该占位记录，但它不会进入懒加载项的待复核清单（没有实际可见图片可领用）。
- 滚入视口后才出现真实下载。同一位置在首笔下载期间换图时，浏览器会产生两笔真实图片请求，
  二者分别是独立时序记录（如 `WATE-0006` 原图、`WATE-0007` 换图新图）。
- 懒加载项页的 **待复核清单** 按实际加载阶段检索，只收录浏览器真实请求、复查人员实际能
  看到的图片；每条可领用为复测单，已开过复测单的请求不会重复领用。
- 复测单只绑定领取时的原请求，`recheck.ts` 的 `guardAction` 做并发守卫：
  - 原请求未到「已完成」时，即使换图后的新请求先完成，也不能把原复测办成成功；
  - 原请求完成后，原申请回写结局为「已完成」，复测可正常结案；
  - 浏览器丢弃原请求（阶段变「已放弃」）时，原申请只能「标记放弃」并写明原因，
    再对实际显示的新图另开一张独立复测单，两张单据互不顶替。
- 复测单页提供浏览器阶段模拟面板，可驱动请求在 `加载中 → 已完成/已放弃` 间流转，
  用于复现并发换图结局。

领域与服务层的场景校验脚本在 `frontend/scripts/verify-recheck.ts`，
用 esbuild 打包到临时目录后由 Node 运行（内存 localStorage 垫片，不写浏览器数据）：

```bash
cd frontend
./node_modules/.bin/esbuild scripts/verify-recheck.ts --bundle --platform=node \
  --format=esm --alias:@=./src --outfile=/tmp/verify-recheck.mjs
node /tmp/verify-recheck.mjs
```
