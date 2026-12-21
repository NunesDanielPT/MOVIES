// entrada do piloto: o Ant Design (tema + página) num pedaço à parte, carregado só aqui
import { AntdProvider } from '../antd.jsx';
import Users from './Users.jsx';

export default function UsersAntd() {
  return <AntdProvider><Users /></AntdProvider>;
}
