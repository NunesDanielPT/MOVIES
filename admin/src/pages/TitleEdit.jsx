import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import MediaEditor from './MediaEditor.jsx';

/** volta para onde se veio (lista com os filtros, ou a série); aberto por link direto → Biblioteca */
export function useBack(fallback = '/biblioteca') {
  const navigate = useNavigate();
  const location = useLocation();
  return () => (location.key !== 'default' ? navigate(-1) : navigate(fallback));
}

/** /biblioteca/editar/:id (filme ou episódio) e /biblioteca/novo?tipo=movies|series */
export default function TitleEdit() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const back = useBack();
  return (
    <MediaEditor
      key={id || 'new'}
      id={id || null}
      defaultType={params.get('tipo') === 'series' ? 'series' : 'movies'}
      onClose={back}
      // título criado mas o vídeo falhou → passa a editar esse título (para tentar de novo)
      onSaved={(newId) => (typeof newId === 'string' ? navigate(`/biblioteca/editar/${newId}`, { replace: true }) : back())}
    />
  );
}
