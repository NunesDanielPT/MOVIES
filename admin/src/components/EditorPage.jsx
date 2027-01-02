import { ArrowLeft } from 'lucide-react';
import { Button, Card } from 'antd';

/**
 * Página de edição (filme, episódio, série): cabeçalho com "Voltar", conteúdo e barra de ações
 * fixa em baixo. Substitui as janelas, para os editores próprios (legendas, intro e créditos)
 * abrirem sempre por cima.
 */
export default function EditorPage({ title, sub, onBack, backLabel = 'Voltar', footer, children }) {
  return (
    <div className="page editor-page">
      <div className="editor-page-head">
        <Button onClick={onBack} icon={<ArrowLeft size={16} />}>{backLabel}</Button>
        <div className="editor-page-title">
          <h1>{title}</h1>
          {sub && <p className="muted small">{sub}</p>}
        </div>
      </div>
      <Card className="editor-page-body">
        {children}
        {footer && <div className="editor-page-bar">{footer}</div>}
      </Card>
    </div>
  );
}
