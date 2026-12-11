import { useEffect, useState } from 'react';
import { Cpu, RefreshCw, CheckCircle2, AlertTriangle, Zap, MonitorPlay } from 'lucide-react';
import { api } from '../api.js';
import { Field, Spinner } from './ui.jsx';

/** Definições → Conversão para MP4 (ffmpeg): listas + estado da aceleração por hardware */
export default function FfmpegSettings({ s, set, Toggle }) {
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(false);
  const load = (refresh) => {
    setLoading(true);
    api(`/admin/ffmpeg${refresh ? '?refresh=1' : ''}`).then(setInfo).catch((e) => setInfo({ error: e.message })).finally(() => setLoading(false));
  };
  useEffect(() => { load(false); }, []);

  const o = info?.options || {};
  const hw = info?.hardware;
  const sel = (k, label, hint, opts = o[k]) => (
    <Field label={label} hint={hint}>
      <select className="input" value={String(s[k] ?? '')} onChange={(e) => set(k, e.target.value)}>
        {(opts || [[s[k], s[k]]]).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </Field>
  );
  const usingGpu = info?.backend && info.backend !== 'cpu';
  const nvidiaOpts = hw?.nvidia?.gpus?.length ? hw.nvidia.gpus.map((g) => [g.index, `GPU ${g.index} — ${g.name}`]) : [['0', 'GPU 0']];
  const vaapiOpts = hw?.intel?.devices?.length ? hw.intel.devices.map((d) => [d, d]) : [[s.ffmpeg_vaapi_device || '/dev/dri/renderD128', s.ffmpeg_vaapi_device || '/dev/dri/renderD128']];

  return (
    <section className="card pad span-2">
      <div className="card-head">
        <h3><MonitorPlay size={17} />Conversão para MP4 (ffmpeg)</h3>
        <button className="btn btn-sm btn-ghost" onClick={() => load(true)} disabled={loading}>{loading ? <Spinner size={14} /> : <RefreshCw size={14} />}Detetar de novo</button>
      </div>
      <p className="small muted">As conversões nunca começam sozinhas: entram na fila quando as pedes (Biblioteca, ou o switch ao importar/enviar). Ficheiros que o browser já toca (H.264/HEVC/VP9/AV1 8-bit) só mudam de contentor para MP4, sem perder qualidade — a menos que escolhas recodificar sempre.</p>

      <div className="hw-cards">
        <HwCard icon={Zap} title="NVIDIA (NVENC)" st={hw?.nvidia} extra={hw?.nvidia?.gpus?.map((g) => `${g.name} · ${g.memory} · driver ${g.driver}`).join(' · ')} loading={!info} />
        <HwCard icon={Cpu} title="Intel / AMD (VAAPI)" st={hw?.intel} extra={hw?.intel?.device} loading={!info} />
        <div className={`hw-card ${usingGpu ? 'on' : ''}`}>
          <div className="hw-title"><Cpu size={15} />Em uso agora</div>
          <div className="hw-state">{!info ? <Spinner size={14} /> : info.error ? <span className="err">{info.error}</span> : <b>{{ nvidia: 'NVIDIA', intel: 'Intel / AMD', cpu: 'CPU' }[info.backend]}</b>}</div>
          <div className="small muted">{hw?.ffmpeg ? `ffmpeg ${hw.ffmpeg}` : hw?.error || ''}</div>
        </div>
      </div>

      <div className="form-grid cols-4 mt">
        {sel('ffmpeg_concurrency', 'Conversões em simultâneo', 'As outras esperam na fila. Mais de 1 só compensa com GPU ou muitos núcleos.', [['1', '1 de cada vez'], ['2', '2 ao mesmo tempo'], ['3', '3 ao mesmo tempo'], ['4', '4 ao mesmo tempo'], ['6', '6 ao mesmo tempo'], ['8', '8 ao mesmo tempo']])}
        {sel('ffmpeg_hw', 'Aceleração por hardware', 'Automático testa a NVIDIA, depois a Intel/AMD, senão usa o CPU.')}
        {s.ffmpeg_hw === 'nvidia' || (s.ffmpeg_hw === 'auto' && hw?.nvidia?.available) ? sel('ffmpeg_gpu', 'GPU NVIDIA', 'Qual placa usar', nvidiaOpts) : null}
        {s.ffmpeg_hw === 'intel' || (s.ffmpeg_hw === 'auto' && !hw?.nvidia?.available && hw?.intel?.available) ? sel('ffmpeg_vaapi_device', 'Dispositivo VAAPI', 'Normalmente /dev/dri/renderD128', vaapiOpts) : null}
        {sel('ffmpeg_video_codec', 'Codec de vídeo', 'Quando é preciso recodificar')}
        {sel('ffmpeg_video_mode', 'Vídeo', 'Copiar é instantâneo e sem perda')}
        {sel('ffmpeg_preset', 'Velocidade (preset)', 'Na NVIDIA corresponde a p1…p7')}
        {sel('ffmpeg_crf', 'Qualidade (CRF / CQ)', 'Menor = melhor e maior')}
        {sel('ffmpeg_max_height', 'Resolução máxima', 'Reduz vídeos maiores do que isto')}
        {sel('ffmpeg_tune', 'Afinação (só CPU H.264)', 'Ajusta ao tipo de imagem')}
        {sel('ffmpeg_audio_lang', 'Faixa de áudio preferida', 'Fica em 1.º no MP4 (é a que toca)')}
        {sel('ffmpeg_audio_tracks', 'Faixas de áudio a guardar', 'Todas = dá para trocar a língua depois (ocupa mais)')}
        {sel('ffmpeg_audio_mode', 'Áudio', 'O browser precisa de AAC')}
        {sel('ffmpeg_audio_bitrate', 'Bitrate do áudio', 'Quando converte para AAC')}
        {sel('ffmpeg_audio_channels', 'Canais de áudio', 'Estéreo é o mais compatível')}
        {sel('ffmpeg_threads', 'Threads do CPU', 'Automático usa todos os núcleos')}
      </div>
      <Toggle checked={s.ffmpeg_hw_decode} onChange={(v) => set('ffmpeg_hw_decode', v)} title="Descodificar também na NVIDIA (NVDEC)" desc="Mais rápido; desliga se algum vídeo der erro na conversão." />
      <Toggle checked={s.ffmpeg_hw_fallback} onChange={(v) => set('ffmpeg_hw_fallback', v)} title="Se a gráfica falhar, converter no CPU" desc="O ficheiro é convertido na mesma, só mais devagar." />
      <Toggle checked={s.ffmpeg_local_work} onChange={(v) => set('ffmpeg_local_work', v)} title="Converter no disco local do servidor" desc="Copia o original para uma pasta temporária local, converte aí e só no fim copia o MP4 para a biblioteca. Recomendado se os discos estiverem montados por rede/SSH (evita falhas e pausas a meio)." />
      <Toggle checked={s.ffmpeg_low_priority} onChange={(v) => set('ffmpeg_low_priority', v)} title="Prioridade baixa (não deixar o servidor lento)" desc="O ffmpeg corre com prioridade baixa: o site, os streams e o resto do servidor passam à frente. A conversão demora um pouco mais quando o servidor está ocupado." />
      <Toggle checked={s.ffmpeg_extract_subs} onChange={(v) => set('ffmpeg_extract_subs', v)} title="Aproveitar legendas embutidas" desc="Legendas de texto dentro do .mkv são guardadas como legenda do título." />
    </section>
  );
}

function HwCard({ icon: Icon, title, st, extra, loading }) {
  return (
    <div className={`hw-card ${st?.available ? 'on' : ''}`}>
      <div className="hw-title"><Icon size={15} />{title}</div>
      <div className="hw-state">
        {loading ? <Spinner size={14} /> : st?.available
          ? <span className="ok"><CheckCircle2 size={14} />Disponível</span>
          : <span className="muted"><AlertTriangle size={14} />Indisponível</span>}
      </div>
      <div className="small muted hw-detail" title={st?.error || extra || ''}>{st?.available ? extra : st?.error}</div>
    </div>
  );
}
