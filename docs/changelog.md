# Changelog

本文档记录 **BranchTrace** 各版本的核心功能、交互体验、接口契约与稳定性变化。

---

## v1.3.3（顶层项目完成百分比）

- **顶层项目完成百分比** Projects 视图中未取消的顶层项目标题旁新增完成百分比徽章，按非取消状态的后代子项目计算已完成占比（全部完成时显示 `100%`，其余最多四舍五入至 `99%`），已取消子项目及其整棵子树不计入；悬停提示与无障碍标签展示已完成数量，全部完成时使用完成态配色。

---

## v1.3.2（计划日期移除、确认式项目归档与 Today 已完成计入 Logged）

- **日详情与项目详情支持移除计划日期** Calendar 日详情面板中今日及未来日期的计划项目新增快速移除按钮；项目详情侧栏新增 **Planned Dates** 区块（`ProjectDetailDto` 新增 `upcomingPlanDates`），展示今日及未来全部计划日期并支持逐日移除与 Undo/Redo。
- **项目归档改为显式确认触发** 取消应用启动与跨午夜时的静默自动归档（桌面端与浏览器离线 Mock 同步调整）；单项目手动归档（`ProjectRow` 与项目详情侧栏）新增 `ArchiveProjectDialog` 确认弹窗（保留 Undo）；设置页 **Completed Project Archive**（`Off / 30 days / 90 days`）改为按需预览与确认批量归档。
- **Today 已完成项目计入 Logged 与体验细节** `Today` 每日计划中已完成项目即使当日无推进记录也会归入 **Logged** 分组并计入达成统计与侧边栏计数；为项目详情侧栏添加 `key={selectedProjectId}` 避免切换项目时残留内部弹窗状态，并在 `readme.md` 补充 Linux 文件监听器上限排查与 Cargo 启动说明。

---

## v1.3.1（右键菜单修复、项目指定日期规划与日历计划展示）

- **修复项目与提醒行右键菜单不显示** 修复 `ActionMenu` 定位时机导致的右键菜单保持隐藏问题（覆盖 Projects 视图中的项目/子项目行及 Calendar 提醒行）；右键菜单打开期间自动高亮目标行，并通过 `Esc` / `Tab` / 选择操作关闭后将焦点还原回目标行。
- **Projects 规划到指定日期** `active` 状态项目/子项目的右键与 `···` 菜单新增 **Plan for Date…**，支持选择今天或未来任意日期加入每日计划（重复规划时提示并跳过，新增支持 Undo/Redo）。
- **Calendar 显示项目计划** 月视图单元格与日详情面板新增项目计划展示（`MonthDayDto` / `DailyDayDto` 新增按计划顺序排列的 `plannedProjects`）：今天及未来显示为 `Planned`，过去未推进显示为 `Missed`，同日已推进或完成的项目在月视图中合并为一条并带计划达成标记（日详情显示 `Achieved`）；Calendar `View` 弹出层新增 **Project Plans**（`Show / Hide`）开关与图例并持久化偏好。

---

## v1.3.0（Apple Design 桌面体验升级、原生菜单栏、独立设置窗口与无障碍改进）

- **导航与窗口壳层** 顶部导航栏升级为可折叠左侧边栏（支持主视图与 `Library` 归档/回收站分组，窄屏自动折叠为抽屉）；页面工具栏收敛为三段式并新增滚动边缘磨砂过渡，macOS 支持 Overlay 集成标题栏与侧边栏原生材质。
- **原生菜单栏与跨平台快捷键** 新增桌面端原生系统菜单（File / Edit / View / Window / Help，macOS 含应用菜单），按平台自动渲染快捷键符号（macOS `⌃⌥⇧⌘`、Linux/Windows `Ctrl+Alt+Shift+`），并新增会话级全局撤销/重做栈（`⌘Z` / `⇧⌘Z`、`Ctrl+Z` / `Ctrl+Shift+Z`）。
- **独立设置窗口与精简面板** 桌面端设置改为独立辅助窗口与 4 面板固定工具栏（`General / Workspace / Data & Backup / Updates`），跨窗口修改设置与数据实时同步；Calendar 将视图切换、提醒显示与图例收敛进 `View` 弹出层。
- **无障碍与视觉工艺** 全面对齐 Apple 系统字体栈与 10px 最小字号底线，全量浅色/深色与 5 套强调色通过 WCAG AA 对比度校验，完整支持 `Increase Contrast`、`Reduce Transparency` 与无条件 `Reduce Motion`，并重绘全套矢量与多分辨率应用图标（PNG / ICO / ICNS）。

