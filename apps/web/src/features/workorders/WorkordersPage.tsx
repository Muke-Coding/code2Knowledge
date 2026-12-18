/** 工单是业务逆向的连续入口；草稿服务端保存，执行复用可靠任务，不将接收成果视为已发布。 */
import { useSystemScope } from '../systems/SystemScope';
import OperationNotice from '../../shared/ui/OperationNotice';
import { FileTextOutlined, PlusOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import type {
  AnalysisTask,
  CandidateReport,
  CandidateSummary,
  Device,
  DirectorySelection,
  Session,
  Source,
  SourcePage,
  Task,
  Workorder,
  WorkorderDefinition,
  WorkorderPage,
  WorkorderSource,
} from '@c2k/contracts';
import {
  Alert,
  Button,
  Collapse,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Grid,
  Input,
  Popconfirm,
  Popover,
  Radio,
  Select,
  Space,
  Spin,
  Steps,
  Table,
  Tag,
  Tabs,
} from 'antd';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  controlAnalysis,
  createDirectorySelection,
  deleteCandidate,
  deleteWorkorder,
  executeWorkorder,
  ApiFailure,
  failureMessage,
  getAnalysis,
  getCandidate,
  getCandidateSummary,
  getDirectorySelection,
  getSource,
  getWorkorder,
  listDevices,
  listSources,
  listSystems,
  listWorkorders,
  saveWorkorder,
  taskAttempts,
} from '../../api';
import KnowledgeChanges from '../knowledge/KnowledgeChanges';
import CandidateAssets from '../reviews/CandidateAssets';
import ContextInfo from '../../shared/ui/ContextInfo';
import DeleteAction from '../../shared/ui/DeleteAction';
import ExecutionAgentSelect from './ExecutionAgentSelect';
import InlineReview from '../reviews/InlineReview';
import ListToolbar from '../../shared/ui/ListToolbar';
import PublishKnowledge from '../knowledge/PublishKnowledge';
import SettingsFilters from '../../shared/ui/SettingsFilters';
import SubmitReview from '../reviews/SubmitReview';

import { orderLabels, orderState, lifecycle } from '../../workorderState';
/** 仅执行记录加载事件视图；工单列表与草稿不下载日志解析依赖。 */
const ExecutionOutput = lazy(() => import('./ExecutionOutput'));

