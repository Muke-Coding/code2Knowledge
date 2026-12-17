package com.code2knowledge.authorization.constant;

/** 自动生成的细分动作常量；源permissions.json，菜单不代替资源授权，禁止直接修改。 */
public final class PermissionCodes {
    /** 查看成员：读取本企业成员公开摘要，不含凭证；不允许创建、启停或分配角色。 */
    public static final String MEMBER_READ = "member.read";
    /** 创建成员：创建本企业普通成员及初始口令；须同时持有部门分配和角色分配权限，显式选择主部门及至少一个角色，不允许创建引导管理员。 */
    public static final String MEMBER_CREATE = "member.create";
    /** 启停成员：启停本企业普通成员；停用立即失效旧会话和设备身份版本，不可操作引导管理员。 */
    public static final String MEMBER_STATUS = "member.status";
    /** 查看角色：读取本企业内置及自定义角色和动作目录，不允许修改分配。 */
    public static final String ROLE_READ = "role.read";
    /** 创建角色：创建本企业自定义角色，可选择已注册权限；属于可委派权限的高权限操作。 */
    public static final String ROLE_CREATE = "role.create";
    /** 编辑角色：按版本编辑本企业内置及自定义角色的名称、说明与动作，影响已分配成员；初始管理员保留管理恢复权限。 */
    public static final String ROLE_UPDATE = "role.update";
    /** 删除角色：按版本删除未被成员引用的自定义角色；禁止删除内置角色。 */
    public static final String ROLE_DELETE = "role.delete";
    /** 分配角色：可委派角色权限，属于高权限；仍受同企业和受保护账号约束。 */
    public static final String ROLE_ASSIGN = "role.assign";
    /** 查看授权目录：查看当前获授权系统目录；系统资源授权同时覆盖关联来源范围，分析仍需角色动作。 */
    public static final String CATALOG_READ = "catalog.read";
    /** 查看全部目录：允许查看本企业全部目录元数据，不授予源码或知识正文权限。 */
    public static final String CATALOG_READ_ALL = "catalog.read.all";
    /** 登记系统：登记本企业系统名称和说明，不授予其他成员目录或内容权限。 */
    public static final String CATALOG_CREATE = "catalog.create";
    /** 编辑系统：修改可见系统的名称和说明。 */
    public static final String CATALOG_UPDATE = "catalog.update";
    /** 系统资源授权：按成员或部门授予系统及其关联来源范围；角色控制具体操作，已发布知识阅读另行授权。 */
    public static final String CATALOG_GRANT = "catalog.grant";
    /** 查看授权来源：读取系统授权范围内的来源元数据，不读取源码或资料正文。 */
    public static final String SOURCE_READ = "source.read";
    /** 查看全部来源：允许查看本企业全部目录元数据，不授予源码或知识正文权限。 */
    public static final String SOURCE_READ_ALL = "source.read.all";
    /** 登记来源：登记本企业仓库或资料定位及系统绑定，不访问网络、本机文件或模型。 */
    public static final String SOURCE_CREATE = "source.create";
    /** 编辑来源：按版本修改来源定位、分支和系统绑定；已有执行快照不再匹配新版本，来源范围按当前系统授权判断。更换已有来源的关联系统同时需要系统资源授权管理权限。 */
    public static final String SOURCE_UPDATE = "source.update";
    /** 启停来源：启停本企业来源；停用立即拒绝分析，重新启用后按当前系统授权判断，已有执行快照仍须版本匹配。 */
    public static final String SOURCE_STATUS = "source.status";
    /** 来源分析资格：分析启用且任一关联系统已获授权的来源，任务版本和设备权限独立校验。 */
    public static final String SOURCE_ANALYZE = "source.analyze";
    /** 查看本人设备：只读取本人私有设备及连接状态，不包含专用设备凭证。 */
    public static final String DEVICE_READ = "device.read";
    /** 配对本人设备：创建单次短期配对码，兑换时重新核验权限，仅可登记本人设备。 */
    public static final String DEVICE_PAIR = "device.pair";
    /** 撤销本人设备：不可逆撤销本人私有设备，不能撤销或查看其他成员设备。 */
    public static final String DEVICE_REVOKE = "device.revoke";
    /** 删除本人设备：删除本人设备登记并使凭证失效，保留历史任务与审计；不能删除其他成员设备。 */
    public static final String DEVICE_DELETE = "device.delete";
    /** 查看本人预检：读取本人预检任务、状态和尝试记录，不取得其他成员任务或来源内容。 */
    public static final String TASK_READ = "task.read";
    /** 创建预检：选择本人设备及当前系统授权范围内的来源创建预检任务；运行时领取和回传重查授权。 */
    public static final String TASK_CREATE = "task.create";
    /** 取消本人预检：按版本取消本人预检任务及租约，取消后的迟到结果不得提交。 */
    public static final String TASK_CANCEL = "task.cancel";
    /** 重试本人预检：按版本重试本人失败或取消的预检任务；仍须当前创建资格、系统资源授权及设备可用。 */
    public static final String TASK_RETRY = "task.retry";
    /** 查看本人逆向：读取本人逆向任务、状态和尝试记录，不取得其他成员任务或来源内容。 */
    public static final String ANALYSIS_READ = "analysis.read";
    /** 创建逆向：选择本人设备及当前系统授权范围内的来源创建逆向任务；运行时领取和回传重查授权。 */
    public static final String ANALYSIS_CREATE = "analysis.create";
    /** 取消本人逆向：按版本取消本人逆向任务及租约，取消后的迟到结果不得提交。 */
    public static final String ANALYSIS_CANCEL = "analysis.cancel";
    /** 重试本人逆向：按版本重试本人失败或取消的逆向任务；仍须当前创建资格、系统资源授权及设备可用。 */
    public static final String ANALYSIS_RETRY = "analysis.retry";
    /** 查看本人候选：列出并在线读取本人候选；每次校验全部来源当前分析授权，不含ZIP下载。 */
    public static final String CANDIDATE_READ = "candidate.read";
    /** 下载本人原包：下载本人完整候选ZIP；下载前后均重查候选和全部来源当前授权。 */
    public static final String CANDIDATE_DOWNLOAD = "candidate.download";
    /** 导入本人候选：通过本人设备导入固定契约候选包；必须校验全部来源当前授权和包完整性。 */
    public static final String CANDIDATE_IMPORT = "candidate.import";
    /** 查看本人相关审核：读取本人提交或显式指派给本人的审核及上下文，仍须全部来源当前分析授权。 */
    public static final String REVIEW_READ = "review.read";
    /** 提交本人候选审核：提交本人不可变候选进行自审或指定审核；不自动确认内容或发布。 */
    public static final String REVIEW_SUBMIT = "review.submit";
    /** 决定本人受派审核：仅审核显式提交给自己且全部来源所属系统授权有效的候选，自审无例外。 */
    public static final String REVIEW_DECIDE = "review.decide";
    /** 查看部门：查看部门，仅限当前企业；不自动授予来源或知识读取权。 */
    public static final String DEPARTMENT_READ = "department.read";
    /** 新增部门：新增部门，仅限当前企业；不自动授予来源或知识读取权。 */
    public static final String DEPARTMENT_CREATE = "department.create";
    /** 编辑部门：编辑部门，仅限当前企业；不自动授予来源或知识读取权。 */
    public static final String DEPARTMENT_UPDATE = "department.update";
    /** 删除部门：删除部门，仅限当前企业；不自动授予来源或知识读取权。 */
    public static final String DEPARTMENT_DELETE = "department.delete";
    /** 分配成员部门：分配成员部门，仅限当前企业；不自动授予来源或知识读取权。 */
    public static final String DEPARTMENT_ASSIGN = "department.assign";
    /** 查看菜单：查看菜单，仅限当前企业；不自动授予来源或知识读取权。 */
    public static final String MENU_READ = "menu.read";
    /** 配置菜单：配置菜单，仅限当前企业；不自动授予来源或知识读取权。 */
    public static final String MENU_UPDATE = "menu.update";
    /** 访问全部资源内容：访问本企业全部系统、来源、候选知识与审核内容；不授予跨企业访问、设备凭证或代替受派审核人决定。 */
    public static final String RESOURCE_READ_ALL = "resource.read.all";
    /** 阅读已发布知识：读取独立授权知识集合与已激活版本，无需来源分析权。 */
    public static final String KNOWLEDGE_READ = "knowledge.read";
    /** 管理知识发布：向所属系统知识库发布已确认成果、回滚或停止发布；不自动授予他人阅读权。 */
    public static final String KNOWLEDGE_PUBLISH = "knowledge.publish";
    /** 授权知识阅读：显式授予本企业成员、角色或部门知识或证据读取；不授予源码分析权。 */
    public static final String KNOWLEDGE_GRANT = "knowledge.grant";
    /** 阅读已发布证据：在知识集合另行证据授权范围内读取必要证据片段，不允许原始仓库或原包下载。 */
    public static final String KNOWLEDGE_EVIDENCE_READ = "knowledge.evidence.read";
    /** 管理知识MCP接入：配置独立消费身份、集合范围和工具白名单，签发、轮换或撤销MCP令牌；不继承创建者的全资源权限。 */
    public static final String KNOWLEDGE_MCP_MANAGE = "knowledge.mcp.manage";
    /** 删除知识MCP接入：逻辑删除接入并立即失效凭证；保留范围和审计记录，不授予知识内容权限。 */
    public static final String KNOWLEDGE_MCP_DELETE = "knowledge.mcp.delete";
    /** 删除成员：逻辑删除本企业普通成员并失效会话与设备身份；禁止删除本人、初始管理员及存在在途任务或待审核的成员。 */
    public static final String MEMBER_DELETE = "member.delete";
    /** 删除系统：逻辑删除本企业无有效来源关联的系统目录；保留历史快照与审计，不级联删除来源。 */
    public static final String CATALOG_DELETE = "catalog.delete";
    /** 删除来源：按版本逻辑删除本企业无在途任务的来源并使分析授权失效；保留历史任务与产物。 */
    public static final String SOURCE_DELETE = "source.delete";
    /** 删除工单：按版本逻辑删除本人无在途任务、待审核或发布构建的工单；已发布知识及执行、审核、发布记录保留。 */
    public static final String WORKORDER_DELETE = "workorder.delete";
    /** 删除候选：删除当前可读且无待审核、发布引用或在途任务的候选；保留历史审核与审计，不提供原包物理清除。 */
    public static final String CANDIDATE_DELETE = "candidate.delete";
    /** 删除知识集合：按版本删除未关联系统且已停止发布、无构建中的历史知识库；系统知识库随系统管理，发布历史保留。 */
    public static final String KNOWLEDGE_DELETE = "knowledge.delete";
    /** 配置检索模型：管理本私有化平台的嵌入模型与凭证，测试会发送固定测试文本；启用后业务知识可发送到所配置服务，外部服务须明确授权。 */
    public static final String EMBEDDING_CONFIGURE = "embedding.configure";
    /** 使用智能助手：使用本人设备上的智能助手规划和处理已授权系统；具体读写仍需原业务动作和资源权限，写操作须人工确认。 */
    public static final String MAINBOT_USE = "mainbot.use";
    /** 禁止实例化协议常量容器。 */
    private PermissionCodes() { }
}