---

## v1.2.1（项目筛选、每日计划与日历交互改进）

- **Projects** 按状态、今日活动、长期未推进和归档情况筛选，各选项显示项目数量。同路径重名项目显示短 ID。
- **Today** 分组展示未记录和已记录推进的计划项目，支持在各组内拖拽排序。计划外推进可折叠，完成逾期提醒后仍可查看原计划日期。
- **Calendar** 月视图在事件列表和活动热力图之间切换，并记住上次选择。区间统计使用堆叠柱状图，同日推进并完成的项目在图表中计一次。
- **快捷操作** 支持按 `?` 查看快捷键，使用键盘操作日期选择器，以及在 Calendar 中连续按 Enter 新建提醒。

---

## v1.2.0（Daily Plan 每日计划、已完成项目自动归档、全局时区与备份设置）

### 1. 新增 Today 主视图与每日计划闭环

- 顶部导航扩展为 **`Projects` / `Today` / `Calendar`** 三视图（全局快捷键调整为 `1 / 2 / 3`），并在设置页新增 **`Today`** 默认启动视图选项。
- 新增 **Daily Plan（每日计划）** 能力：
  - 每天（今天及未来日期）可从项目树中挑选若干 `active` 项目加入当天计划（支持搜索、层级展示、重名短 ID 区分及超 5 项轻柔聚焦提示）；
  - 计划达成状态直接由当日 `progress_records` 推导（无需维护第二套完成状态），在 Today 视图支持一键记录/撤销今日推进（带 Undo 撤销）、拖拽重排与移出计划；
  - 同屏整合当日计划外推进（只读）、当日提醒（快速新建、勾选完成与拖拽重排）以及今日全局逾期提醒横幅；
  - 支持日期切换（`← / →` 与 `T`）：过去日期自动进入只读复盘模式并标注 `Achieved` / `Missed`；前一天存在未推进且仍为 `active` 的计划项时，Today 顶部提供手动一键 **Carry Over to Today** 顺延入口。
- **Projects 视图联动**：行右键/`···` 菜单与详情侧栏新增 `Plan for Today` / `Remove from Today's Plan`，今日计划内项目显示 `Today` 徽章，筛选栏新增 `Planned Today`。

### 2. 已完成(子)项目自动归档清理（保留日历历史）

- 新增项目归档机制（`projects.archived_at` 与 `projects.archive_exempt`），将超期已完成项目与子项目从默认 `Projects` 项目树中自动归档隐藏，同时**完整保留 Calendar 月历、Summary 统计与历史 Daily Plan 复盘记录**。
- **严格子树安全策略**：若已完成父项目下仍存在进行中（`active`）、已取消（`canceled`）、未满阈值完成或手动取消归档的子项目，则自动保护父项目不归档，而满足条件的已完成子项目仍可独立归档。
- **手动归档与豁免恢复**：
  - `Projects` 筛选栏新增 **`Archived`** 芯片（带计数徽章）及搜索跨归档提示，支持带父级上下文路径查看归档子项目、一键 **Unarchive**（标记豁免，防止下次重启重复自动归档）、手动 **Archive Project**（带 Undo）以及从日历定位直达归档项目。
  - `Settings → Interaction & Maintenance` 新增 **Completed Project Auto-Archive**（`Never / 30 days / 90 days`，默认 `30 days`），支持启动时 FIFO 队列自动执行、跨午夜自动执行、待归档/受保护数量预览与一键 **Archive Eligible Now**。

