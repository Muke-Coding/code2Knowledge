/** 平台公开视图的运行时校验，拒绝额外敏感字段；Java响应由真实联通测试核对同一源契约。 */
import Ajv from 'ajv';
import schema from './platform.schema.json' with { type: 'json' };
import type {
  MainbotMessage,
  MainbotAction,
  MainbotSession,
  MainbotLease,
  MainbotAck,
  MainbotToolResult,
  GitLabScan,
  GitLabConnection,
  GitLabProfile,
  GitLabSettings,
  GitLabInspection,
  GitLabDelivery,
  GitLabTransfer,
  MemberDirectory,
  Profile,
  LockState,
  Department,
  MemberDepartment,
  DepartmentGrant,
  MenuSetting,
  MenuGroupSetting,
  Readiness,
  ReadinessCheck,
  Session,
  Member,
  CatalogSystem,
  Grant,
  Csrf,
  ApiError,
  Device,
  Pairing,
  DeviceCredential,
  Heartbeat,
  Permission,
  Role,
  MemberRoles,
  Source,
  SourcePage,
  SourceGrant,
  SourceCheck,
  Task,
  TaskPage,
  TaskLease,
  TaskAck,
  PreflightManifest,
  Candidate,
  CandidateSummary,
  CandidatePage,
  CandidateAsset,
  CandidateReport,
  AnalysisSource,
  AnalysisTask,
  AnalysisPage,
  AnalysisLease,
  Review,
  ReviewPage,
  Reviewer,
  CandidateContent,
  WorkorderSource,
  WorkorderDefinition,
  Workorder,
  WorkorderPage,
  EmbeddingSettings,
  BuiltinEmbeddingModel,
  KnowledgeFile,
  KnowledgeFileContent,
  KnowledgeCollection,
  KnowledgePage,
  KnowledgeRelease,
  KnowledgeEntry,
  KnowledgeSubject,
  KnowledgeGrant,
  McpEndpoint,
  McpCredential,
  SourceImport,
  ExecutionEvent,
  AgentInventory,
  AgentProbe,
  PairingStatus,
  DirectorySelection,
  DirectorySelectionLease,
} from './platform.generated.js';
export type {
  MainbotMessage,
  MainbotAction,
  MainbotSession,
  MainbotLease,
  MainbotAck,
  MainbotToolResult,
  GitLabScan,
  GitLabConnection,
  GitLabProfile,
  GitLabSettings,
  GitLabInspection,
  GitLabDelivery,
  GitLabTransfer,
  MemberDirectory,
  Profile,
  LockState,
  Department,
  MemberDepartment,
  DepartmentGrant,
  MenuSetting,
  MenuGroupSetting,
  Readiness,
  ReadinessCheck,
  Session,
  Member,
  CatalogSystem,
  Grant,
  Csrf,
  ApiError,
  Device,
  Pairing,
  DeviceCredential,
  Heartbeat,
  Permission,
  Role,
  MemberRoles,
  Source,
  SourcePage,
  SourceGrant,
  SourceCheck,
  Task,
  TaskPage,
  TaskLease,
  TaskAck,
  PreflightManifest,
  Candidate,
  CandidateSummary,
  CandidatePage,
  CandidateAsset,
  CandidateReport,
  AnalysisSource,
  AnalysisTask,
  AnalysisPage,
  AnalysisLease,
  Review,
  ReviewPage,
  Reviewer,
  CandidateContent,
  WorkorderSource,
  WorkorderDefinition,
  Workorder,
  WorkorderPage,
  EmbeddingSettings,
  BuiltinEmbeddingModel,
  KnowledgeFile,
  KnowledgeFileContent,
  KnowledgeCollection,
  KnowledgePage,
  KnowledgeRelease,
  KnowledgeEntry,
  KnowledgeSubject,
  KnowledgeGrant,
  McpEndpoint,
  McpCredential,
  SourceImport,
  ExecutionEvent,
  AgentInventory,
  AgentProbe,
  PairingStatus,
  DirectorySelection,
  DirectorySelectionLease,
} from './platform.generated.js';
/** 源Schema定义名与生成类型的对照，不包含客户端权限判定。 */
interface Payloads {
  /** Mainbot公开契约；逐请求重新校验身份与对象授权。 */
  MainbotMessage: MainbotMessage;
  /** Mainbot公开契约；逐请求重新校验身份与对象授权。 */
  MainbotAction: MainbotAction;
  /** Mainbot公开契约；逐请求重新校验身份与对象授权。 */
  MainbotSession: MainbotSession;
  /** Mainbot公开契约；逐请求重新校验身份与对象授权。 */
  MainbotLease: MainbotLease;
  /** Mainbot公开契约；逐请求重新校验身份与对象授权。 */
  MainbotAck: MainbotAck;
  /** Mainbot公开契约；逐请求重新校验身份与对象授权。 */
  MainbotToolResult: MainbotToolResult;

