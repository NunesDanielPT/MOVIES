import { useNavigate, useParams } from 'react-router-dom';
import SeriesEditor from './SeriesEditor.jsx';
import { useBack } from './TitleEdit.jsx';

/** /biblioteca/serie/<nome da série> (ou rs.<servidor>.<nome> para séries da rede) */
export default function SeriesEdit() {
  const name = useParams()['*'];
  const navigate = useNavigate();
  const back = useBack('/biblioteca?tab=series');
  return (
    <SeriesEditor
      key={name}
      name={name}
      onClose={back}
      onChanged={(n) => {
        if (n === null) back(); // série apagada
        else if (n) navigate(`/biblioteca/serie/${encodeURIComponent(n)}`, { replace: true }); // mudou de nome
      }}
      onEditEpisode={(id) => navigate(`/biblioteca/editar/${id}`)}
    />
  );
}
