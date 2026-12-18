/** 登录方式切换时清空凭证，身份由服务端校验。 */
import OperationNotice from '../../shared/ui/OperationNotice';
import { useState } from 'react';
import { Button, Form, Input, Segmented } from 'antd';
import {
  DeploymentUnitOutlined,
  ArrowRightOutlined,
  UserOutlined,
  LockOutlined,
  ApartmentOutlined,
} from '@ant-design/icons';
import type { Session } from '@c2k/contracts';
import { login, failureMessage } from '../../api';
import type { LoginValues } from '../../api';
/** 登录成功回调契约；身份来自服务端会话，不信任表单角色。 */
interface Props {
  /** 有效会话建立后切换受保护界面。 */
  onLogin: (session: Session) => void;
}
/**
 * 渲染登录任务，失败保留登录名并清除密码。
 * @param props 登录完成回调，不为空。
 * @returns 登录表单，不为空。
 */
export default function LoginPage(props: Props) {
  const [method, setMethod] = useState<'local' | 'ldap'>('local');
  const ldap = method === 'ldap';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form] = Form.useForm<LoginValues>();
  /**
   * 提交本次凭证，不在浏览器持久化密码。
   * @param values 已通过表单必填校验的登录名和密码，不为空。
   * @returns 登录处理完成，无业务返回。
   */
  async function submit(values: LoginValues): Promise<void> {
    setBusy(true);
    setError('');
    try {
      props.onLogin(await login(values.username, values.password, method));
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      form.setFieldValue('password', '');
      setBusy(false);
    }
  }
  return (
    <div className="login-layout">
      <aside className="login-brand">
        <div className="wordmark">
          <DeploymentUnitOutlined aria-hidden />
          Code2Knowledge
        </div>
        <div className="brand-structure" aria-hidden>
          <span />
          <span />
          <span />
        </div>
        <div className="brand-caption">代码与业务知识</div>
      </aside>
      <main className="login-main">
        <div className="login-form">
          <h1>登录</h1>
          <Segmented<'local' | 'ldap'>
            block
            size="large"
            aria-label="登录方式"
            disabled={busy}
            value={method}
            options={[
              { value: 'local', label: '本地账号', icon: <UserOutlined aria-hidden /> },
              { value: 'ldap', label: 'LDAP 登录', icon: <ApartmentOutlined aria-hidden /> },
            ]}
            onChange={(next) => {
              form.resetFields();
              setError('');
              setMethod(next);
            }}
          />
          {error && (
            <OperationNotice
              role="alert"
              type="error"
              showIcon
              message={error}
              className="form-alert"
            />
          )}
          <Form
            form={form}
            layout="vertical"
            onFinish={submit}
            requiredMark={false}
            disabled={busy}
          >
            <Form.Item
              name="username"
              label={ldap ? '企业工号' : '登录名'}
              rules={
                ldap
                  ? [
                      { required: true, message: '请输入企业工号' },
                      { pattern: /^[0-9]{3,32}$/, message: '请输入 3 至 32 位数字工号' },
                    ]
                  : [{ required: true, whitespace: true, message: '请输入登录名' }]
              }
            >
              <Input
                placeholder={ldap ? '请输入企业工号' : '请输入登录名'}
                inputMode={ldap ? 'numeric' : 'text'}
                prefix={<UserOutlined aria-hidden />}
                autoComplete="username"
                autoFocus
                maxLength={ldap ? 32 : 64}
              />
            </Form.Item>
            <Form.Item
              name="password"
              label="密码"
              rules={[{ required: true, message: '请输入密码' }]}
            >
              <Input.Password
                key={method}
                prefix={<LockOutlined aria-hidden />}
                placeholder={ldap ? '请输入企业密码' : '请输入密码'}
                autoComplete="current-password"
              />
            </Form.Item>
            <Button
              type="primary"
              htmlType="submit"
              loading={busy}
              block
              icon={<ArrowRightOutlined aria-hidden />}
              iconPosition="end"
            >
              登录
            </Button>
          </Form>
        </div>
      </main>
    </div>
  );
}
