/** 自动生成的平台响应类型；源 platform.schema.json，禁止直接修改。 */
/** 浏览器会话公开身份，不包含凭证，不代表知识阅读授权。 */
export interface Session {
  /** 身份UUID，不为空。 */
  id: string;
  /** 部署内唯一登录名，不为空。 */
  username: string;
  /** 显示名称，不为空。 */
  displayName: string;
  /** 企业名称，不为空。 */
  tenantName: string;
  /** 受保护基础身份，不用于判断当前管理动作；自定义角色动作见permissions。 */
  role: "ADMIN" | "MEMBER";
  /** 当前动作集合，只为界面提示；服务端逐请求重查。 */
  permissions: (string)[];
  /** 当前动作授权的页面目录；空数组表示无可用功能。 */
  navigation: (Navigation)[];
}
/** 企业成员管理视图，禁止返回密码摘要。 */
export interface Member {
  /** 已绑定的企业工号；本地成员为空。 */
  ldapUid?: string | null;
  /** 成员UUID，不为空。 */
  id: string;
  /** 登录名，不为空。 */
  username: string;
  /** 显示名称，不为空。 */
  displayName: string;
  /** 受保护基础身份ADMIN或MEMBER，不代表全部附加角色。 */
  role: "ADMIN" | "MEMBER";
  /** 启用状态，不为空。 */
  enabled: boolean;
}
/** 目录元数据，catalog.read不代表来源或知识读取。 */
export interface CatalogSystem {
  /** 系统UUID，不为空。 */
  id: string;
  /** 系统名称，不为空。 */
  name: string;
  /** 目录描述，允许空字符串。 */
  description: string;
}
/** 单系统目录读取授权，不代表知识授权。 */
export interface Grant {
  /** 普通成员UUID，不为空。 */
  memberId: string;
  /** 成员显示名，不为空。 */
  displayName: string;
  /** 仅目录读取动作。 */
  action: "catalog.read";
}
/** 当前会话写保护令牌，不是访问令牌。 */
export interface Csrf {
  /** 写请求头名称，不为空。 */
  headerName: string;
  /** CSRF令牌，不记录日志。 */
  token: string;
}
/** 不含敏感正文的稳定HTTP错误。 */
export interface ApiError {
  /** 稳定错误码。 */
  code: string;
  /** 中文恢复提示。 */
  message: string;
}
/** 所有者私有设备视图，不含凭证；仅接入健康不代表可执行任务。 */
export interface Device {
  /** 设备UUID，不为空。 */
  id: string;
  /** 所有者指定名称，不为空。 */
  name: string;
  /** 自报操作系统，不作为信任证明。 */
  os: string;
  /** 自报CPU架构，不作为信任证明。 */
  arch: string;
  /** 运行时协议客户端版本，不为空。 */
  version: string;
  /** 心跳派生状态，撤销或停用优先。 */
  status: "ONLINE" | "OFFLINE" | "REVOKED";
  /** 最近心跳ISO时间；未发送心跳为空字符串。 */
  lastSeen: string;
  /** 当前运行进程自报构建摘要；旧设备可缺失或为空。 */
  buildId?: string;
  /** 自报构建Unix毫秒字符串；旧设备可缺失或为空。 */
  buildAt?: string;
}
/** 短时单次配对资料，仅创建时返回原码，禁止日志记录。 */
export interface Pairing {
  /** 配对会话UUID，不为空。 */
  id: string;
  /** 256位随机配对码，仅用于标准输入，禁止放命令参数。 */
  code: string;
  /** 配对有效期ISO时间，5分钟后拒绝。 */
  expiresAt: string;
}
/** 配对兑换成功，仅设备本地持久化，禁止日志和浏览器展示。 */
export interface DeviceCredential {
  /** 新设备UUID，不为空。 */
  id: string;
  /** 设备专用256位凭证，仅授予心跳，不授予浏览器业务访问。 */
  token: string;
  /** 设备凭证过期ISO时间，30天后需要重新配对。 */
  expiresAt: string;
}
/** 设备认证后心跳确认，服务端时钟为状态事实源。 */
export interface Heartbeat {
  /** 当前设备UUID，不为空。 */
  id: string;
  /** 当前设备状态。 */
  status: "ONLINE";
  /** 服务端ISO时间，不为空。 */
  serverTime: string;
}
/** 已实现动作目录，未知或未来动作不能配置。 */
export interface Permission {
  /** 稳定动作码。 */
  code: string;
  /** 动作名称。 */
  name: string;
  /** 实际能力和边界。 */
  description: string;
}
/** 登录方式。 */
export interface LoginMethods {
  /** 本地。 */
  local: boolean;
  /** 目录。 */
  ldap: boolean;
}
/** 角色动作；管理员固定拥有全部权限。 */
export interface Role {
  /** 角色ID。 */
  id: string;
  /** 角色名称。 */
  name: string;
  /** 职责说明，可空串。 */
  description: string;
  /** 只读基础角色标志。 */
  builtIn: boolean;
  /** 服务端固定管理员标识。 */
  administrator: boolean;
  /** 并发编辑版本，非负。 */
  revision: number;
  /** 显式动作数组，可为空。 */
  permissions: (string)[];
}
/** 成员附加角色分配，基础身份不受此入口修改。 */
export interface MemberRoles {
  /** 并发分配版本，非负。 */
  revision: number;
  /** 同企业内置或自定义角色数组，空表示无附加角色。 */
  roleIds: (string)[];
}
/** 来源公开元数据，不含正文；canAnalyze只代表当前资格，不证明远端或文件可访问。 */
export interface Source {
  /** 稳定来源UUID。 */
  id: string;
  /** 来源名称。 */
  name: string;
  /** 仓库或资料类型。 */
  kind: "REPOSITORY" | "DOCUMENT";
  /** 无凭证Git地址或运行时相对资料路径。 */
  locator: string;
  /** 默认分析分支，资料为空字符串。 */
  branch: string;
  /** 当前是否启用。 */
  enabled: boolean;
  /** 配置版本，非负。 */
  revision: number;
  /** 同时有动作和当前版本资源授权。 */
  canAnalyze: boolean;
}
/** 服务端授权过滤后分页，每页20项。 */
export interface SourcePage {
  /** 当前页可见来源。 */
  items: (Source)[];
  /** 页码，从1开始。 */
  page: number;
  /** 仅当前主体可见数量，非负。 */
  total: number;
}
/** 来源成员资源授权，不自动获得角色动作或设备使用权。 */
export interface SourceGrant {
  /** 同企业成员UUID。 */
  memberId: string;
  /** 成员公开名称。 */
  displayName: string;
  /** 授权对应的配置版本。 */
  sourceRevision: number;
  /** 来源启用且授权版本仍匹配。 */
  current: boolean;
}
/** 本次资格检查结果，不是可复用票据，不执行逆向。 */
export interface SourceCheck {
  /** 来源UUID。 */
  sourceId: string;
  /** 本次核对配置版本。 */
  revision: number;
  /** 本次检查通过。 */
  allowed: boolean;
}
/** 私有来源预检及当前尝试，不代表逆向完成或业务发布。 */
export interface Task {
  /** 任务稳定UUID。 */
  id: string;
  /** 已授权仓库来源UUID。 */
  sourceId: string;
  /** 创建时来源名称快照，不随目录改名。 */
  sourceName: string;
  /** 创建时来源配置版本，变化后拒绝执行。 */
  sourceRevision: number;
  /** 明确选择的本地Git分支，不代表远端最新。 */
  branch: string;
  /** 所有者私有设备UUID。 */
  deviceId: string;
  /** 创建时设备名快照。 */
  deviceName: string;
  /** 预检任务名称，不含脚本。 */
  name: string;
  /** 任务控制版本，用于并发取消或重试。 */
  revision: number;
  /** 当前尝试序号，从1开始。 */
  attemptNumber: number;
  /** 当前执行尝试UUID。 */
  attemptId: string;
  /** 当前尝试状态：QUEUED/RUNNING/SUCCEEDED/FAILED/CANCELLED/EXPIRED。 */
  state: string;
  /** 固定Git完整commit，未完成为空字符串。 */
  commitId: string;
  /** 本地隔离归档摘要，未完成为空字符串。 */
  archiveSha256: string;
  /** 已提交树中的条目数，未完成为0。 */
  fileCount: number;
  /** 本地隔离归档字节数，未完成为0。 */
  archiveBytes: number;
  /** 固定可公开状态说明，不接受任意设备日志。 */
  message: string;
  /** 任务UTC创建时间。 */
  createdAt: string;
  /** 本次尝试UTC更新时间。 */
  updatedAt: string;
}
/** 本人任务分页，不含隐藏数量。 */
export interface TaskPage {
  /** 当前页任务。 */
  items: (Task)[];
  /** 从1开始页码。 */
  page: number;
  /** 当前成员任务数量。 */
  total: number;
}
/** 设备预检协议2租约，供设备核对平台来源定位。 */
export interface TaskLease {
  /** 是否领取到任务；false时其余文本为空、fence和sourceRevision为0。 */
  available: boolean;
  /** 任务UUID，无任务为空。 */
  taskId: string;
  /** 本次尝试UUID，无任务为空。 */
  attemptId: string;
  /** 本次租约标识，不落日志。 */
  leaseId: string;
  /** 尝试序号，旧尝试不能提交。 */
  fence: number;
  /** 平台授权来源UUID。 */
  sourceId: string;
  /** 创建任务时的来源配置版本快照。 */
  sourceRevision: number;
  /** 设备自动拉取指定分支的最新提交。 */
  branch: string;
  /** 当前已授权来源的无凭证Git地址，无任务为空串；设备使用本机Git权限自动拉取。 */
  locator: string;
}
/** 服务端租约确认，false必须终止。 */
export interface TaskAck {
  /** 当前租约与策略是否仍有效。 */
  valid: boolean;
  /** 本次服务端确认状态，无可见任务时REJECTED。 */
  state: string;
}
/** 本地隔离预检输出，无源码、文件名和宿主定位。 */
export interface PreflightManifest {
  /** 本地执行终态。 */
  outcome: "SUCCEEDED" | "FAILED";
  /** 固定commit；失败为空。 */
  commitId: string;
  /** 隔离归档SHA256；失败为空。 */
  archiveSha256: string;
  /** 树条目数。 */
  fileCount: number;
  /** 隔离归档字节。 */
  archiveBytes: number;
  /** 固定失败码，不传日志。 */
  failureCode: "" | "BINDING_REQUIRED" | "SOURCE_CHANGED" | "SOURCE_FETCH_FAILED" | "SOURCE_FETCH_TIMEOUT" | "SOURCE_FETCH_DNS" | "SOURCE_FETCH_NETWORK" | "SOURCE_FETCH_AUTH" | "SOURCE_FETCH_BRANCH" | "SOURCE_FETCH_TLS" | "SOURCE_FETCH_NOT_FOUND" | "SOURCE_FETCH_TOOL" | "PREFLIGHT_FAILED" | "REPOSITORY_INVALID" | "MATERIALS_FAILED" | "MATERIALS_LIMIT" | "MATERIALS_UNSAFE" | "MODEL_FAILED" | "MODEL_OUTPUT_LIMIT" | "EXECUTION_LOG_LIMIT" | "EXECUTION_LOG_FAILED" | "ASSET_VALIDATION_FAILED" | "UPLOAD_FAILED" | "CLI_UNAVAILABLE" | "ANALYSIS_TIMEOUT";
}
/** 导入者私有的不可变候选版本，不代表审核或发布。 */
export interface Candidate {
  /** 候选UUID。 */
  id: string;
  /** 规范资产清单SHA256。 */
  digest: string;
  /** 原ZIP字节数。 */
  archiveBytes: number;
  /** 服务端接收时间。 */
  createdAt: string;
  /** 明确为外部产物导入。 */
  mode: "IMPORTED" | "EXECUTED";
}
/** 当前来源授权的本人候选分页；全资源动作可读本企业全部历史候选。 */
export interface CandidatePage {
  /** 本页可读候选，最多20项。 */
  items: (CandidateSummary)[];
  /** 从1开始的当前页。 */
  page: number;
  /** 当前可见总数。 */
  total: number;
}
/** 包内单个资产的完整性摘要，不渲染或执行资产正文。 */
export interface CandidateAsset {
  /** 五类资产目录下的相对文件名。 */
  path: string;
  /** 原文字节SHA256。 */
  sha256: string;
  /** UTF8原文字节数。 */
  bytes: number;
  /** 固定Skill契约校验的原始元数据，仅作为不可信数据展示。 */
  meta: Record<string, unknown>;
}
/** 固定版本纯契约校验报告，不证明来源声明真实性或业务正确性。 */
export interface CandidateReport {
  /** 包版本。 */
  version: "1";
  /** 资产清单SHA256。 */
  digest: string;
  /** 导入模式。 */
  mode: "IMPORTED" | "EXECUTED";
  /** 固定Skill版本。 */
  skillVersion: "1.0.2";
  /** 资产契约版本。 */
  contractVersion: "2.0";
  /** 包内资产摘要，最大128项。 */
  assets: (CandidateAsset)[];
}
/** 多来源逆向固定材料引用，不含本机绝对路径或凭证。 */
export interface AnalysisSource {
  /** 平台来源UUID */
  sourceId: string;
  /** 固定来源配置版本 */
  revision: number;
  /** 唯一材料标识 */
  alias: string;
  /** 平台来源类型 */
  kind: "REPOSITORY" | "DOCUMENT";
  /** 代码分支；资料为空 */
  branch: string;
  /** 资料根内相对定位；代码为空；设备目录选择为空串表示整个所选目录。 */
  locator: string;
  /** 资料来源的设备目录选择UUID；代码和旧资料为空串。 */
  directorySelectionId: string;
  /** 仓库内精确路径或目录；空数组全仓库，草稿null沿用默认。 */
  paths: (string)[];
}
/** 本人多来源逆向任务，成功仅表示候选接收。 */
export interface AnalysisTask {
  /** 任务稳定UUID。 */
  id: string;
  /** 已授权仓库来源UUID。 */
  sourceId: string;
  /** 创建时来源名称快照，不随目录改名。 */
  sourceName: string;
  /** 创建时来源配置版本，变化后拒绝执行。 */
  sourceRevision: number;
  /** 明确选择的本地Git分支，不代表远端最新。 */
  branch: string;
  /** 所有者私有设备UUID。 */
  deviceId: string;
  /** 创建时设备名快照。 */
  deviceName: string;
  /** 逆向任务名称，不含脚本。 */
  name: string;
  /** 任务控制版本，用于并发取消或重试。 */
  revision: number;
  /** 当前尝试序号，从1开始。 */
  attemptNumber: number;
  /** 当前执行尝试UUID。 */
  attemptId: string;
  /** 当前尝试状态：QUEUED/RUNNING/SUCCEEDED/FAILED/CANCELLED/EXPIRED。 */
  state: string;
  /** 固定Git完整commit，未完成为空字符串。 */
  commitId: string;
  /** 本地隔离归档摘要，未完成为空字符串。 */
  archiveSha256: string;
  /** 已提交树中的条目数，未完成为0。 */
  fileCount: number;
  /** 本地隔离归档字节数，未完成为0。 */
  archiveBytes: number;
  /** 固定可公开状态说明，不接受任意设备日志。 */
  message: string;
  /** 任务UTC创建时间。 */
  createdAt: string;
  /** 本次尝试UTC更新时间。 */
  updatedAt: string;
  /** 产品稳定slug */
  product: string;
  /** 业务域稳定slug */
  domain: string;
  /** 明确业务范围，不是脚本 */
  scope: string;
  /** 显式资料选择 */
  documentsChoice: "INCLUDE" | "NONE" | "";
  /** 全部固定来源快照 */
  sources: (AnalysisSource)[];
  /** 本次尝试成功提交的私有候选；未提交为空 */
  candidateId: string;
  /** 本次选定执行CLI；草稿未选择为null，空领取为空字符串，历史未指定任务为legacy，仅沿用设备原配置 */
  agentId: "claude" | "codex" | "opencode" | "legacy";
}
/** 本人逆向任务分页 */
export interface AnalysisPage {
  /** 当前页任务。 */
  items: (AnalysisTask)[];
  /** 从1开始页码。 */
  page: number;
  /** 当前成员任务数量。 */
  total: number;
}
/** 设备专用不可变增量输入，仅授权设备在本次租约中使用。 */
export interface IncrementalInput {
  /** 按仓库别名固定的完整提交，禁止分支表达式。 */
  base: Record<string, string>;
  /** 按仓库别名固定的完整提交，禁止分支表达式。 */
  targets: Record<string, string>;
  /** 上一版完整知识ZIP的Base64文本，使用前需纯内核校验。 */
  archive: string;
}
/** 只读代码变化检查请求；无任务仅返回available=false。 */
export interface IncrementalClaim {
  /** 是否存在待执行的变更检查。 */
  available: boolean;
  /** 检查请求UUID。 */
  requestId?: string;
  /** 当前设备检查租约UUID。 */
  leaseId?: string;
  /** 全部固定来源快照 */
  sources?: (AnalysisSource)[];
  /** 按仓库别名固定的完整提交，禁止分支表达式。 */
  base?: Record<string, string>;
}
/** 独立协议的逆向租约，空租约其余字段为空；模型仅在运行时配置。 */
export interface AnalysisLease {
  /** 是否领取到任务；false时其余文本为空、fence和sourceRevision为0。 */
  available: boolean;
  /** 任务UUID，无任务为空。 */
  taskId: string;
  /** 本次尝试UUID，无任务为空。 */
  attemptId: string;
  /** 本次租约标识，不落日志。 */
  leaseId: string;
  /** 尝试序号，旧尝试不能提交。 */
  fence: number;
  /** 平台授权来源UUID。 */
  sourceId: string;
  /** 创建任务时的来源配置版本快照。 */
  sourceRevision: number;
  /** 设备使用本机Git权限自动拉取该分支最新提交。 */
  branch: string;
  /** 产品稳定slug */
  product: string;
  /** 业务域稳定slug */
  domain: string;
  /** 明确业务范围，不是脚本 */
  scope: string;
  /** 显式资料选择 */
  documentsChoice: "INCLUDE" | "NONE" | "";
  /** 全部固定来源快照 */
  sources: (AnalysisSource)[];
  /** 本次选定执行CLI；草稿未选择为null，空领取为空字符串，历史未指定任务为legacy，仅沿用设备原配置 */
  agentId: "" | "claude" | "codex" | "opencode" | "legacy";
  /** 仅增量执行携带；凭证不进入知识归档。 */
  incremental?: IncrementalInput;
}
/** 当前主体可见的不可变候选审核快照。 */
export interface Review {
  /** 审核UUID。 */
  id: string;
  /** 不可变候选UUID。 */
  candidateId: string;
  /** 送审摘要。 */
  digest: string;
  /** 提交者UUID。 */
  submitterId: string;
  /** 实际审核人UUID。 */
  reviewerId: string;
  /** SELF或ASSIGNED，不代替审核动作。 */
  method: "SELF" | "ASSIGNED";
  /** 审核决定；新版整包确认生成审核副本，不代表代码VERIFIED或发布。 */
  state: "PENDING" | "CONFIRMED" | "REJECTED";
  /** CAS控制版本。 */
  revision: number;
  /** 审核意见，待审为空。 */
  comment: string;
  /** 提交时间。 */
  createdAt: string;
  /** 决定时间，待审为空。 */
  decidedAt: string;
  /** 提交人当前显示名称，不作为身份依据。 */
  submitterName: string;
  /** 审核人当前显示名称，不作为身份依据。 */
  reviewerName: string;
  /** 固定任务或已校验材料的业务显示名称，不作为授权标识。 */
  name: string;
  /** 是否已显式生成整包条目confirmed的审核版本；旧审核未迁移为false。 */
  artifactReady?: boolean;
}
/** 审核权限过滤分页。 */
export interface ReviewPage {
  /** 本人提交/受派且来源有效的审核。 */
  items: (Review)[];
  /** 起始1页码。 */
  page: number;
  /** 当前可见数量。 */
  total: number;
}
/** 当前候选可选审核人摘要，不隐含授权。 */
export interface Reviewer {
  /** 当前企业有效成员UUID。 */
  id: string;
  /** 审核人显示名。 */
  displayName: string;
}
/** 通过原包及资产摘要校验的纯文本，不能作为HTML执行。 */
export interface CandidateContent {
  /** 清单中相对路径。 */
  path: string;
  /** 原始正文摘要。 */
  sha256: string;
  /** UTF8原文，字节限制由服务执行。 */
  content: string;
}
/** 源目录按当前动作过滤的可达页面，不包含资源范围。 */
export interface Navigation {
  /** 页面路径 */
  path: string;
  /** 页面名称 */
  title: string;
  /** 目录标识 */
  group: string;
  /** 目录名称 */
  groupTitle: string;
  /** 页面读取动作 */
  permission: string;
  /** 仅导航显示，不撤销动作或路由资格。 */
  visible: boolean;
  /** 目录在侧栏中的升序位置。 */
  groupOrder: number;
}
/** 设备自报的脱敏本机检查项；不是平台信任证明或模型质量结论。 */
export interface ReadinessCheck {
  /** 固定检查类型。 */
  code: "NODE" | "GIT" | "SKILL" | "AGENT" | "CREDENTIAL" | "MATERIALS";
  /** 本机检查状态。 */
  status: "PASS" | "FAIL" | "NOT_CHECKED";
}
/** 本人本次设备与来源选择的短期就绪检查，不代替执行授权。 */
export interface Readiness {
  /** 检查UUID；无可领取项为空。 */
  id: string;
  /** 平台状态，过期不再表示就绪。 */
  state: "PENDING" | "CHECKING" | "COMPLETE" | "EXPIRED";
  /** 平台UTC有效期。 */
  expiresAt: string;
  /** 仅本次当前授权来源，不含本机路径。 */
  sources: (AnalysisSource)[];
  /** 固定六类检查，无原始日志。 */
  checks: (ReadinessCheck)[];
  /** 本次选定执行CLI；草稿未选择为null，空领取为空字符串，历史未指定任务为legacy，仅沿用设备原配置 */
  agentId: "" | "claude" | "codex" | "opencode" | "legacy";
}
/** MenuSetting企业管理公开契约，不含凭证。 */
export interface MenuSetting {
  /** 固定页面路径 */
  path: string;
  /** 显示名称 */
  title: string;
  /** 固定组标识 */
  group: string;
  /** 固定组名称 */
  groupTitle: string;
  /** 注册读取动作 */
  permission: string;
  /** 升序排序 */
  sortOrder: number;
  /** 仅导航入口是否显示 */
  visible: boolean;
  /** 当前乐观版本 */
  revision: number;
}
/** 当前有效会话最小锁状态，不携带业务权限或凭证。 */
export interface LockState {
  /** 当前服务端会话是否锁定 */
  locked: boolean;
  /** 当前账户显示名称 */
  displayName: string;
}
/** 本人账户资料，角色只读，不携带密码。 */
export interface Profile {
  /** 已绑定的企业工号；本地成员为空。 */
  ldapUid?: string | null;
  /** 不可自行修改的登录名 */
  username: string;
  /** 本人显示名称 */
  displayName: string;
  /** 当前企业名称 */
  tenantName: string;
  /** 当前基础和显式角色名称 */
  roles: (string)[];
  /** 显示资料乐观版本 */
  revision: number;
}
/** 导入者私有的不可变候选版本，不代表审核或发布。 */
export interface CandidateSummary {
  /** 候选UUID。 */
  id: string;
  /** 规范资产清单SHA256。 */
  digest: string;
  /** 原ZIP字节数。 */
  archiveBytes: number;
  /** 服务端接收时间。 */
  createdAt: string;
  /** IMPORTED为既有包导入，EXECUTED为受控任务回传；接入方式不决定审核或发布状态。 */
  mode: "IMPORTED" | "EXECUTED";
  /** 成果业务名称；平台执行取任务名称，导入取校验元数据或明确回退名。 */
  name: string;
  /** 固定业务产品名称，多个使用顿号连接；原包未声明为空。 */
  product: string;
  /** 固定业务域名称；原包未声明为空。 */
  domain: string;
  /** 平台任务固定业务范围；导入未声明为空，不推测正文。 */
  scope: string;
  /** 最近送审状态：UNSUBMITTED/PENDING/CONFIRMED/REJECTED，不代表发布。 */
  reviewState: string;
  /** 最近审核UUID；从未送审为空，审核读取仍独立校验。 */
  reviewId: string;
  /** 平台任务UUID，导入为空；任务读取须独立鉴权。 */
  taskId: string;
}
/** 草稿中的来源引用；仅执行时验证当前授权和配置版本。 */
export interface WorkorderSource {
  /** 来源UUID，未填写为null。 */
  sourceId: string | null;
  /** 选择时配置版本，未填写为null。 */
  revision: number | null;
  /** 材料稳定别名，未填写为null。 */
  alias: string | null;
  /** 仓库内精确路径或目录；空数组全仓库，草稿null沿用默认。 */
  paths: (string)[] | null;
  /** 本次代码分支，null或空串沿用来源默认。 */
  branch: string | null;
  /** 资料来源的设备目录选择UUID；代码未选择为null。 */
  directorySelectionId?: string | null;
}
/** 可未完成的类型化草稿；不携带模型或本机路径。 */
export interface WorkorderDefinition {
  /** 工单名称，未填写为null。 */
  name: string | null;
  /** 产品稳定标识，未填写为null。 */
  product: string | null;
  /** 业务域稳定标识，未填写为null。 */
  domain: string | null;
  /** 业务目标与范围，未填写为null。 */
  scope: string | null;
  /** INCLUDE或NONE，未选择为null。 */
  documentsChoice: string | null;
  /** 本人设备UUID，未选择为null。 */
  deviceId: string | null;
  /** 服务端保留字段，保存草稿始终为null。 */
  requestId: string | null;
  /** 显式来源引用，未选择为null。 */
  sources: (WorkorderSource)[] | null;
  /** 本次选定执行CLI；草稿未选择为null，空领取为空字符串，历史未指定任务为legacy，仅沿用设备原配置 */
  agentId: "claude" | "codex" | "opencode" | null | null;
  /** 所属系统UUID，未选择或历史未关联为空。 */
  systemId?: string | null;
}
/** 本人持久化工单；执行引用不赋予内容读取权。 */
export interface Workorder {
  /** 工单更新方式；缺省为全量。 */
  updateMode?: string;
  /** 被更新的知识包UUID，首次创建可省略。 */
  packageId?: string;
  /** 工单稳定UUID。 */
  id: string;
  /** 控制版本，从0递增。 */
  revision: number;
  /** 类型化草稿，可未完成。 */
  definition: WorkorderDefinition;
  /** 最近关联任务，无则空字符串。 */
  currentTaskId: string;
  /** 历史任务UUID列表。 */
  executionIds: (string)[];
  /** 本人当前执行和可读成果归并后的工单阶段，未取得候选权限时只显示执行结果。 */
  state?: string;
  /** 当前任务发布状态；READY表示工单已完成，集合停止发布或回滚不重新打开工单。 */
  publicationState: "NONE" | "QUEUED" | "BUILDING" | "READY" | "FAILED";
  /** 创建UTC时间。 */
  createdAt: string;
  /** 更新UTC时间。 */
  updatedAt: string;
}
/** 本人工单20条分页。 */
export interface WorkorderPage {
  /** 本页工单。 */
  items: (Workorder)[];
  /** 起始1页码。 */
  page: number;
  /** 隔离后总数。 */
  total: number;
}
/** 可见集合元数据；不代表内容权限。 */
export interface KnowledgeCollection {
  /** 集合UUID。 */
  id: string;
  /** 业务集合名称。 */
  name: string;
  /** 当前激活版本，无则空串。 */
  activeReleaseId: string;
  /** 集合控制版本。 */
  revision: number;
  /** 所属系统UUID；历史待关联为空串。 */
  systemId?: string;
}
/** 授权集合20条分页。 */
export interface KnowledgePage {
  /** 本页集合元数据。 */
  items: (KnowledgeCollection)[];
  /** 起始1页码。 */
  page: number;
  /** 过滤后总数。 */
  total: number;
}
/** 不可变发布内容的构建状态，不含内部租约。 */
export interface KnowledgeRelease {
  /** 发布UUID。 */
  id: string;
  /** 集合UUID。 */
  collectionId: string;
  /** 候选UUID，仅作追溯不赋予访问权。 */
  candidateId: string;
  /** 审核UUID，不赋予访问权。 */
  reviewId: string;
  /** 不可变候选指纹。 */
  digest: string;
  /** 构建状态：QUEUED、BUILDING、READY或FAILED。 */
  state: string;
  /** 安全构建说明。 */
  message: string;
  /** 创建UTC时间。 */
  createdAt: string;
  /** 发布是否固定审核副本；旧发布为false，不自动改写。 */
  reviewedArtifact?: boolean;
}
/** 独立授权激活版本的业务条目；证据不在响应内。 */
export interface KnowledgeEntry {
  /** 固定版本UUID。 */
  releaseId: string;
  /** 版本内条目键。 */
  entryKey: string;
  /** 原始知识ID。 */
  knowledgeId: string;
  /** 已识别业务/图/映射类别。 */
  kind: string;
  /** 业务标题。 */
  title: string;
  /** 包内来源定位。 */
  assetPath: string;
  /** 证据剥离后的结构化JSON。 */
  body: string;
  /** 稳定知识包UUID，历史未归属为空。 */
  packageId?: string;
  /** 条目原始包版本UUID，区别于集合完整快照。 */
  originReleaseId?: string;
  /** 跨库检索集合UUID，局部查询为空。 */
  collectionId?: string;
  /** 跨库检索集合名称，局部查询为空。 */
  collectionName?: string;
}
/** 独立知识授权主体摘要。 */
export interface KnowledgeSubject {
  /** 主体UUID。 */
  id: string;
  /** 当前显示名称。 */
  name: string;
}
/** 当前独立知识资源授权。 */
export interface KnowledgeGrant {
  /** 主体类别。 */
  subjectKind: string;
  /** 主体UUID。 */
  subjectId: string;
  /** 当前名称。 */
  subjectName: string;
  /** 知识或证据能力。 */
  capability: string;
  /** 兼容旧契约，固定为 false。 */
  includeChildren: boolean;
}
/** 独立MCP接入元数据，不包含凭证摘要。 */
export interface McpEndpoint {
  /** 消费身份UUID。 */
  id: string;
  /** 接入名称。 */
  name: string;
  /** 显式集合范围。 */
  collectionIds: (string)[];
  /** 只读工具白名单。 */
  tools: (string)[];
  /** 当前是否启用。 */
  enabled: boolean;
  /** 控制版本。 */
  revision: number;
  /** 到期时间。 */
  expiresAt: string;
}
/** 创建或轮换一次性凭证，禁止缓存。 */
export interface McpCredential {
  /** 消费身份UUID。 */
  id: string;
  /** 仅一次返回的高熵凭证。 */
  token: string;
  /** 当前控制版本。 */
  revision: number;
}
/** 来源元数据批次结果，不含正文。 */
export interface SourceImport {
  /** 新建数量，条。 */
  createdCount: number;
  /** 复用数量，条。 */
  reusedCount: number;
  /** 输入顺序来源UUID，最多500项。 */
  sourceIds: (string)[];
}
/** 当前尝试的规范化Agent日志片段；历史原始输出只读保留，服务按管道和接收顺序存储。 */
export interface ExecutionEvent {
  /** 数据库接收顺序字符串，避免长整数精度损失。 */
  id: string;
  /** 不可变尝试UUID。 */
  attemptId: string;
  /** 服务端接收UTC时间。 */
  createdAt: string;
  /** 本次尝试单调递增的片段序号，用于幂等和增量恢复。 */
  sequence: number;
  /** stdout为Agent语义事件，stderr可承载历史诊断输出，runtime为固定设备操作；新设备原始诊断仅留本机。 */
  stream: "stdout" | "stderr" | "runtime";
  /** 1至4096日志字节的标准Base64，保留跨片UTF8；按游标分页读取，无任务累计额度。 */
  data: string;
}
/** 固定CLI发现事实，不表示账号或任务就绪。 */
export interface AgentProbe {
  /** 固定CLI标识。 */
  id: "claude" | "codex" | "opencode" | "codebuddy";
  /** 版本探测成功、未发现或不可用。 */
  state: "FOUND" | "NOT_FOUND" | "UNAVAILABLE";
  /** 安全数字版本；未成功为空。 */
  version: string;
  /** 设备本地自检状态，不含路径、凭证或原始错误。 */
  diagnostic?: "READY" | "DISABLED" | "VERSION" | "CONFIG" | "AUTH" | "ACP" | "ACL" | "ENDPOINT" | "JSON";
}
/** 本人设备最后一次CLI探测快照。 */
export interface AgentInventory {
  /** 经严格校验的固定CLI数组JSON；未扫描为空数组。 */
  agents: string;
  /** 服务端扫描时间；未扫描为空。 */
  scannedAt: string;
}
/** 设备目录选择请求；平台不接收绝对路径，仅接收完成事实。 */
export interface DirectorySelection {
  /** 选择请求UUID。 */
  id: string;
  /** 所有者设备UUID。 */
  deviceId: string;
  /** 平台资料来源UUID。 */
  sourceId: string;
  /** 创建时来源配置版本。 */
  sourceRevision: number;
  /** 等待、领取、完成、取消、失败或过期。 */
  state: "PENDING" | "CLAIMED" | "COMPLETED" | "CANCELLED" | "FAILED" | "EXPIRED";
  /** 所选目录内登记文件数；未完成为0。 */
  fileCount: number;
  /** 固定安全说明，不含本机路径。 */
  message: string;
  /** 请求UTC到期时间。 */
  expiresAt: string;
  /** 创建UTC时间。 */
  createdAt: string;
  /** 完成UTC时间；未完成为空串。 */
  completedAt: string;
}
/** 设备领取的目录选择请求，不包含绝对路径。 */
export interface DirectorySelectionLease {
  /** 是否有待选择请求。 */
  available: boolean;
  /** 请求UUID。 */
  id: string;
  /** 平台资料来源UUID。 */
  sourceId: string;
  /** 来源配置版本。 */
  sourceRevision: number;
  /** 来源显示名称。 */
  sourceName: string;
  /** 请求UTC到期时间。 */
  expiresAt: string;
}
/** 本人单次配对的兑换确认，不含凭证。 */
export interface PairingStatus {
  /** 等待、已兑换、失效。 */
  state: "WAITING" | "PAIRED" | "EXPIRED";
  /** 本次兑换设备UUID，未兑换或失效为空。 */
  deviceId: string;
}
/** 固定菜单目录的企业显示配置，不含页面权限或任意路由。 */
export interface MenuGroupSetting {
  /** 固定目录标识。 */
  group: string;
  /** 目录显示名称。 */
  title: string;
  /** 目录升序位置。 */
  sortOrder: number;
  /** 目录是否显示；隐藏不撤销页面动作或路由资格。 */
  visible: boolean;
  /** 当前乐观版本。 */
  revision: number;
}
/** 发布快照内的知识文件定位，不开放候选。 */
export interface KnowledgeFile {
  /** 完整发布快照UUID。 */
  releaseId: string;
  /** 集合内稳定知识包UUID。 */
  packageId: string;
  /** 包显示名称。 */
  packageName: string;
  /** 包内相对路径。 */
  path: string;
}
/** 剥离证据的已发布文件知识投影。 */
export interface KnowledgeFileContent {
  /** 固定完整快照UUID。 */
  releaseId: string;
  /** 稳定包UUID。 */
  packageId: string;
  /** 包内相对路径。 */
  path: string;
  /** 剥离证据后的UTF8知识正文，不等同原始字节。 */
  content: string;
}
/** 平台模型设置白名单，密钥仅写。 */
export interface EmbeddingSettings {
  /** 设置CAS版本，非负。 */
  revision: number;
  /** 是否启用平台语义检索。 */
  enabled: boolean;
  /** 固定适配器标识。 */
  provider: string;
  /** 完整嵌入端点。 */
  endpoint: string;
  /** 精确模型名称。 */
  model: string;
  /** 固定向量维度。 */
  dimensions: number;
  /** 是否发送专用认证。 */
  authenticationRequired: boolean;
  /** 是否明确授权公网模型接收业务知识。 */
  externalAuthorized: boolean;
  /** 是否发送可选维度参数。 */
  sendDimensions: boolean;
  /** 仅标记是否保存密钥，绝不返回值。 */
  secretConfigured: boolean;
  /** 最近一次是否验证通过；读取时仅对已保存且模型身份匹配的配置为true，不代表持续在线。 */
  tested?: boolean;
  /** 本次实测维度，未测为0。 */
  testedDimensions?: number;
  /** 模型来源，builtin仅使用部署白名单；旧响应缺省custom。 */
  source?: "builtin" | "custom";
  /** 内置模型稳定ID，其他模型为空。 */
  builtinModelId?: string;
}
/** 系统内置嵌入模型；状态来自部署推理服务，不包含地址或目录。 */
export interface BuiltinEmbeddingModel {
  /** 稳定模型白名单ID。 */
  id: string;
  /** 界面展示名称。 */
  name: string;
  /** 固定输出维度。 */
  dimensions: number;
  /** 部署服务确认权重已安装且维度匹配。 */
  installed: boolean;
  /** 已加载到推理服务内存，不代表语义质量验收。 */
  loaded: boolean;
  /** 安装或服务连接状态。 */
  status: string;
}
/** 部署维护的本企业GitLab连接摘要，不含URL与凭证。 */
export interface GitLabProfile {
  /** 部署连接标识。 */
  id: string;
  /** 显示名称。 */
  name: string;
  /** 部署是否准许回写。 */
  writeEnabled: boolean;
}
/** 集合GitLab关联，不向页面传递秘密。 */
export interface GitLabSettings {
  /** 连接标识；空串为未关联。 */
  profileId: string;
  /** GitLab数字项目ID。 */
  projectId: string;
  /** 导入与回写基线分支。 */
  branch: string;
  /** 知识目录；空串为仓库根。 */
  directory: string;
  /** 关联乐观版本，零为从未配置。 */
  revision: number;
  /** 本企业可选连接。 */
  profiles: (GitLabProfile)[];
}
/** 固定提交下的知识校验报告，导入须再次鉴权。 */
export interface GitLabInspection {
  /** 完整GitLab commit。 */
  commit: string;
  /** 预览时关联版本。 */
  revision: number;
  /** 共享契约校验清单，不含正文。 */
  report: CandidateReport;
}
/** GitLab确认的独立分支提交，不代表合并或平台索引。 */
export interface GitLabDelivery {
  /** 平台生成的独立分支。 */
  branch: string;
  /** 远端已确认完整commit。 */
  commit: string;
}
/** 最近成功交付回执，不记录密钥或正文。 */
export interface GitLabTransfer {
  /** 幂等传输UUID。 */
  id: string;
  /** IMPORT导入或EXPORT回写。 */
  direction: string;
  /** 导入commit或平台发布版本。 */
  version: string;
  /** 远端commit。 */
  commit: string;
  /** 读取或回写分支。 */
  branch: string;
  /** 执行时稳定部署连接ID。 */
  profileId: string;
  /** 执行时GitLab项目ID。 */
  projectId: string;
  /** 执行时精确知识目录，不随当前配置变化。 */
  directory: string;
}
/** 固定提交的分页知识根扫描，不包含知识正文或源码。 */
export interface GitLabScan {
  /** 首次扫描固定的完整提交。 */
  commit: string;
  /** 固定关联版本。 */
  revision: number;
  /** 本页发现的知识根，跨页由客户端去重。 */
  directories: (string)[];
  /** 下一页页码，零表示扫描完成。 */
  nextPage: number;
}
/** 配置对应项目及分支的真实只读连接结果，不代表回写权限或业务契约。 */
export interface GitLabConnection {
  /** 通过凭证读取分支成功。 */
  status: "CONNECTED";
  /** 实际分支完整提交。 */
  commit: string;
  /** 诊断时关联版本。 */
  revision: number;
}
/** 本人Mainbot会话消息；正文为不可信内容，不授权执行。 */
export interface MainbotMessage {
  /** 消息幂等UUID。 */
  id: string;
  /** 消息来源。 */
  role: "user" | "assistant" | "tool";
  /** 可读消息类别。 */
  kind: "message" | "thinking" | "tool" | "error";
  /** 消息正文；只按文本或安全Markdown展示。 */
  content: string;
  /** 服务端接收时间。 */
  createdAt: string;
  /** 固定工具名，无工具为空。 */
  toolName: string;
  /** 消息观察状态，不等于业务执行结果。 */
  state: "running" | "done" | "error";
  /** 同一次工具调用的稳定关联标识；非工具消息为空串，不作为授权。 */
  toolCallId: string;
  /** 显式上传附件，旧消息缺省为空。 */
  attachments?: (MainbotAttachment)[];
}
/** 绑定不可变参数的人工确认操作；不授予额外业务权限。 */
export interface MainbotAction {
  /** 待确认操作UUID。 */
  id: string;
  /** 服务端注册写工具名。 */
  toolName: string;
  /** 具体业务动作名称。 */
  title: string;
  /** 已校验并持久化的精确参数，不包含账号密钥。 */
  arguments: Record<string, unknown>;
  /** 确认执行状态。 */
  status: "PENDING" | "SUCCEEDED" | "REJECTED" | "FAILED";
  /** 当前用户有权读取的实际业务结果。 */
  result: Record<string, unknown>;
  /** 失败原因，无错误为空。 */
  error: string;
  /** 操作创建时间。 */
  createdAt: string;
}
/** 平台持久化的本人Mainbot会话，模型在所选设备执行。 */
export interface MainbotSession {
  /** 本人会话UUID。 */
  id: string;
  /** 会话名称。 */
  title: string;
  /** 固定所属系统UUID；普通对话为空字符串。 */
  systemId: string;
  /** 所选本人设备UUID。 */
  deviceId: string;
  /** 所选ACP CLI。 */
  agentId: string;
  /** 当前轮次的实际状态。 */
  state: "IDLE" | "QUEUED" | "RUNNING" | "FAILED" | "CANCELLED";
  /** 受控错误原因，无错误为空。 */
  error: string;
  /** 最近更新时间。 */
  updatedAt: string;
  /** 当前可读会话消息，列表接口为空。 */
  messages: (MainbotMessage)[];
  /** 当前可读确认操作，列表接口为空。 */
  actions: (MainbotAction)[];
}
/** 设备独占的Mainbot轮次租约；令牌不得交给模型进程。 */
export interface MainbotLease {
  /** 是否成功领取轮次。 */
  available: boolean;
  /** 会话UUID，无任务为空。 */
  sessionId: string;
  /** 轮次UUID，无任务为空。 */
  turnId: string;
  /** 仅供设备父协调器请求的租约凭证。 */
  claimToken: string;
  /** 已授权系统UUID；普通对话为空字符串。 */
  systemId: string;
  /** 当前设备UUID。 */
  deviceId: string;
  /** 固定Claude或Codex。 */
  agentId: string;
  /** 当前轮次上下文。 */
  messages: (MainbotMessage)[];
  /** 已授权且版本固定的仓库材料。 */
  sources: (AnalysisSource)[];
}
/** Mainbot设备租约确认，不代表业务写入成功。 */
export interface MainbotAck {
  /** 当前租约仍可使用。 */
  valid: boolean;
}
/** 经过业务权限校验的Mainbot工具响应。 */
export interface MainbotToolResult {
  /** 调用是否成功。 */
  ok: boolean;
  /** 固定工具对应的业务返回，写工具仅返回待确认单。 */
  data: Record<string, unknown>;
  /** 受控错误，无错误为空。 */
  error: string;
}
/** 本人会话附件元数据，不含二进制或存储地址。 */
export interface MainbotAttachment {
  /** 平台生成附件UUID。 */
  id: string;
  /** 安全展示文件名。 */
  name: string;
  /** 平台验证内容类型。 */
  mimeType: string;
  /** 实际字节数。 */
  size: number;
}
