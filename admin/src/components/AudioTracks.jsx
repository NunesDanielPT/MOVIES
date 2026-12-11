/**
 * Faixas de áudio de um título: ver que línguas tem, ouvir 20 s de cada,
 * e escolher a que toca (fica em 1.º no ficheiro). Num episódio dá para aplicar à temporada/série.
 */
import { useEffect, useRef, useState } from 'react';
import { AudioLines, Play, Square, Check, AlertTriangle } from 'lucide-react';
import { api, API_BASE as BASE, auth } from '../api.js';
import { Modal, Spinner, useToast } from './ui.jsx';

const chLabel = (c) => (c === 1 ? 'mono' : c === 2 ? 'estéreo' : c === 6 ? '5.1' : c === 8 ? '7.1' : c ? `${c} canais` : '');

export default function AudioTracks({ media, onClose, onQueued }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState(null);
  const [keep, setKeep] = useState(true);
  const [scope, setScope] = useState('episode');
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(null);
  const audio = useRef();
  const isSeries = media.type === 'series';

  useEffect(() => {
    api(`/admin/media/${media.id}/audio`)
      .then((d) => { setData(d); setPick(d.tracks.find((t) => t.n === 1)?.index ?? null); })
      .catch((e) => setErr(e.message));
    return () => audio.current?.pause();
  }, [media.id]);

  const listen = (t) => {
    const a = audio.current;
    if (playing === t.index) { a.pause(); setPlaying(null); return; }
    const at = Math.round((data?.duration || 600) * 0.3); // a meio do episódio há sempre diálogo
    a.src = `${BASE}/admin/media/${media.id}/audio/${t.index}/preview.mp3?at=${at}&t=${encodeURIComponent(auth.token || '')}`;
    a.play().catch(() => {});
    setPlaying(t.index);
  };

  const chosen = data?.tracks.find((t) => t.index === pick);
  const nothing = chosen && chosen.n === 1 && keep && scope === 'episode';

  async function apply() {
    setBusy(true);
    try {
      const r = await api(`/admin/media/${media.id}/audio`, { method: 'POST', body: { index: pick, keepOthers: keep, scope } });
      toast(`${r.queued} ficheiro(s) na fila das conversões${r.skipped.length ? ` · ${r.skipped.length} sem mudanças` : ''}`);
      if (r.skipped.length) toast(r.skipped.slice(0, 6).join(' · ') + (r.skipped.length > 6 ? ' …' : ''), 'info');
      onQueued?.();
      onClose();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Faixas de áudio — ${media.name}${isSeries ? ` T${media.season}:E${media.episode}` : ''}`}
      subtitle="O site e as apps tocam a 1.ª faixa. Escolhe a que queres e ela passa para 1.º lugar (o vídeo não é convertido)."
      footer={data && data.tracks.length > 0 && (
        <>
          <button className="btn btn-ghost" onClick={onClose}>Fechar</button>
          <button className="btn btn-primary" onClick={apply} disabled={busy || pick == null || nothing}>
            {busy ? <Spinner /> : <Check size={15} />}Aplicar
          </button>
        </>
      )}
    >
      <audio ref={audio} onEnded={() => setPlaying(null)} hidden />
      {err && <div className="alert alert-error">{err}</div>}
      {!data && !err && <div className="loading-block"><Spinner size={20} /></div>}
      {data && data.tracks.length === 0 && <div className="alert alert-warn"><AlertTriangle size={15} />Este ficheiro não tem áudio.</div>}
      {data && data.tracks.length === 1 && (
        <div className="alert alert-warn">
          <AlertTriangle size={15} />
          <span>Este ficheiro só tem <b>uma</b> faixa de áudio. Se o original tinha mais (ex.: “ENG.ITA” no nome), a conversão para MP4 ficou só com uma — volta a descarregar e, antes, em <b>Definições → Conversões</b> escolhe “Faixas de áudio a guardar: Todas” ou a língua preferida.</span>
        </div>
      )}
      {data && data.tracks.length > 0 && (
        <>
          <div className="audio-tracks">
            {data.tracks.map((t) => (
              <label key={t.index} className={`audio-track ${pick === t.index ? 'on' : ''}`}>
                <input type="radio" name="track" checked={pick === t.index} onChange={() => setPick(t.index)} />
                <div className="grow">
                  <div className="audio-track-name">
                    <b>{t.languageName || (t.language && t.language !== 'und' ? t.language : `Faixa ${t.n}`)}</b>
                    {t.n === 1 && <span className="tag tag-accent">toca agora</span>}
                  </div>
                  <div className="small muted mono">
                    {[t.codec?.toUpperCase(), chLabel(t.channels), t.bitrate ? `${Math.round(t.bitrate / 1000)} kb/s` : null, t.title].filter(Boolean).join(' · ')}
                    {t.codec !== 'aac' && <span className="warn"> · converte para AAC</span>}
                  </div>
                </div>
                <button type="button" className="btn btn-sm btn-ghost" onClick={(e) => { e.preventDefault(); listen(t); }} title="Ouvir 20 s">
                  {playing === t.index ? <Square size={13} /> : <Play size={13} />}{playing === t.index ? 'Parar' : 'Ouvir'}
                </button>
              </label>
            ))}
          </div>

          <div className="audio-opts">
            {data.tracks.length > 1 && (
              <label className="check">
                <input type="checkbox" checked={!keep} onChange={(e) => setKeep(!e.target.checked)} />
                Apagar as outras faixas (poupa espaço, mas deixa de dar para trocar)
              </label>
            )}
            {isSeries && (
              <div className="row-actions">
                <span className="small muted">Aplicar a</span>
                <select className="input input-sm" value={scope} onChange={(e) => setScope(e.target.value)}>
                  <option value="episode">Este episódio</option>
                  <option value="season">Temporada {media.season} (a mesma língua em cada episódio)</option>
                  <option value="series">Série toda (a mesma língua em cada episódio)</option>
                </select>
              </div>
            )}
            <p className="small muted"><AudioLines size={13} /> O ficheiro é reescrito ao lado (precisa de espaço livre igual ao tamanho dele) e só é trocado no fim. Aparece em Tarefas.</p>
          </div>
        </>
      )}
    </Modal>
  );
}
