import { useState } from 'react';
import { LogIn, User, Lock } from 'lucide-react';
import { Alert, Button, Card, Checkbox, Form, Input, Typography } from 'antd';
import BrandMark from '../components/BrandMark.jsx';
import { api, auth, deviceInfo } from '../api.js';
import { useSite } from '../App.jsx';

/** Entrada no painel (Ant Design). O cartão fica centrado em qualquer largura (flex, não grelha). */
export default function Login({ onLogin }) {
  const { siteName } = useSite();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [form] = Form.useForm();
  const username = Form.useWatch('username', form);
  const password = Form.useWatch('password', form);

  async function submit({ username: u, password: p, remember }) {
    setLoading(true);
    setError('');
    try {
      const { token, user } = await api('/auth/login', { method: 'POST', body: { username: u, password: p, remember, device: deviceInfo() } });
      if (user.role !== 'admin') throw new Error('Esta conta não tem acesso de administrador');
      auth.set(token, remember);
      onLogin(user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login">
      <div className="login-glow" />
      <Card className="login-card" variant="borderless">
        <div className="brand brand-lg">
          <BrandMark />
          <span className="brand-name">{siteName}</span>
        </div>
        <Typography.Paragraph type="secondary" className="login-sub">Painel de administração</Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false} initialValues={{ remember: true }} onFinish={submit} onValuesChange={() => error && setError('')}>
          <Form.Item label="Utilizador" name="username">
            <Input size="large" prefix={<User size={15} />} autoFocus autoComplete="username" />
          </Form.Item>
          <Form.Item label="Palavra-passe" name="password">
            <Input.Password size="large" prefix={<Lock size={15} />} autoComplete="current-password" />
          </Form.Item>
          <Form.Item name="remember" valuePropName="checked">
            <Checkbox>Lembrar sessão</Checkbox>
          </Form.Item>
          {error && <Alert type="error" showIcon title={error} className="login-error" />}
          <Button type="primary" htmlType="submit" size="large" block loading={loading} disabled={!username || !password} icon={<LogIn size={16} />}>
            Entrar
          </Button>
        </Form>
      </Card>
    </div>
  );
}