  /** 平台模型配置白名单。 */
  EmbeddingSettings: EmbeddingSettings;
  /** 部署内置嵌入模型的安装状态，不含本机路径。 */
  BuiltinEmbeddingModel: BuiltinEmbeddingModel;
  /** 固定版本分页扫描，不含正文。 */
  GitLabScan: GitLabScan;
  /** 部署连接的只读API诊断。 */
  GitLabConnection: GitLabConnection;
  /** GitLab公开响应，严格校验源契约。 */
  GitLabProfile: GitLabProfile;
  /** GitLab公开响应，严格校验源契约。 */
  GitLabSettings: GitLabSettings;
  /** GitLab公开响应，严格校验源契约。 */
  GitLabInspection: GitLabInspection;
  /** GitLab公开响应，严格校验源契约。 */
  GitLabDelivery: GitLabDelivery;
  /** GitLab公开响应，严格校验源契约。 */
  GitLabTransfer: GitLabTransfer;
  /** 当前发布目录。 */
  KnowledgeFile: KnowledgeFile;
  /** 当前发布文件知识投影。 */
  KnowledgeFileContent: KnowledgeFileContent;
  /** 本人单次配对确认。 */
  PairingStatus: PairingStatus;
  /** 设备目录选择请求公开契约。 */
  DirectorySelection: DirectorySelection;
  /** 设备目录选择领取契约。 */
  DirectorySelectionLease: DirectorySelectionLease;
  /** 本人设备CLI探测快照。 */
  AgentInventory: AgentInventory;
  /** 固定单个CLI探测事实。 */
  AgentProbe: AgentProbe;
  /** 有界固定执行事件，不含设备任意正文。 */
  ExecutionEvent: ExecutionEvent;
  /** 元数据批次结果。 */
  SourceImport: SourceImport;
  /** MCP接入元数据。 */
  McpEndpoint: McpEndpoint;
  /** 一次性凭证。 */
  McpCredential: McpCredential;
  /** 授权主体摘要。 */
  KnowledgeSubject: KnowledgeSubject;
  /** 集合授权记录。 */
  KnowledgeGrant: KnowledgeGrant;
  /** 集合元数据。 */
  KnowledgeCollection: KnowledgeCollection;
  /** 集合分页。 */
  KnowledgePage: KnowledgePage;
  /** 发布版本。 */
  KnowledgeRelease: KnowledgeRelease;
  /** 无证据的业务条目。 */
  KnowledgeEntry: KnowledgeEntry;
  /** 工单来源引用。 */
  WorkorderSource: WorkorderSource;
  /** 类型化草稿。 */
  WorkorderDefinition: WorkorderDefinition;
  /** 本人工单。 */
  Workorder: Workorder;
  /** 本人工单分页。 */
  WorkorderPage: WorkorderPage;
  /** 企业部门。 */
  Department: Department;
  /** 成员部门分配。 */
  MemberDepartment: MemberDepartment;
  /** 部门资源范围。 */
  DepartmentGrant: DepartmentGrant;
  /** 受控目录配置。 */
  MenuGroupSetting: MenuGroupSetting;
  /** 受控菜单配置。 */
  MenuSetting: MenuSetting;
  /** 本次短期设备检查。 */
  Readiness: Readiness;
  /** 固定检查项。 */
  ReadinessCheck: ReadinessCheck;
  /** 当前可读审核快照。 */
  Review: Review;
  /** 权限过滤审核分页。 */
  ReviewPage: ReviewPage;
  /** 审核人选择摘要。 */
  Reviewer: Reviewer;
  /** 有界原文。 */
  CandidateContent: CandidateContent;
  /** AnalysisSource公开逆向契约，模型配置不进入平台。 */
  AnalysisSource: AnalysisSource;
  /** AnalysisTask公开逆向契约，模型配置不进入平台。 */
  AnalysisTask: AnalysisTask;
  /** AnalysisPage公开逆向契约，模型配置不进入平台。 */
  AnalysisPage: AnalysisPage;
  /** AnalysisLease公开逆向契约，模型配置不进入平台。 */
  AnalysisLease: AnalysisLease;