### 3. 全局 IANA 时区支持

- `Settings → Calendar & Dates` 新增 **Time Zone** 设置与可搜索的 `TimeZonePickerDialog`（支持 `System Default` 及全部标准 IANA 时区，自动处理夏令时），实时预览所选时区当前日期与时间；已有历史纯日期（`YYYY-MM-DD`）不受改写。
- Rust 后端引入 `jiff`（内置完整 IANA TZDB），将全部“今天”判定、周起始计算、逾期提醒、自动归档截止日与 SQLite 备份文件名时间戳统一接入配置时区；`ClockContext` 扩展 `timeZoneId`、`timeZoneOffset`、`configuredTimeZone`，顶部栏展示当前时区偏移提示，回收站与更新发布时间按所选时区格式化；浏览器离线 Mock 同步对齐。

### 4. 设置升级、数据库迁移与备份恢复

- 新增无损 SQLite 迁移 **`002_daily_plan.sql`**（`user_version` 1 → 2，新增 `daily_plan_entries` 表）与 **`003_project_archive.sql`**（`user_version` 2 → 3，新增 `archived_at` 与 `archive_exempt` 列），旧版 v1 数据库自动无损升级。
- `Settings` 全面升级，支持持久化外观/日历（周一/周日起始、日期格式、时区）/项目/交互偏好设置、回收站自动清理、Storage 数据统计以及 SQLite 快照备份与 JSON 备份导出/导入（**`schemaVersion = 3`**，向后兼容导入 v1/v2 备份）。
- Rust 后端新增 Daily Plan、项目归档、设置与备份相关 Tauri Command，同步对齐浏览器离线 Mock、演示数据种子与自动化测试。

---

## v1.1.0（Calendar 视图统一与自定义时间段统计）

### 1. 主导航收敛为二视图（Projects / Calendar）

- 合并原重叠度较高的 `Weekly` 与 `Monthly` 两个一级导航为统一的 **`Calendar`** 视图，顶部导航精简为 **`Projects` / `Calendar`**（全局快捷键调整为 `1 / 2`）。
- 每次点击 `Calendar` 导航或按 `2` 均默认进入 **`Month`** 月历模式；在 `Calendar` 内可通过分段控件或 `M / S` 快捷键在 **`Month`** 与 **`Summary`**（自定义时间段统计）间切换。

### 2. 自定义时间段统计（Summary，最长 30 天）

- 取消传统固定周一至周日的只读七列 `Weekly` 视图，改为用户自由选择任意起止日期（含首尾 **1–30 天**）的 **`Summary`** 统计模式：
  - 提供起止日期选择器（超 30 天自动夹紧并提示）、快捷预设（`This Week`、`Last 7d`、`Last 14d`、`Last 30d`）以及按当前跨度平移（`← / →`）和跳转至今日结尾（`T` / `Latest`）；
  - 在 `Month` 月历中支持 `Shift + 点击` 两个日期快速框选统计区间，亦可在 `DayDetailPanel` 顶部一键汇总当周。
- 统计内容包含周期指标卡、自适应 1–30 天每日活动柱状图（点击柱子打开对应日期侧栏），以及 **`By Project`**（完成项目、带微型活跃格带的项目推进分布、含按时/提前/延后统计的可编辑提醒列表）与 **`By Day`**（可编辑按日时间线）双视角。
- 全局仅保留 `Calendar` 顶部一份共享的可编辑 `Overdue Reminders` 横幅，并移除 `DayDetailPanel` 在 Today 时的重复逾期区块。

### 3. 后端接口与测试

- Rust 后端新增 `get_daily_range(startDate, endDate)` Command 与 `DailyRangeDto`（严格校验起止顺序与 30 天上限，始终返回全局 `overdueReminders`），保留 `get_daily_week` 兼容现有项目时间线与测试；浏览器 Mock 与单元测试同步对齐。

---