/** 页面仅使用当前会话控制动作显示；所有对象仍由服务端重查授权。 */
interface Props {
  /** 当前已认证会话。 */
  session: Session;
}
/** 草稿表单字段；未填写允许undefined，保存时转为显式null。 */
interface DraftFields {
  /** 工单所属系统；未完成草稿可暂不选择。 */
  systemId?: string | undefined;
  /** 业务工单名称。 */
  name?: string | undefined;
  /** 产品稳定标识。 */
  product?: string | undefined;
  /** 业务域稳定标识。 */
  domain?: string | undefined;
  /** 本次业务范围。 */
  scope?: string | undefined;
  /** 明确资料选择，不从来源数组推断。 */
  documentsChoice?: 'INCLUDE' | 'NONE' | undefined;
  /** 本人设备UUID。 */
  deviceId?: string | undefined;
  /** 本次固定执行CLI，未选为空。 */
  agentId?: 'claude' | 'codex' | 'opencode' | undefined;
}
/** 保存后的单次反馈；跨新建到稳定草稿地址传递，不用于授权或持久化。 */
interface SaveFeedback {
  /** 已保存工单UUID。 */
  id: string;
  /** 保存成功提示；执行时为空串。 */
  notice: string;
}
/** 当前执行状态文案；成功表示候选接收。 */
const states: Record<string, string> = {
  QUEUED: '等待设备',
  RUNNING: '执行中',
  SUCCEEDED: '执行完成',
  FAILED: '执行失败',
  CANCELLED: '已取消',
  EXPIRED: '设备失联',
};
/** @param props 当前会话 @returns 工单分页、可恢复草稿及连续执行/阅读上下文 */
export default function WorkordersPage(props: Props) {
  const { session } = props;
  const canReadCatalog = session.permissions.includes('catalog.read');
  const { systemId: scopeId } = useSystemScope();
  const [status, setStatus] = useState(''),
    [creator, setCreator] = useState(''),
    [filters, setFilters] = useState({ status: '', creator: '' });
  useEffect(() => setPage(1), [scopeId]);
  const screens = Grid.useBreakpoint();
  const [attempts, setAttempts] = useState<Task[]>([]);
  const [executionDetailsOpen, setExecutionDetailsOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const selected = params.get('workorder') ?? '';
  const createOpen =
    !selected && params.get('mode') === 'new' && session.permissions.includes('analysis.create');
  const [page, setPage] = useState(1),
    [query, setQuery] = useState(''),
    [keyword, setKeyword] = useState(''),
    [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<WorkorderPage | null>(null),
    [detail, setDetail] = useState<Workorder | null>(null),
    [task, setTask] = useState<AnalysisTask | null>(null);
  const [summary, setSummary] = useState<CandidateSummary | null>(null),
    [report, setReport] = useState<CandidateReport | null>(null);
  const [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [systems, setSystems] = useState<import('@c2k/contracts').CatalogSystem[]>([]);
  const [sources, setSources] = useState<WorkorderSource[]>([]),
    [sourcePage, setSourcePage] = useState(1),
    [sourceKeyword, setSourceKeyword] = useState(''),
    [options, setOptions] = useState<SourcePage | null>(null),
    [devices, setDevices] = useState<Device[]>([]);
  const [sourceNames, setSourceNames] = useState<Record<string, Pick<Source, 'name' | 'kind'>>>({});
  const [directorySelections, setDirectorySelections] = useState<
    Record<string, DirectorySelection>
  >({});
  const [hasChanges, setHasChanges] = useState(false);
  const [optionsError, setOptionsError] = useState(''),
    [optionsLoading, setOptionsLoading] = useState(false);
  const [form] = Form.useForm<DraftFields>();
  const saving = useRef(false),
    dirty = useRef(false),
    newId = useRef(''),
    revisionSeed = useRef<WorkorderDefinition | null>(null);
  const publicationMutation = useRef(0);
  const routeVersion = useRef(0),
    previousRoute = useRef(''),
    feedback = useRef<SaveFeedback | null>(null);
  const routeKey = `${selected}:${createOpen}`;
  // 浏览器前进后退也会使旧提交失去界面更新资格，避免旧响应覆盖另一工单。
  if (previousRoute.current !== routeKey) {
    previousRoute.current = routeKey;
    routeVersion.current++;
  }
  useEffect(
    () => () => {
      routeVersion.current++;
    },
    [],
  );
  const systemId = Form.useWatch('systemId', form);
  const choice = Form.useWatch('documentsChoice', form),
    deviceId = Form.useWatch('deviceId', form);
  const fixedDraft =
    !createOpen &&
    detail?.id === selected &&
    detail?.updateMode === 'UPDATE' &&
    !detail.currentTaskId
      ? detail
      : null;
  const editable =
    !fixedDraft &&
    (createOpen || (!!detail && !detail.currentTaskId)) &&
    session.permissions.includes('analysis.create');
  useEffect(() => {
    if (selected || createOpen) return;
    let current = true;
    setLoading(true);
    setError('');
    setData(null);
    listWorkorders(page, keyword, scopeId, filters.status, filters.creator)
      .then((value) => {
        if (current) {
          if (page > Math.max(1, Math.ceil(value.total / 20)))
            setPage(Math.max(1, Math.ceil(value.total / 20)));
          else setData(value);
        }
      })
      .catch((reason) => {
        if (current) setError(failureMessage(reason));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [selected, createOpen, page, keyword, refresh, scopeId, filters]);
  useEffect(() => {
    if ((selected && !fixedDraft) || createOpen || !canReadCatalog) return;
    let current = true;
    listSystems()
      .then((rows) => {
        if (current) setSystems(rows);
      })
      .catch(() => {
        if (current) setSystems([]);
      });
    return () => {
      current = false;
    };
  }, [selected, createOpen, refresh, canReadCatalog, fixedDraft]);
  useEffect(() => {
    if (!fixedDraft || !session.permissions.includes('device.read')) return;
    let live = true;
    void listDevices()
      .then((items) => {
        if (live) setDevices(items);
      })
      .catch(() => {
        if (live) setDevices([]);
      });
    return () => {
      live = false;
    };
  }, [fixedDraft, session.permissions]);
  useEffect(() => {
    if (!selected) {
      setDetail(null);
      setTask(null);
      setReport(null);
      setSummary(null);
      return;
    }
    let current = true;
    setLoading(true);
    setError('');
    setNotice(feedback.current?.id === selected ? feedback.current.notice : '');
    feedback.current = null;
    setDetail(null);
    setTask(null);
    setReport(null);
    setSummary(null);
    setDirectorySelections({});
    dirty.current = false;
    setHasChanges(false);
    getWorkorder(selected)
      .then((value) => {
        if (!current) return;
        setDetail(value);
        setSources(value.definition.sources ?? []);
        form.setFieldsValue({
          systemId: value.definition.systemId ?? undefined,
          name: value.definition.name ?? '',
          product: value.definition.product ?? '',
          domain: value.definition.domain ?? '',
          scope: value.definition.scope ?? '',
          documentsChoice:
            value.definition.documentsChoice === 'INCLUDE' ||
            value.definition.documentsChoice === 'NONE'
              ? value.definition.documentsChoice
              : undefined,
          deviceId: value.definition.deviceId ?? undefined,
          agentId: ['claude', 'codex'].includes(value.definition.agentId ?? '')
            ? (value.definition.agentId ?? undefined)
            : undefined,
        });
      })
      .catch((reason) => {
        if (current) setError(failureMessage(reason));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [selected, refresh, form]);
  const currentTaskId = detail?.currentTaskId;
  const requestedAttempt = params.get('attempt');
  const historicalAttempt = attempts.find(
    (item) => item.attemptId === requestedAttempt && item.attemptId !== task?.attemptId,
  );
  const displayedTask = task && historicalAttempt ? { ...task, ...historicalAttempt } : task;
  const canReadCandidate = session.permissions.includes('candidate.read');
  const explicitView =
    params.get('viewAttempt') === displayedTask?.attemptId ? params.get('executionView') : null;
  const hasAssets = !historicalAttempt && !!summary && !!report;
  const activeView =
    explicitView === 'logs' || explicitView === 'configuration' || explicitView === 'history'
      ? explicitView
      : hasAssets
        ? 'assets'
        : 'logs';
  useEffect(() => {
    if (!currentTaskId) return;
    let current = true;
    let loading = false;
    let timer: ReturnType<typeof setTimeout>;
    /** @returns 当前可靠任务和授权成果；失败清空旧内容，单飞轮询不重叠。 */
    async function load(): Promise<void> {
      if (!current || loading) return;
      loading = true;
      clearTimeout(timer);
      const publicationVersion = publicationMutation.current;
      try {
        const [value, latestOrder] = await Promise.all([
          getAnalysis(currentTaskId!),
          getWorkorder(selected),
        ]);
        const history = await taskAttempts(currentTaskId!);
        if (!current) return;
        setAttempts(history);
        if (publicationVersion === publicationMutation.current) setDetail(latestOrder);
        setTask(value);
        if (value.candidateId && canReadCandidate) {
          try {
            const [info, assets] = await Promise.all([
              getCandidateSummary(value.candidateId),
              getCandidate(value.candidateId),
            ]);
            if (current) {
              setSummary(info);
              setReport(assets);
            }
          } catch (reason) {
            if (current) {
              setSummary(null);
              setReport(null);
              setError(failureMessage(reason));
            }
          }
        } else if (current) {
          setSummary(null);
          setReport(null);
        }
        if (current)
          timer = setTimeout(
            () => void load(),
            ['QUEUED', 'RUNNING'].includes(value.state) ? 3000 : 10000,
          );
      } catch (reason) {
        if (current) {
          setTask(null);
          setAttempts([]);
          setSummary(null);
          setReport(null);
          setError(failureMessage(reason));
          if (!(reason instanceof ApiFailure && [401, 403, 404, 423].includes(reason.status)))
            timer = setTimeout(() => void load(), 10000);
        }
      } finally {
        loading = false;
      }
    }
    /** @returns 恢复窗口时复核任务当前尝试，避免其他标签重试后继续展示旧日志。 */
    function revalidate(): void {
      if (document.visibilityState === 'visible') void load();
    }
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('focus', revalidate);
    void load();
    return () => {
      current = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('focus', revalidate);
    };
  }, [currentTaskId, selected, refresh, canReadCandidate]);
  useEffect(() => {
    if (!editable && !createOpen) return;
    let current = true;
    setOptionsLoading(true);
    setOptions(null);
    setOptionsError('');
    Promise.all([
      systemId
        ? listSources(sourcePage, sourceKeyword, systemId)
        : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 20 }),
      listDevices(),
      listSystems(),
    ])
      .then(([rows, hardware, catalog]) => {
        if (current) {
          setSystems(catalog);
          setOptions(rows);
          if (createOpen && !form.getFieldValue('deviceId'))
            form.setFieldValue('deviceId', hardware.find((item) => item.status === 'ONLINE')?.id);
          setDevices(hardware.filter((value) => value.status !== 'REVOKED'));
        }
      })
      .catch((reason) => {
        if (current) {
          setOptions(null);
          setDevices([]);
          setOptionsError(failureMessage(reason));
        }
      })
      .finally(() => {
        if (current) setOptionsLoading(false);
      });
    return () => {
      current = false;
    };
  }, [editable, createOpen, sourcePage, sourceKeyword, systemId, form]);
  const sourceIdsKey = JSON.stringify(sources.map((row) => row.sourceId).filter(Boolean));
  const sourceIds = useMemo(() => JSON.parse(sourceIdsKey) as string[], [sourceIdsKey]);
  useEffect(() => {
    let active = true;
    void Promise.allSettled(sourceIds.map((id) => getSource(id))).then((values) => {
      if (active) {
        const names: Record<string, Pick<Source, 'name' | 'kind'>> = {};
        for (const value of values)
          if (value.status === 'fulfilled')
            names[value.value.id] = { name: value.value.name, kind: value.value.kind };
        setSourceNames((old) => ({ ...old, ...names }));
      }
    });
    return () => {
      active = false;
    };
  }, [sourceIds]);
  const directoryRowsKey = JSON.stringify(
    sources
      .filter((row) => row.sourceId && row.directorySelectionId)
      .map((row) => ({ sourceId: row.sourceId!, directorySelectionId: row.directorySelectionId! })),
  );
  const directoryRows = useMemo(
    () =>
      JSON.parse(directoryRowsKey) as Array<
        Pick<WorkorderSource, 'sourceId' | 'directorySelectionId'>
      >,
    [directoryRowsKey],
  );
  useEffect(() => {
    const ids = directoryRows.map((row) => row.directorySelectionId!);
    if (!ids.length) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    /** @returns 串行刷新正在等待或已完成的设备目录选择，不把本机路径带入页面 */
    async function load(): Promise<void> {
      const values = await Promise.allSettled(ids.map((id) => getDirectorySelection(id)));
      if (!active) return;
      setDirectorySelections((old) => {
        const next = { ...old };
        values.forEach((value, index) => {
          if (value.status === 'fulfilled') next[value.value.sourceId] = value.value;
          else
            delete next[
              directoryRows.find((row) => row.directorySelectionId === ids[index])?.sourceId ?? ''
            ];
        });
        return next;
      });
      if (
        values.some(
          (value) =>
            value.status === 'fulfilled' && ['PENDING', 'CLAIMED'].includes(value.value.state),
        )
      )
        timer = setTimeout(() => void load(), 2000);
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [directoryRows]);
  // 浏览器刷新保护仅在确有未保存输入时生效；保存成功即解除。
  useEffect(() => {
    /** @param event 浏览器离开事件 @returns 未保存草稿触发原生确认，不保存凭证 */
    function beforeUnload(event: BeforeUnloadEvent): void {
      if (dirty.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);
  /** @returns 标记当前输入未保存，同时同步按钮状态；浏览器离开仍从ref读取最新状态 */
  function markDirty(): void {
    dirty.current = true;
    setHasChanges(true);
  }
  useEffect(() => {
    if (!createOpen) return;
    newId.current = crypto.randomUUID();
    form.resetFields();
    const seed = revisionSeed.current;
    revisionSeed.current = null;
    form.setFieldsValue(
      seed
        ? {
            systemId: seed.systemId ?? undefined,
            name: seed.name ?? '',
            product: seed.product ?? '',
            domain: seed.domain ?? '',
            scope: seed.scope ?? '',
            documentsChoice: seed.documentsChoice === 'INCLUDE' ? 'INCLUDE' : 'NONE',
            deviceId: seed.deviceId ?? undefined,
            agentId: seed.agentId ?? undefined,
          }
        : { documentsChoice: 'NONE', systemId: scopeId || undefined },
    );
    setSources(seed?.sources ?? []);
    setDirectorySelections({});
    setSourceKeyword('');
    setSourcePage(1);
    setError('');
    setNotice('');
    dirty.current = !!seed;
    setHasChanges(!!seed);
  }, [createOpen, form, scopeId]);
  /** @returns 进入可刷新的新建二级页面；保存前不创建空工单。 */
  function create(): void {
    setParams({ mode: 'new' });
  }
  /**
   * 手动保存草稿或直接提交执行。派发失败保留页面输入，不写入草稿。
   * @param execute 是否直接执行；false允许未填完的草稿
   * @returns 完成保存或执行；字段校验失败停留原表单，网络失败可用同一UUID重试
   */
  async function save(execute: boolean): Promise<void> {
    if ((!detail && !createOpen) || saving.current) return;
    const submissionVersion = routeVersion.current;
    saving.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    setOptionsError('');
    try {
      // 自动更新草稿只提交服务端给出的完整定义，不能经过全量工单表单重建仓库或分析范围。
      if (fixedDraft) {
        if (!execute) return;
        await executeWorkorder(fixedDraft.id, fixedDraft.revision, fixedDraft.definition);
        if (submissionVersion === routeVersion.current) setRefresh((old) => old + 1);
        return;
      }
      const values = execute ? await form.validateFields() : form.getFieldsValue();
      if (
        execute &&
        !sources.some((row) => sourceNames[row.sourceId ?? '']?.kind === 'REPOSITORY')
      ) {
        setOptionsError('请至少选择一个已授权代码仓库');
        return;
      }
      if (
        execute &&
        values.documentsChoice === 'INCLUDE' &&
        !sources.some((row) => sourceNames[row.sourceId ?? '']?.kind === 'DOCUMENT')
      ) {
        setOptionsError('包含资料时请至少选择一个资料来源');
        return;
      }
      if (
        execute &&
        sources.some(
          (row) =>
            sourceNames[row.sourceId ?? '']?.kind === 'DOCUMENT' &&
            !!row.directorySelectionId &&
            directorySelections[row.sourceId ?? '']?.state !== 'COMPLETED',
        )
      ) {
        setOptionsError('请等待设备完成资料目录选择');
        return;
      }
      if (
        execute &&
        sources.some(
          (row) =>
            sourceNames[row.sourceId ?? '']?.kind === 'DOCUMENT' && !row.directorySelectionId,
        )
      ) {
        setOptionsError('请为每个资料选择设备目录');
        return;
      }
      const id = createOpen ? newId.current : detail!.id;
      const primary = sources.find(
        (row) => sourceNames[row.sourceId ?? '']?.kind === 'REPOSITORY',
      )?.sourceId;
      const definition: WorkorderDefinition = {
        systemId: values.systemId ?? null,
        name: values.name ?? null,
        product:
          form.getFieldValue('product') ||
          (primary ? `source-${primary.slice(0, 8)}` : `product-${id.slice(0, 8)}`),
        domain: form.getFieldValue('domain') || `workorder-${id.slice(0, 8)}`,
        scope: values.scope ?? null,
        documentsChoice: values.documentsChoice ?? null,
        deviceId: values.deviceId ?? null,
        agentId: values.agentId ?? null,
        sources,
        requestId: null,
      };
      const revision = createOpen ? 0 : detail!.revision;
      if (execute) {
        await executeWorkorder(id, revision, definition);
        if (submissionVersion !== routeVersion.current) return;
        if (!createOpen) setRefresh((old) => old + 1);
      } else {
        const value = await saveWorkorder(id, revision, definition);
        if (submissionVersion !== routeVersion.current) return;
        setDetail(value);
        const notice = '草稿已保存，可继续编辑或开始逆向';
        setNotice(notice);
        if (createOpen) feedback.current = { id, notice };
      }
      dirty.current = false;
      setHasChanges(false);
      if (createOpen) setParams({ workorder: id }, { replace: true });
    } catch (reason) {
      // Ant Design负责展示字段错误，不把客户端校验对象当成网络异常。
      if (
        submissionVersion === routeVersion.current &&
        !(reason && typeof reason === 'object' && 'errorFields' in reason)
      )
        setError(failureMessage(reason));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  /** @param source 当前授权来源 @param checked 是否选择 @returns 仅记录用户显式选项，分页不丢失已选来源 */
  function choose(source: Source, checked: boolean): void {
    markDirty();
    setSourceNames((old) => ({ ...old, [source.id]: { name: source.name, kind: source.kind } }));
    setSources((old) =>
      checked
        ? old.some((row) => row.sourceId === source.id) || old.length >= 16
          ? old
          : [
              ...old,
              {
                sourceId: source.id,
                revision: source.revision,
                alias: `${source.kind === 'DOCUMENT' ? 'docs' : 'repo'}-${source.id.slice(0, 8)}`,
                branch: source.kind === 'REPOSITORY' ? source.branch : null,
                paths: [],
                directorySelectionId: null,
              },
            ]
        : old.filter((row) => row.sourceId !== source.id),
    );
    if (!checked)
      setDirectorySelections((old) => {
        const next = { ...old };
        delete next[source.id];
        return next;
      });
  }
  /**
   * 设备变化时撤销旧目录选择引用；设备必须在选择资料目录前确定。
   * @returns 清空 CLI 和所有资料目录选择，无返回值
   */
  function changeDevice(): void {
    markDirty();
    form.setFieldValue('agentId', undefined);
    setDirectorySelections({});
    setSources((old) =>
      old.map((row) =>
        sourceNames[row.sourceId ?? '']?.kind === 'DOCUMENT'
          ? { ...row, directorySelectionId: null }
          : row,
      ),
    );
  }
  /**
   * 请求设备弹出原生目录选择器，并把完成的设备选择UUID保存到资料行。
   * @param source 当前授权资料类型来源
   * @returns 创建请求完成；轮询由页面 effect 负责
   */
  async function chooseDirectory(source: Source): Promise<void> {
    const device = deviceId;
    const row = sources.find((value) => value.sourceId === source.id);
    if (!device || !row) {
      setOptionsError('请先选择执行设备');
      return;
    }
    setOptionsError('');
    setBusy(true);
    try {
      const selection = await createDirectorySelection(device, source.id, source.revision);
      setDirectorySelections((old) => ({ ...old, [source.id]: selection }));
      markDirty();
      setSources((old) =>
        old.map((value) =>
          value.sourceId === source.id ? { ...value, directorySelectionId: selection.id } : value,
        ),
      );
    } catch (reason) {
      setOptionsError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  /**
   * @param source 当前表格来源
   * @returns 资料目录选择控件；仓库固定横线，不以文件上传替代设备目录
   */
  function directoryControl(source: Source): ReactNode {
    const row = sources.find((value) => value.sourceId === source.id);
    if (source.kind !== 'DOCUMENT' || !row) return '—';
    const selection = directorySelections[source.id];
    if (!deviceId)
      return (
        <Button
          type="link"
          size="small"
          onClick={() => document.getElementById('workorder-device')?.focus()}
        >
          先选择执行设备
        </Button>
      );
    if (!selection && row.directorySelectionId) return <Tag>正在读取目录状态</Tag>;
    if (!selection || ['CANCELLED', 'FAILED', 'EXPIRED'].includes(selection.state))
      return (
        <Space size={4}>
          {selection && (
            <Tag color={selection.state === 'FAILED' ? 'error' : 'default'}>
              {selection.state === 'CANCELLED'
                ? '已取消'
                : selection.state === 'FAILED'
                  ? '选择失败'
                  : '已过期'}
            </Tag>
          )}
          <Button size="small" loading={busy} onClick={() => void chooseDirectory(source)}>
            选择目录
          </Button>
        </Space>
      );
    if (selection.state === 'COMPLETED')
      return (
        <Space size={4} wrap>
          <Tag color="success">已选择 · {selection.fileCount} 个文件</Tag>
          <Button type="link" size="small" onClick={() => void chooseDirectory(source)}>
            重新选择
          </Button>
        </Space>
      );
    return <Tag color="processing">等待设备选择</Tag>;
  }
  /** @param retry 是否追加尝试 @returns 更新既有任务控制，取消旧结果或重试仍由后端fencing保护 */
  async function control(retry: boolean): Promise<void> {
    if (!task || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      setTask(await controlAnalysis(task.id, task.revision, retry));
      setRefresh((old) => old + 1);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  /** @returns 仅在当前页面预填修订配置，用户手动保存或执行前不创建记录。 */
  function revise(): void {
    if (!detail || busy) return;
    revisionSeed.current = {
      ...detail.definition,
      name: `${detail.definition.name || '业务逆向'}（修订）`.slice(0, 120),
      requestId: null,
    };
    create();
  }
  const publicationState = detail?.publicationState ?? 'NONE';
  const publicationPending = ['QUEUED', 'BUILDING'].includes(publicationState);
  const completed = publicationState === 'READY';
  const step = completed
    ? 5
    : publicationState !== 'NONE'
      ? 4
      : !task
        ? 0
        : task.state !== 'SUCCEEDED'
          ? 1
          : summary?.reviewState === 'CONFIRMED'
            ? 4
            : summary?.reviewState === 'PENDING'
              ? 3
              : 2;
  const outcomeActions =
    activeView === 'assets' &&
    !completed &&
    !historicalAttempt &&
    summary &&
    report &&
    (session.permissions.includes('candidate.delete') ||
      (session.permissions.includes('review.submit') &&
        !['PENDING', 'CONFIRMED'].includes(summary.reviewState)) ||
      (summary.reviewState === 'CONFIRMED' &&
        session.permissions.includes('knowledge.publish'))) ? (
      <Space className="workorder-outcome-actions" wrap size={8}>
        <DeleteAction
          allowed={!publicationPending && session.permissions.includes('candidate.delete')}
          name={summary.product + ' / ' + summary.domain}
          description="删除后无法读取此候选；待审核或有发布引用时不能删除，历史执行与审核保留。"
          onDelete={() => deleteCandidate(summary.id)}
          onDeleted={() => {
            setSummary(null);
            setReport(null);
            setRefresh((old) => old + 1);
          }}
          onError={setError}
        />
        {session.permissions.includes('review.submit') &&
          summary.reviewState !== 'PENDING' &&
          summary.reviewState !== 'CONFIRMED' && (
            <SubmitReview
              candidateId={summary.id}
              session={session}
              onSubmitted={() => setRefresh((old) => old + 1)}
            />
          )}{' '}
        {summary.reviewState === 'CONFIRMED' &&
          session.permissions.includes('knowledge.publish') && (
            <PublishKnowledge
              reviewId={summary.reviewId}
              fixedPackageId={detail?.packageId ?? ''}
              pending={publicationPending}
              onStateChange={(state) => {
                publicationMutation.current++;
                setDetail((value) =>
                  value?.id === selected ? { ...value, publicationState: state } : value,
                );
              }}
            />
          )}
      </Space>
    ) : null;
  return (
    <section
      className="workorders-page"
      aria-label={createOpen ? '新建逆向工单' : selected ? '工单详情' : '逆向工单'}
    >
      {!selected && !createOpen ? (
        <>
          <SettingsFilters
            variant="workspace"
            loading={loading}
            onSearch={() => {
              setKeyword(query.trim());
              setFilters({ status, creator: creator.trim() });
              setPage(1);
            }}
            onReset={() => {
              setQuery('');
              setStatus('');
              setCreator('');
              setFilters({ status: '', creator: '' });
              setKeyword('');
              setPage(1);
            }}
          >
            <Form.Item label="工单名称">
              <Input
                aria-label="搜索工单"
                placeholder="搜索工单"
                allowClear
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </Form.Item>
            <Form.Item label="工单状态">
              <Select
                aria-label="工单状态"
                value={status}
                onChange={setStatus}
                options={[
                  { value: '', label: '全部状态' },
                  ...Object.entries(lifecycle)
                    .filter(([key]) => key !== 'UNKNOWN')
                    .map(([value, [label]]) => ({ value, label })),
                ]}
              />
            </Form.Item>
            <Form.Item label="创建人">
              <Input
                aria-label="创建人"
                value={creator}
                allowClear
                onChange={(event) => setCreator(event.target.value)}
                placeholder="姓名或登录名"
              />
            </Form.Item>
          </SettingsFilters>
          {error && <OperationNotice role="alert" type="error" message={error} />}
          <div className="data-surface">
            <ListToolbar
              title="工单列表"
              loading={loading}
              actions={
                <>
                  <Button
                    icon={<ReloadOutlined />}
                    aria-label="刷新工单"
                    loading={loading}
                    onClick={() => setRefresh((old) => old + 1)}
                  >
                    刷新
                  </Button>
                  {session.permissions.includes('analysis.create') && (
                    <Button
                      type="primary"
                      icon={<PlusOutlined aria-hidden />}
                      loading={busy}
                      onClick={() => void create()}
                    >
                      新建工单
                    </Button>
                  )}
                </>
              }
            />
            <Table<Workorder>
              rowKey="id"
              loading={loading}
              dataSource={data?.items ?? []}
              scroll={{ x: 1148 }}
              pagination={{
                current: page,
                pageSize: 20,
                total: data?.total ?? 0,
                hideOnSinglePage: false,
                showSizeChanger: false,
                showTotal: (total) => `共 ${total} 个工单`,
                onChange: setPage,
              }}
              locale={{
                emptyText: (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                      error
                        ? '加载失败'
                        : keyword || filters.creator || filters.status || scopeId
                          ? '没有匹配的工单'
                          : '暂无逆向工单'
                    }
                  />
                ),
              }}
              columns={[
                {
                  title: '工单名称',
                  key: 'name',
                  width: '28%',
                  ellipsis: true,
                  render: (_: unknown, row: Workorder) => (
                    <span>
                      <FileTextOutlined aria-hidden />{' '}
                      <Button
                        type="link"
                        className="system-link"
                        onClick={() => setParams({ workorder: row.id })}
                      >
                        {row.definition.name || '未命名工单'}
                      </Button>
                    </span>
                  ),
                },
                {
                  title: '业务范围',
                  key: 'scope',
                  ellipsis: true,
                  render: (_: unknown, row: Workorder) => row.definition.scope || '—',
                },
                {
                  title: '所属系统',
                  hidden: !canReadCatalog,
                  key: 'system',
                  width: '17%',
                  ellipsis: true,
                  render: (_: unknown, row: Workorder) =>
                    systems.find((item) => item.id === row.definition.systemId)?.name ?? '—',
                },
                {
                  title: '类型',
                  width: 88,
                  render: (_: unknown, row: Workorder) => updateLabel(row),
                },
                {
                  title: '状态',
                  key: 'state',
                  width: 106,
                  render: (_: unknown, row: Workorder) => (
                    <Tag color={orderLabels(row)[1]}>{orderLabels(row)[0]}</Tag>
                  ),
                },
                {
                  title: '更新时间',
                  dataIndex: 'updatedAt',
                  width: 180,
                  render: (value: string) => new Date(value).toLocaleString('zh-CN'),
                },
                {
                  title: <span className="table-action-heading">操作</span>,
                  className: 'table-action-cell',
                  key: 'actions',
                  width: 140,
                  fixed: 'right',
                  render: (_: unknown, row: Workorder) => (
                    <Space size={0}>
                      <Button type="link" onClick={() => setParams({ workorder: row.id })}>
                        {(orderState(row) === 'DRAFT' &&
                          !session.permissions.includes('analysis.create')) ||
                        ([
                          'UNSUBMITTED',
                          'PENDING',
                          'REJECTED',
                          'TO_PUBLISH',
                          'PUBLISHING',
                          'PUBLISH_FAILED',
                        ].includes(orderState(row)) &&
                          (!canReadCandidate || !session.permissions.includes('source.analyze')))
                          ? '查看详情'
                          : orderLabels(row)[2]}
                      </Button>
                      {session.permissions.includes('workorder.delete') &&
                        !['QUEUED', 'RUNNING', 'PENDING', 'PUBLISHING'].includes(
                          orderState(row),
                        ) && (
                          <Popover
                            trigger="click"
                            placement="bottomRight"
                            content={
                              <DeleteAction
                                allowed
                                name={row.definition.name || '未命名工单'}
                                description="删除后工单将移出列表且不能恢复；已发布知识不受影响，执行、审核和发布记录保留。"
                                onDelete={() => deleteWorkorder(row.id, row.revision)}
                                onDeleted={() => {
                                  setPage(1);
                                  setRefresh((old) => old + 1);
                                }}
                                onError={setError}
                              />
                            }
                          >
                            <Button type="link">更多</Button>
                          </Popover>
                        )}
                    </Space>
                  ),
                },
              ]}
            />
          </div>
        </>
      ) : (
        <>
          <div className="workorder-titlebar">
            {(createOpen || detail) && (
              <h1 className={`workorder-page-title${editable ? ' sr-only' : ''}`}>
                {createOpen ? '新建逆向工单' : detail!.definition.name || '未命名工单'}
              </h1>
            )}
            <Space className="workorder-title-actions" wrap>
              {!createOpen && detail?.packageId && <Tag color="blue">{updateLabel(detail)}</Tag>}
              {fixedDraft && session.permissions.includes('analysis.create') && (
                <Button type="primary" loading={busy} onClick={() => void save(true)}>
                  开始增量逆向
                </Button>
              )}
              {editable && (
                <>
                  <Button
                    icon={<SaveOutlined aria-hidden />}
                    loading={busy}
                    onClick={() => void save(false)}
                  >
                    保存草稿
                  </Button>
                  <Button
                    type="primary"
                    disabled={optionsLoading}
                    loading={busy}
                    onClick={() => void save(true)}
                  >
                    开始逆向
                  </Button>
                </>
              )}
              <Button
                icon={<ReloadOutlined />}
                aria-label="重新加载工单"
                hidden={createOpen}
                disabled={busy || hasChanges}
                onClick={() => setRefresh((old) => old + 1)}
              />
            </Space>
          </div>
          {error && (
            <OperationNotice className="form-alert" role="alert" type="error" message={error} />
          )}
          {notice && (
            <OperationNotice className="form-alert" role="status" type="success" message={notice} />
          )}
          {!createOpen && loading ? (
            <div className="page-loading">
              <Spin />
            </div>
          ) : (
            (createOpen || detail) && (
              <>
                <header className="workorder-summary">
                  <Steps
                    responsive={false}
                    size="small"
                    current={step}
                    status={
                      publicationState === 'FAILED' ||
                      (task && ['FAILED', 'EXPIRED'].includes(task.state))
                        ? 'error'
                        : 'process'
                    }
                    items={[
                      { title: '准备' },
                      { title: '执行' },
                      { title: '成果' },
                      { title: '审核' },
                      { title: '发布' },
                    ]}
                  />
                </header>
                <div className="workorder-body workorder-body-single">
                  <section
                    className={`workorder-primary${editable ? ' workorder-preparation' : ' workorder-execution'}`}
                  >
                    {fixedDraft ? (
                      <Descriptions
                        column={1}
                        items={[
                          {
                            key: 'system',
                            label: '所属系统',
                            children:
                              systems.find((item) => item.id === fixedDraft.definition.systemId)
                                ?.name || fixedDraft.definition.systemId,
                          },
                          {
                            key: 'scope',
                            label: '分析目标',
                            children: fixedDraft.definition.scope,
                          },
                          {
                            key: 'repos',
                            label: '仓库与范围',
                            children: (
                              <Space direction="vertical">
                                {fixedDraft.definition.sources?.map((row) => (
                                  <span key={row.sourceId}>
                                    {sourceNames[row.sourceId ?? '']?.name || row.alias} ·{' '}
                                    {row.branch || '默认分支'} · {row.paths?.join('、') || '全仓库'}
                                  </span>
                                ))}
                              </Space>
                            ),
                          },
                          {
                            key: 'device',
                            label: '执行设备',
                            children:
                              devices.find((item) => item.id === fixedDraft.definition.deviceId)
                                ?.name || fixedDraft.definition.deviceId,
                          },
                          {
                            key: 'agent',
                            label: '执行 CLI',
                            children:
                              fixedDraft.definition.agentId === 'claude'
                                ? 'Claude Code'
                                : fixedDraft.definition.agentId === 'codex'
                                  ? 'Codex'
                                  : fixedDraft.definition.agentId,
                          },
                        ]}
                      />
                    ) : editable ? (
                      <Form
                        form={form}
                        layout="vertical"
                        requiredMark={false}
                        disabled={busy}
                        onValuesChange={markDirty}
                      >
                        <h2>业务目标</h2>
                        <Form.Item
                          name="systemId"
                          label="所属系统"
                          rules={[{ required: true, message: '请选择所属系统' }]}
                        >
                          <Select
                            aria-label="所属系统"
                            placeholder="选择系统"
                            showSearch
                            optionFilterProp="label"
                            options={systems.map((row) => ({ value: row.id, label: row.name }))}
                            onChange={() => {
                              setSources([]);
                              setDirectorySelections({});
                              setSourcePage(1);
                              markDirty();
                            }}
                          />
                        </Form.Item>
                        <Form.Item
                          name="name"
                          label="工单名称"
                          rules={[{ required: true, whitespace: true, message: '请输入工单名称' }]}
                        >
                          <Input maxLength={120} placeholder="例如：采购订单到入库" />
                        </Form.Item>
                        <Form.Item
                          name="scope"
                          label="业务范围"
                          rules={[
                            {
                              required: true,
                              whitespace: true,
                              message: '请描述需要还原的业务流程',
                            },
                          ]}
                        >
                          <Input.TextArea
                            rows={4}
                            maxLength={2000}
                            showCount
                            placeholder="选择一个需要还原的业务流程，明确起点、终点和关注问题"
                          />
                        </Form.Item>
                        <div className="workorder-section-heading">
                          <h2>仓库与资料</h2>
                        </div>
                        <Form.Item
                          name="documentsChoice"
                          label="资料选择"
                          rules={[{ required: true, message: '请选择是否包含资料' }]}
                        >
                          <Radio.Group
                            onChange={(event) => {
                              if (event.target.value === 'NONE')
                                setSources((old) =>
                                  old.filter(
                                    (row) => sourceNames[row.sourceId ?? '']?.kind !== 'DOCUMENT',
                                  ),
                                );
                            }}
                            options={[
                              { label: '添加资料', value: 'INCLUDE' },
                              { label: '仅代码', value: 'NONE' },
                            ]}
                          />
                        </Form.Item>
                        {optionsError && (
                          <OperationNotice type="error" role="alert" message={optionsError} />
                        )}
                        <Input.Search
                          aria-label="搜索工单来源"
                          placeholder="搜索已授权仓库或资料"
                          allowClear
                          onSearch={(value) => {
                            setSourceKeyword(value);
                            setSourcePage(1);
                          }}
                        />
                        <Space>
                          <Button
                            type="link"
                            disabled={
                              !options?.items.some(
                                (item) =>
                                  item.kind === 'REPOSITORY' &&
                                  item.enabled &&
                                  item.canAnalyze &&
                                  !sources.some((row) => row.sourceId === item.id),
                              )
                            }
                            onClick={() => {
                              const rows =
                                options?.items.filter(
                                  (item) =>
                                    item.kind === 'REPOSITORY' &&
                                    item.enabled &&
                                    item.canAnalyze &&
                                    !sources.some((row) => row.sourceId === item.id),
                                ) ?? [];
                              if (rows.length + sources.length > 16) {
                                setOptionsError('每张工单最多选择 16 项，请逐项选择');
                                return;
                              }
                              setOptionsError('');
                              rows.forEach((item) => choose(item, true));
                            }}
                          >
                            选择本页仓库
                          </Button>
                          <Button
                            type="link"
                            disabled={!sources.length}
                            onClick={() => {
                              markDirty();
                              setSources([]);
                              setDirectorySelections({});
                              setOptionsError('');
                            }}
                          >
                            清空已选
                          </Button>
                        </Space>
                        {!!sources.length && (
                          <Space className="workorder-selected-sources" wrap aria-label="已选来源">
                            {sources.map((row) => (
                              <Tag
                                key={row.sourceId}
                                closable={!busy}
                                onClose={(event) => {
                                  event.preventDefault();
                                  markDirty();
                                  setSources((old) =>
                                    old.filter((item) => item.sourceId !== row.sourceId),
                                  );
                                }}
                              >
                                {sourceNames[row.sourceId ?? '']?.name ?? '来源不可读取'}
                              </Tag>
                            ))}
                          </Space>
                        )}
                        <Table<Source>
                          className="workorder-source-table"
                          rowKey="id"
                          size="small"
                          loading={optionsLoading}
                          dataSource={options?.items ?? []}
                          scroll={{ x: 760 }}
                          rowSelection={{
                            selectedRowKeys: sources.map((row) => row.sourceId ?? ''),
                            preserveSelectedRowKeys: true,
                            hideSelectAll: true,
                            onSelect: choose,
                            getCheckboxProps: (source) => ({
                              disabled:
                                !source.canAnalyze ||
                                !source.enabled ||
                                (source.kind === 'DOCUMENT' && choice !== 'INCLUDE') ||
                                (sources.length >= 16 &&
                                  !sources.some((row) => row.sourceId === source.id)),
                            }),
                          }}
                          locale={{
                            emptyText: '暂无可用来源，请联系管理员在设置的资源管理中登记或授权',
                          }}
                          pagination={{
                            current: sourcePage,
                            pageSize: 20,
                            total: options?.total ?? 0,
                            showSizeChanger: false,
                            onChange: setSourcePage,
                          }}
                          columns={[
                            { title: '来源', dataIndex: 'name', ellipsis: true },
                            {
                              title: '类型',
                              dataIndex: 'kind',
                              render: (kind: string) =>
                                kind === 'REPOSITORY' ? '代码仓库' : '资料',
                            },
                            {
                              title: '分支',
                              key: 'branch',
                              width: 180,
                              render: (_: unknown, row: Source) =>
                                row.kind === 'REPOSITORY' &&
                                sources.some((item) => item.sourceId === row.id) ? (
                                  <Input
                                    aria-label={`${row.id}分支`}
                                    value={
                                      sources.find((item) => item.sourceId === row.id)?.branch ?? ''
                                    }
                                    placeholder={row.branch || '来源默认分支'}
                                    onChange={(event) => {
                                      markDirty();
                                      setSources((old) =>
                                        old.map((item) =>
                                          item.sourceId === row.id
                                            ? { ...item, branch: event.target.value }
                                            : item,
                                        ),
                                      );
                                    }}
                                  />
                                ) : (
                                  row.branch || '—'
                                ),
                            },
                            {
                              title: '目录 / 路径范围',
                              key: 'paths',
                              width: 260,
                              render: (_: unknown, row: Source) =>
                                row.kind === 'DOCUMENT' ? (
                                  directoryControl(row)
                                ) : sources.some((item) => item.sourceId === row.id) ? (
                                  <Select
                                    mode="tags"
                                    aria-label={`${row.id}路径范围`}
                                    tokenSeparators={[',']}
                                    value={
                                      sources.find((item) => item.sourceId === row.id)?.paths ?? []
                                    }
                                    placeholder="全仓库；可填相对目录"
                                    maxCount={32}
                                    onChange={(paths) => {
                                      markDirty();
                                      setSources((old) =>
                                        old.map((item) =>
                                          item.sourceId === row.id ? { ...item, paths } : item,
                                        ),
                                      );
                                    }}
                                  />
                                ) : (
                                  '—'
                                ),
                            },
                          ]}
                        />
                        <h2 className="workorder-device-heading">执行环境</h2>
                        <div className="analysis-identity">
                          <Form.Item
                            name="deviceId"
                            label="执行设备"
                            rules={[{ required: true, message: '请选择执行设备' }]}
                          >
                            <Select
                              id="workorder-device"
                              aria-label="执行设备"
                              placeholder="选择自己的设备"
                              notFoundContent="暂无可用设备，请联系管理员在设置的设备管理中接入"
                              onChange={changeDevice}
                              options={devices.map((device) => ({
                                value: device.id,
                                label: `${device.name} · ${device.status === 'ONLINE' ? '在线' : '离线'}`,
                              }))}
                            />
                          </Form.Item>
                          <Form.Item
                            name="agentId"
                            rules={[{ required: true, message: '请选择执行 CLI' }]}
                            label={
                              <>
                                执行 CLI{' '}
                                <ContextInfo label="CLI执行说明">
                                  使用设备已有登录或模型设置，材料发送到该CLI配置的模型服务；平台不接收账号或密钥。安装发现不代表登录已验证。
                                </ContextInfo>
                              </>
                            }
                          >
                            <ExecutionAgentSelect
                              autoSelect={createOpen}
                              onDefault={(agent) => form.setFieldValue('agentId', agent)}
                              deviceId={deviceId}
                              disabled={busy}
                            />
                          </Form.Item>
                        </div>
                      </Form>
                    ) : (
                      <>
                        <div className="execution-summary-toolbar">
                          <div className="execution-current-heading">
                            <div className="execution-attempt-line">
                              {attempts.length > 1 && (
                                <Select
                                  aria-label="选择执行记录"
                                  value={displayedTask?.attemptId}
                                  className="execution-attempt-select"
                                  options={attempts.map((item) => ({
                                    value: item.attemptId,
                                    label: `第 ${item.attemptNumber} 次执行`,
                                  }))}
                                  onChange={(value) => {
                                    const next = new URLSearchParams(params);
                                    if (value === task?.attemptId) next.delete('attempt');
                                    else if (value) next.set('attempt', value);
                                    setParams(next, { replace: true });
                                  }}
                                />
                              )}
                              <span className="sr-only" role="heading" aria-level={2}>
                                {historicalAttempt ? '历史执行' : '当前执行'} · 第{' '}
                                {displayedTask?.attemptNumber} 次
                              </span>

                              {attempts.length <= 1 && (
                                <span className="execution-attempt-label">
                                  第 {displayedTask?.attemptNumber ?? 1} 次执行
                                </span>
                              )}
                              {displayedTask && (
                                <Tag
                                  color={
                                    !historicalAttempt && completed
                                      ? 'success'
                                      : !historicalAttempt && publicationPending
                                        ? 'processing'
                                        : !historicalAttempt && publicationState === 'FAILED'
                                          ? 'error'
                                          : !historicalAttempt &&
                                              summary?.reviewState === 'CONFIRMED'
                                            ? 'success'
                                            : !historicalAttempt &&
                                                summary?.reviewState === 'REJECTED'
                                              ? 'error'
                                              : displayedTask.state === 'FAILED' ||
                                                  displayedTask.state === 'EXPIRED'
                                                ? 'error'
                                                : displayedTask.state === 'RUNNING'
                                                  ? 'processing'
                                                  : 'default'
                                  }
                                >
                                  {!historicalAttempt && completed
                                    ? '已完成'
                                    : !historicalAttempt && publicationPending
                                      ? '发布中'
                                      : !historicalAttempt && publicationState === 'FAILED'
                                        ? '发布失败'
                                        : !historicalAttempt && summary
                                          ? (
                                              {
                                                UNSUBMITTED: '待提交审核',
                                                PENDING: '待审核',
                                                CONFIRMED: '审核通过',
                                                REJECTED: '已驳回',
                                              } as Record<string, string>
                                            )[summary.reviewState]
                                          : states[displayedTask.state]}
                                </Tag>
                              )}
                            </div>
                            {displayedTask && (
                              <Space size={8} className="execution-current-context">
                                <span>{displayedTask.deviceName}</span>
                                <Space size={5}>
                                  {['claude', 'codex'].includes(displayedTask.agentId) && (
                                    <img
                                      className="agent-brand"
                                      src={`/agents/${displayedTask.agentId}.svg`}
                                      alt=""
                                    />
                                  )}
                                  <span>
                                    {displayedTask.agentId === 'claude'
                                      ? 'Claude Code'
                                      : displayedTask.agentId === 'codex'
                                        ? 'Codex'
                                        : displayedTask.agentId}
                                  </span>
                                </Space>
                              </Space>
                            )}
                          </div>
                          {displayedTask && (
                            <Space className="execution-summary-actions" size="small" wrap>
                              <Button onClick={() => setExecutionDetailsOpen(true)}>
                                执行详情
                              </Button>
                              {!completed &&
                                !detail?.packageId &&
                                !publicationPending &&
                                ['FAILED', 'CANCELLED', 'EXPIRED', 'SUCCEEDED'].includes(
                                  displayedTask.state,
                                ) &&
                                session.permissions.includes('analysis.create') && (
                                  <Button loading={busy} onClick={revise}>
                                    修改配置
                                  </Button>
                                )}

                              {!historicalAttempt &&
                                ['QUEUED', 'RUNNING'].includes(displayedTask.state) &&
                                session.permissions.includes('analysis.cancel') && (
                                  <Popconfirm
                                    title="取消当前执行？"
                                    description="平台将拒绝旧结果；已发送的模型请求无法撤回。"
                                    onConfirm={() => control(false)}
                                  >
                                    <Button size="small" danger loading={busy}>
                                      取消执行
                                    </Button>
                                  </Popconfirm>
                                )}
                              {!historicalAttempt &&
                                ['FAILED', 'CANCELLED', 'EXPIRED'].includes(displayedTask.state) &&
                                session.permissions.includes('analysis.retry') && (
                                  <Button
                                    type="primary"
                                    loading={busy}
                                    onClick={() => void control(true)}
                                  >
                                    重新执行
                                  </Button>
                                )}
                            </Space>
                          )}
                        </div>
                        {displayedTask && (
                          <>
                            {['FAILED', 'EXPIRED'].includes(displayedTask.state) && (
                              <Alert
                                className="workorder-execution-failure"
                                role="alert"
                                type="error"
                                showIcon
                                message="逆向任务执行失败"
                                description={displayedTask.message}
                                action={
                                  <Button onClick={() => setExecutionDetailsOpen(true)}>
                                    查看失败详情
                                  </Button>
                                }
                              />
                            )}
                            <Drawer
                              title="执行详情"
                              open={executionDetailsOpen}
                              onClose={() => setExecutionDetailsOpen(false)}
                              width={480}
                            >
                              <Descriptions
                                className="execution-drawer-facts"
                                size="small"
                                column={1}
                                items={[
                                  {
                                    key: 'device',
                                    label: '设备',
                                    children: displayedTask.deviceName,
                                  },
                                  {
                                    key: 'cli',
                                    label: '执行 CLI',
                                    children: (
                                      <Space size={6} className="execution-cli-identity">
                                        {['claude', 'codex', 'opencode'].includes(
                                          displayedTask.agentId,
                                        ) && (
                                          <img
                                            className="agent-brand"
                                            src={`/agents/${displayedTask.agentId}.svg`}
                                            alt=""
                                          />
                                        )}
                                        <span>
                                          {displayedTask.agentId === 'claude'
                                            ? 'Claude Code'
                                            : displayedTask.agentId === 'codex'
                                              ? 'Codex'
                                              : displayedTask.agentId === 'opencode'
                                                ? 'OpenCode'
                                                : '沿用设备原配置'}
                                        </span>
                                      </Space>
                                    ),
                                  },
                                  {
                                    key: 'attempt',
                                    label: '执行次数',
                                    children: displayedTask.attemptNumber,
                                  },
                                  {
                                    key: 'scope',
                                    label: '业务范围',
                                    children: displayedTask.scope,
                                    span: 'filled',
                                  },
                                ]}
                              />
                            </Drawer>
                            <Tabs
                              className="execution-workspace-tabs"
                              destroyOnHidden
                              tabBarExtraContent={screens.md ? outcomeActions : undefined}
                              activeKey={activeView}
                              onChange={(view) => {
                                const next = new URLSearchParams(params);
                                next.set('executionView', view);
                                next.set('viewAttempt', displayedTask.attemptId);
                                setParams(next);
                              }}
                              items={[
                                {
                                  key: 'logs',
                                  label: '执行过程',
                                  children: (
                                    <Suspense
                                      fallback={<Spin size="small" aria-label="加载执行日志" />}
                                    >
                                      <ExecutionOutput
                                        key={displayedTask.attemptId}
                                        taskId={displayedTask.id}
                                        agent={displayedTask.agentId}
                                        state={displayedTask.state}
                                        end={displayedTask.updatedAt}
                                        sources={displayedTask.sources}
                                        device={
                                          session.permissions.includes('device.read')
                                            ? displayedTask.deviceId
                                            : ''
                                        }
                                        embedded
                                        attemptId={displayedTask.attemptId}
                                        running={
                                          !historicalAttempt &&
                                          ['QUEUED', 'RUNNING'].includes(displayedTask.state)
                                        }
                                      />
                                    </Suspense>
                                  ),
                                },
                                ...(!historicalAttempt && summary && report
                                  ? [
                                      {
                                        key: 'assets',
                                        label: '知识成果',
                                        children: (
                                          <>
                                            <h2
                                              className="sr-only"
                                              id="workorder-assets"
                                              tabIndex={-1}
                                            >
                                              知识成果
                                            </h2>
                                            {!screens.md && outcomeActions && (
                                              <div className="workorder-outcome-toolbar">
                                                {outcomeActions}
                                              </div>
                                            )}
                                            {summary.reviewId &&
                                              session.permissions.includes('review.read') && (
                                                <Collapse
                                                  className="workorder-review-record"
                                                  ghost
                                                  size="small"
                                                  items={[
                                                    {
                                                      key: 'review',
                                                      label: '审核记录',
                                                      children: (
                                                        <InlineReview
                                                          key={`${summary.reviewId}:${refresh}`}
                                                          reviewId={summary.reviewId}
                                                        />
                                                      ),
                                                    },
                                                  ]}
                                                />
                                              )}
                                            {detail?.packageId ? (
                                              <KnowledgeChanges
                                                key={summary.id}
                                                candidateId={summary.id}
                                              >
                                                <CandidateAssets id={summary.id} report={report} />
                                              </KnowledgeChanges>
                                            ) : (
                                              <CandidateAssets
                                                key={summary.id}
                                                id={summary.id}
                                                report={report}
                                              />
                                            )}
                                          </>
                                        ),
                                      },
                                    ]
                                  : []),
                                {
                                  key: 'configuration',
                                  label: '工单配置',
                                  children: (
                                    <>
                                      <Descriptions
                                        size="small"
                                        column={1}
                                        items={[
                                          {
                                            key: 'name',
                                            label: '工单名称',
                                            children: displayedTask.name,
                                          },
                                          {
                                            key: 'scope',
                                            label: '业务范围',
                                            children: displayedTask.scope,
                                          },
                                        ]}
                                      />
                                      <Table
                                        size="small"
                                        rowKey="sourceId"
                                        dataSource={displayedTask.sources}
                                        pagination={false}
                                        columns={[
                                          {
                                            title: '仓库与资料',
                                            dataIndex: 'alias',
                                            ellipsis: true,
                                          },
                                          {
                                            title: '分支',
                                            width: '25%',
                                            ellipsis: true,
                                            render: (_, row) => row.branch || '—',
                                          },
                                          {
                                            title: '目录范围',
                                            ellipsis: true,
                                            render: (_, row) => row.paths.join('、') || '全部目录',
                                          },
                                        ]}
                                      />
                                    </>
                                  ),
                                },
                                {
                                  key: 'history',
                                  label: '执行记录',
                                  children: (
                                    <Table<Task>
                                      size="small"
                                      rowKey="attemptId"
                                      dataSource={attempts.length ? attempts : [displayedTask]}
                                      pagination={false}
                                      columns={[
                                        {
                                          title: '执行次数',
                                          width: 96,
                                          render: (_, row) => `第 ${row.attemptNumber} 次`,
                                        },
                                        {
                                          title: '状态',
                                          width: 106,
                                          render: (_, row) => (
                                            <Tag color={lifecycle[row.state]?.[1] ?? 'default'}>
                                              {states[row.state]}
                                            </Tag>
                                          ),
                                        },
                                        {
                                          title: '更新时间',
                                          render: (_, row) =>
                                            new Date(row.updatedAt).toLocaleString('zh-CN'),
                                        },
                                        {
                                          title: '操作',
                                          width: 94,
                                          align: 'center',
                                          render: (_, row) => (
                                            <Button
                                              type="link"
                                              onClick={() => {
                                                const next = new URLSearchParams(params);
                                                if (row.attemptId === task?.attemptId)
                                                  next.delete('attempt');
                                                else next.set('attempt', row.attemptId);
                                                next.set('executionView', 'logs');
                                                next.set('viewAttempt', row.attemptId);
                                                setParams(next);
                                              }}
                                            >
                                              查看日志
                                            </Button>
                                          ),
                                        },
                                      ]}
                                    />
                                  ),
                                },
                              ]}
                            />
                          </>
                        )}
                      </>
                    )}
                  </section>
                </div>
              </>
            )
          )}
        </>
      )}
    </section>
  );
}

/** @param row 工单服务端记录 @returns 独立于任务进度的逆向方式，历史工单按全量显示。 */
function updateLabel(row: Workorder) {
  return row.updateMode === 'CHECK'
    ? '变更检查'
    : row.updateMode === 'CALIBRATE'
      ? '全量校准'
      : row.updateMode === 'UPDATE'
        ? '增量'
        : '全量';
}
