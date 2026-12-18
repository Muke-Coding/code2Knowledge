/** 仓库Excel批量新增；不接受源码、凭证或资料正文，单批原子提交、重复定义复用稳定UUID。 */
import OperationNotice from '../../shared/ui/OperationNotice';
import { useState } from 'react';
import { Button, Form, Modal, Space, Table, Tag, Upload, Typography } from 'antd';
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons';
import { downloadSourceTemplate, readSourceWorkbook } from '../../source-excel';
import { failureMessage, importSourceMetadata, type SourceInput } from '../../api';
/** 批量操作完成后刷新当前资源列表，不自动赋予分析授权。 */
interface Props {
  /** 当前系统上下文；导入行未填关联系统时使用，省略则仍要求文件明确关联。 */
  systemId?: string | undefined;
  /** 成功后刷新来源分页。 */
  onImported: () => void;
}
/** @param props 刷新回调 @returns Excel元数据上传、表格预览及明确新增，不上传原文件或读取仓库 */
export default function SourceImport(props: Props) {
  const [open, setOpen] = useState(false),
    [items, setItems] = useState<SourceInput[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState(''),
    [parsing, setParsing] = useState(false),
    [downloading, setDownloading] = useState(false),
    [fileName, setFileName] = useState('');
  /** @param file 用户选择的xlsx文件，最多1MiB @returns 阻止自动上传，仅在浏览器解析白名单元数据 */
  async function select(file: File): Promise<false> {
    setItems([]);
    setError('');
    setResult('');
    setFileName('');
    setParsing(true);
    try {
      if (!file.name.toLowerCase().endsWith('.xlsx'))
        throw new Error('请选择.xlsx格式的Excel文件。');
      if (file.size > 1048576) throw new Error('文件不能超过1MiB。');
      setItems(await readSourceWorkbook(file, props.systemId));
      setFileName(file.name);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '文件解析失败，请重新选择。');
    } finally {
      setParsing(false);
    }
    return false;
  }
  /** @returns 下载空白Excel模板；失败保留已选择的待新增数据 */
  async function download(): Promise<void> {
    setDownloading(true);
    setError('');
    try {
      await downloadSourceTemplate();
    } catch {
      setError('模板下载失败，请重试。');
    } finally {
      setDownloading(false);
    }
  }
  /** @returns 整批新增；冲突失败保留待导入定义，服务端不部分成功 */
  async function submit(): Promise<void> {
    if (!items.length || busy) return;
    setBusy(true);
    setError('');
    try {
      const value = await importSourceMetadata(items);
      setResult(`新增 ${value.createdCount} 条，复用 ${value.reusedCount} 条`);
      setItems([]);
      props.onImported();
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        icon={<UploadOutlined aria-hidden />}
        onClick={() => {
          setOpen(true);
          setError('');
          setItems([]);
          setResult('');
          setFileName('');
        }}
      >
        批量新增
      </Button>
      <Modal
        title="批量新增仓库"
        open={open}
        width={920}
        closable={!busy && !parsing}
        maskClosable={false}
        onCancel={() => {
          if (!busy && !parsing) setOpen(false);
        }}
        footer={
          <Space>
            <Button disabled={busy || parsing} onClick={() => setOpen(false)}>
              关闭
            </Button>
            <Button
              type="primary"
              aria-label={items.length ? `新增 ${items.length} 条` : '新增'}
              disabled={!items.length || parsing || busy}
              loading={busy}
              onClick={() => void submit()}
            >
              新增{items.length ? ` ${items.length} 条` : ''}
            </Button>
          </Space>
        }
      >
        {error && (
          <OperationNotice className="form-alert" role="alert" type="error" message={error} />
        )}
        {result && (
          <OperationNotice className="form-alert" role="status" type="success" message={result} />
        )}
        <Form layout="vertical">
          <Form.Item label="Excel文件">
            <Space wrap>
              <Button
                icon={<DownloadOutlined aria-hidden />}
                loading={downloading}
                disabled={busy || parsing}
                onClick={() => void download()}
              >
                下载模板
              </Button>
              <Upload
                accept=".xlsx"
                maxCount={1}
                beforeUpload={select}
                showUploadList={false}
                disabled={busy || parsing}
              >
                <Button
                  icon={<UploadOutlined aria-hidden />}
                  loading={parsing}
                  disabled={busy || parsing}
                >
                  上传Excel
                </Button>
              </Upload>
            </Space>
          </Form.Item>
        </Form>
        {items.length > 0 && (
          <>
            <Typography.Paragraph ellipsis={{ tooltip: fileName }}>
              {fileName} · {items.length} 条待新增
            </Typography.Paragraph>
            <Table<SourceInput>
              size="small"
              rowKey={(row) => `${row.kind}|${row.locator}`}
              dataSource={items}
              scroll={{ x: 820, y: 280 }}
              pagination={{ pageSize: 5, showSizeChanger: false, hideOnSinglePage: true }}
              columns={[
                { title: '仓库名称', dataIndex: 'name', width: 140, ellipsis: true },
                {
                  title: '类型',
                  dataIndex: 'kind',
                  width: 110,
                  render: (kind: string) => (kind === 'REPOSITORY' ? '代码仓库' : '运行时资料'),
                },
                { title: '地址或路径', dataIndex: 'locator', width: 220, ellipsis: true },
                { title: '分支', dataIndex: 'branch', width: 90, ellipsis: true },
                {
                  title: '关联系统',
                  dataIndex: 'systemIds',
                  width: 180,
                  ellipsis: true,
                  render: (ids: string[]) =>
                    ids.map((id) => (id === props.systemId ? '当前系统' : id)).join('、'),
                },
                {
                  title: '状态',
                  dataIndex: 'enabled',
                  width: 80,
                  render: (enabled: boolean) => (
                    <Tag color={enabled ? 'success' : 'default'}>{enabled ? '启用' : '停用'}</Tag>
                  ),
                },
              ]}
            />
          </>
        )}
      </Modal>
    </>
  );
}