## v1.1（相比 v1.0 初版的主要变化）

### 1. 视图架构重构：两视图升级为三视图（Projects / Weekly / Monthly）

初版包含 `Project` 与 `Daily` 两个主视图，其中独立提醒直接在 `Daily` 周视图中增删改查。v1.1 将主视图调整为三个职责更清晰的视图，并调整了提醒的管理入口：

- **Projects（项目视图）**：保留初版项目树的全部核心业务能力，并补充多项效率与交互改进（详见下文第 2 节）。
- **Weekly（周视图，原 Daily 视图改为只读）**：
  - 原 `Daily` 七列周视图更名为 **Weekly** 并调整为**仅可读（Read-only）**模式（工具栏标注 `Read-only`），用于集中回顾一周（周一至周日）的完成项目、推进项目及独立提醒。
  - 保留点击项目条目查看只读项目详情弹窗（`ProjectDetailModal`），新增“当天也推进过”标记（`Progressed same day`）。
  - 移除周视图中的新建提醒输入框、可点击复选框、拖拽排序手柄、行内重命名及操作菜单，避免在周回顾中误操作。
  - 支持从 Monthly 视图精准跳转至对应日期所在的自然周，自动高亮目标日期列（`Selected` 状态）并平滑滚动居中显示。
  - Grid 模式七列改为按内容自适应宽度（`computeWeekGridWeights`）：条目越多的日期列越宽（权重 0.7–1.6fr），今天与选中日期最低 1.2fr；空闲日期最小宽度降至 `150px`，使 1280px 窗口下一周七天无需横向滚动即可完整显示。
- **Monthly（新增月视图）**：
  - 新增完整自然月日历视图（按周一至周日排列的完整周网格，包含跨月首尾补齐日期），支持上一月 / 下一月 / 回到本月导航。
  - **点击某一天**：打开该日专属的提醒管理弹窗（`DayRemindersModal`），支持在该日内直接执行完整提醒操作——连续新建提醒（今天及未来日期，Enter 连续提交）、勾选完成/恢复、一键移入回收站、行内双击或 `F2` 重命名、修改计划日期、修改完成日期、取消/恢复以及同日拖拽排序。
  - **点击某一天区域中的 `Details` 按钮**（日历格右上角与该日弹窗顶部均提供）：直接切换到 Weekly 视图中对应的天，查看该日全部项目完成/推进记录与提醒明细。
  - **月历快捷交互与概览**：
    - 日历格内展示当日项目完成数与推进数徽章，以及该日提醒预览，并支持在日历格中直接勾选复选框快速完成或恢复提醒。
    - 顶部工具栏提供快捷新建提醒表单（标题 + 日期选择器），跨月新建时自动切换至目标月份。
    - 当存在未完成的逾期提醒时，在月历上方显示独立的 `Overdue Reminders` 面板，便于跨月直接完成或跳转定位，不因翻月而遗漏。

### 2. 项目视图（Projects）与交互体验增强

- **增大展开/折叠箭头可点击区域**：项目树节点展开/折叠按钮（`.tree-toggle`）视觉尺寸由 `18×26px` 增大至 `28×32px`，并通过伪元素将有效点击热区扩展至 `34×40px`，箭头图标增至 `16px`；同步将树形层级缩进调整为 `24px`（`TREE_INDENT`）以保持父子引导线对齐。
- **批量展开与折叠**：项目页标题旁新增 `Expand All` / `Collapse All`，在单个数据库事务中原子保存所有未软删除项目（含隐藏后代与终止态项目）的展开/折叠状态，不修改项目业务版本号。
- **行内编辑与树形移动体验**：
  - 新建子项目改为树内行内输入行（`InlineChildRow`），支持折叠父节点时临时展开、Enter 连续添加、Esc 退出且不覆盖持久化的折叠状态。
  - 重命名支持双击标题、`F2` 快捷键或菜单触发行内编辑，提交失败保留草稿并显示错误。
  - 跨级移动由原生下拉框升级为可视化树形选择器（`MoveProjectDialog`），自动排除自身及后代、缩进展示层级并用短 ID 区分重名路径。
  - 同级拖拽排序新增明确的前/后插入指示线；项目完成或取消后提供约 5 秒带版本校验的 `Undo` 撤销提示。
  - 已完成项目标题不再显示删除线（已由勾选图标、弱化文字色与 `Completed {日期}` 徽章表达），提升可读性；已取消项目保留删除线以便与已完成区分。