  /** 本人私有候选摘要。 */
  Candidate: Candidate;
  /** 已独立授权的成果业务摘要，不改变运行时上传回执。 */
  CandidateSummary: CandidateSummary;
  /** 当前授权候选分页。 */
  CandidatePage: CandidatePage;
  /** 候选资产摘要。 */
  CandidateAsset: CandidateAsset;
  /** 固定版本校验报告。 */
  CandidateReport: CandidateReport;
  /** Task公开协议，只接受源契约字段。 */
  Task: Task;
  /** TaskPage公开协议，只接受源契约字段。 */
  TaskPage: TaskPage;
  /** TaskLease公开协议，只接受源契约字段。 */
  TaskLease: TaskLease;
  /** TaskAck公开协议，只接受源契约字段。 */
  TaskAck: TaskAck;
  /** PreflightManifest公开协议，只接受源契约字段。 */
  PreflightManifest: PreflightManifest;

  /** 来源元数据。 */
  Source: Source;
  /** 权限过滤分页。 */
  SourcePage: SourcePage;
  /** 来源成员授权。 */
  SourceGrant: SourceGrant;
  /** 本次分析资格检查。 */
  SourceCheck: SourceCheck;
  /** 已实现动作目录。 */
  Permission: Permission;
  /** 内置或自定义角色。 */
  Role: Role;
  /** 成员附加角色。 */
  MemberRoles: MemberRoles;
  /** 当前所有者设备视图。 */
  Device: Device;
  /** 单次短时配对码。 */
  Pairing: Pairing;
  /** 设备端专用凭证。 */
  DeviceCredential: DeviceCredential;
  /** 心跳确认。 */
  Heartbeat: Heartbeat;
  /** 本人只读/可编辑资料边界。 */
  Profile: Profile;
  /** 当前会话最小锁状态。 */
  LockState: LockState;
  /** 公开会话。 */
  Session: Session;
  /** 用户页最小部门关联。 */
  MemberDirectory: MemberDirectory;
  /** 企业成员。 */
  Member: Member;
  /** 系统目录。 */
  CatalogSystem: CatalogSystem;
  /** 目录授权。 */
  Grant: Grant;
  /** 写保护。 */
  Csrf: Csrf;
  /** 安全错误。 */
  ApiError: ApiError;
}
const ajv = new Ajv.default({ strict: true });
ajv.addSchema(schema);
/**
 * 将不可信响应校验为已知公开视图，不能通过泛型断言绕过敏感字段限制。
 * @param name 源Schema定义名，不为空。
 * @param value HTTP反序列化结果，允许null输入但不能通过验证。
 * @returns 已校验的响应，不返回null。
 * @throws {Error} 字段、类型或额外字段不符时拒绝。
 */
export function parsePlatform<K extends keyof Payloads>(name: K, value: unknown): Payloads[K] {
  if (!ajv.validate({ $ref: `urn:c2k:platform:1#/$defs/${name}` }, value))
    throw new Error('平台响应不符合公开契约');
  return value as Payloads[K];
}