- **可访问弹窗、菜单与快捷键**：
  - 使用统一的自定义组件（`ActionMenu`、`Modal`、`FormDialog`、`ConfirmDialog`）与 SVG 图标集替代原生弹窗，支持项目行和提醒行的右键上下文菜单。
  - `Modal` 新增多层弹窗栈管理，确保在 `DayRemindersModal` 内打开 `ActionMenu`、重排期表单或删除确认框时，`Escape` 关闭层级、菜单 `z-index` 叠放及焦点恢复行为正确。
  - 全局快捷键更新为：`1 / 2 / 3` 切换 `Projects / Weekly / Monthly`，`N` 聚焦新建顶层项目，`← / →`（或 `[` / `]`）与 `T` 在 Weekly/Monthly 中翻页与回到本周/本月，`F2` 行内重命名。
  - 设置页新增带视觉预览的主题选择卡片（System / Light / Dark）与快捷键说明面板。

### 3. 全界面与提示信息英文化

- 应用界面中的所有文本全面改为英文，包括顶部品牌与导航（`BranchTrace`、`Projects`、`Weekly`、`Monthly`）、窗口标题与 HTML 语言声明（`index.html`、`src-tauri/tauri.conf.json`）、项目/周/月视图、回收站、设置页、弹窗表单、日期与周/月范围格式化（`src/ui-format.ts`）、无障碍标签（`aria-label` / `title`）以及通知提示。
- Rust 后端（`src-tauri/src/db.rs`、`src-tauri/src/lib.rs`）与前端浏览器 Mock（`src/api.ts`）的所有 `ApiError` 错误消息同步改为一致的英文表述。

### 4. 后端 API、数据安全与测试补强

- **新增 Tauri Commands 与 DTO**：
  - 新增 `get_month_calendar(month)` 命令及 `MonthCalendarDto` / `MonthDayDto`，在 Rust 单工作线程内批量查询并聚合整月网格、同日完成与推进去重后的项目计数、计划提醒、跨日完成提醒及全局逾期提醒。
  - 新增 `set_all_projects_expanded(isExpanded)` 命令，事务化批量更新 `project_ui_states`。
  - 沿用 v1.0 的 SQLite v1 Schema（`user_version = 1`），完全向后兼容初版数据库文件，无需迁移破坏。
- **数据库事务与异常韧性**：
  - 全部数据库写入操作统一使用 `BEGIN IMMEDIATE` 事务；应用关窗或退出时排空队列中的写入任务后再安全结束 DB 工作线程。
  - 数据库初始化失败不再 panic，改为渲染包含错误码与数据库路径的 `StartupErrorView` 保护已有数据文件；前端新增 `AppErrorBoundary` 兜底渲染异常。
  - 项目树排序与深层级硬删除改用迭代遍历并加入循环检测；跨午夜、窗口重新聚焦及页面恢复可见时自动同步本地时钟上下文并刷新相关查询缓存。
- **浏览器 Mock 对齐与回归测试**：
  - `src/api.ts` 中的浏览器离线 Mock 与 Rust 后端对齐全部业务校验、错误码、版本冲突保护、原子持久化与嵌套回收站批次隔离，并同步实现 `get_month_calendar` 与 `set_all_projects_expanded`。
  - 扩充自动化回归测试至 **17 项 Rust 测试**与 **30 项 Node.js 测试**，覆盖月视图聚合、日期/周计算、批量展开回滚与重启持久化、同级重排、嵌套回收站批次、版本冲突及错误恢复。
