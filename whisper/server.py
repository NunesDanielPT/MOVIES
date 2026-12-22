"""
MOVIESFLIX — serviço Whisper (faster-whisper): transforma o som de um filme em texto com tempos.

Usado pela API (movies-api) para:
  - saber exatamente quando há fala (acertar legendas difíceis: música alta, ação, pouco diálogo)
  - gerar uma legenda quando não há nenhuma (na língua falada, traduzida para inglês ou para português)

  GET  /health                 → { ok, device, compute_type, model, loaded, busy, note }
  POST /transcribe?task=transcribe|translate&language=en&model=small
       corpo: o som (qualquer formato que o ffmpeg/PyAV leia; a API manda Ogg/Opus 16 kHz mono)
       resposta: NDJSON, uma linha por evento, à medida que vai reconhecendo
         {"type":"start"}                                         (logo, antes de carregar o modelo)
         {"type":"info","language":"en","probability":0.98,"duration":5423.1}
         {"type":"seg","s":12.3,"e":15.8,"text":"…","words":[[12.3,12.6],…]}
         {"type":"done","segments":812}   ou   {"type":"error","error":"…"}
  POST /translate              corpo JSON {"lines": ["…", …], "from": "fr", "to": "pt"} → {"lines": ["…", …]}
       → português de Portugal, no processador, com modelos OPUS-MT (CTranslate2) que vêm na imagem, em /opt/mt:
         inglês → português: tc-big-en-pt; outra língua → inglês (tc-bible-big-mul-…, centenas de línguas) → português.
       422 {"error":"unsupported"} quando o modelo não conhece a língua (a API pede então o inglês ao Whisper)

Variáveis: WHISPER_MODEL (small), WHISPER_DEVICE (auto|cuda|cpu), WHISPER_COMPUTE_TYPE (auto),
           WHISPER_MODELS_DIR (/models), WHISPER_IDLE_UNLOAD (300 s; liberta a memória da gráfica), PORT (9000),
           MT_DIR (/opt/mt — modelos de tradução: en-pt e mul-en)
Um pedido de cada vez (a gráfica só tem 4 GB numa GTX 1650); os outros esperam pela vez.
"""
import json
import os
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

MODELS = ("tiny", "base", "small", "medium", "large-v3", "large-v3-turbo", "turbo", "distil-large-v3")
DEFAULT_MODEL = os.environ.get("WHISPER_MODEL", "small")
DEVICE = os.environ.get("WHISPER_DEVICE", "auto")
COMPUTE = os.environ.get("WHISPER_COMPUTE_TYPE", "auto")
MODELS_DIR = os.environ.get("WHISPER_MODELS_DIR", "/models")
IDLE_UNLOAD = float(os.environ.get("WHISPER_IDLE_UNLOAD", "300"))
MAX_BODY = 2 * 1024 ** 3  # 2 GB de som chega para qualquer filme
MT_DIR = os.environ.get("MT_DIR", "/opt/mt")
# modelo → (pasta, marcador da língua de chegada). >>por<< = português europeu (>>pob<< seria o do Brasil).
# O multilíngue também sabe português, mas sai com muito português do Brasil: por isso passa-se pelo inglês.
MT_MODELS = {"en-pt": ("en-pt", ">>por<<"), "mul-en": ("mul-en", ">>eng<<")}

state = {"model": None, "name": None, "device": None, "compute": None, "note": "", "busy": False, "last": 0.0}
lock = threading.Lock()  # um reconhecimento de cada vez
mt = {"models": {}, "last": 0.0}
mt_lock = threading.Lock()  # uma tradução de cada vez (é rápida: ~1 min por filme no processador)


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, file=sys.stderr, flush=True)


def cuda_count():
    try:
        import ctranslate2
        return ctranslate2.get_cuda_device_count()
    except Exception:
        return 0


def pick_device():
    if DEVICE in ("cuda", "cpu"):
        return DEVICE
    return "cuda" if cuda_count() > 0 else "cpu"


def pick_compute(device):
    if COMPUTE != "auto":
        return COMPUTE
    # GTX 1650 (Turing, 7.5): int8 + float16 cabe nos 4 GB e é rápido; no processador, int8
    return "int8_float16" if device == "cuda" else "int8"


def get_model(name):
    """carrega (e descarrega na 1.ª vez para /models) o modelo pedido; muda de modelo se for outro"""
    from faster_whisper import WhisperModel
    if state["model"] is not None and state["name"] == name:
        return state["model"]
    unload()
    device = pick_device()
    compute = pick_compute(device)
    note = ""
    try:
        model = WhisperModel(name, device=device, compute_type=compute, download_root=MODELS_DIR)
    except Exception as e:
        if device != "cuda":
            raise
        # sem memória na gráfica / driver em falta → segue no processador (mais lento) e diz porquê
        log("gráfica falhou, a usar o processador:", e)
        note = f"a gráfica falhou ({str(e)[:160]}); a usar o processador"
        device, compute = "cpu", pick_compute("cpu")
        model = WhisperModel(name, device=device, compute_type=compute, download_root=MODELS_DIR)
    state.update(model=model, name=name, device=device, compute=compute, note=note)
    log(f"modelo {name} carregado ({device}, {compute})")
    return model


def unload():
    if state["model"] is not None:
        log(f"a libertar o modelo {state['name']}")
    state.update(model=None, name=None)
    try:
        import gc
        gc.collect()
    except Exception:
        pass


def idle_watch():
    while True:
        time.sleep(30)
        if IDLE_UNLOAD > 0 and mt["models"] and time.time() - mt["last"] > IDLE_UNLOAD:
            with mt_lock:
                mt["models"].clear()
        if IDLE_UNLOAD > 0 and state["model"] is not None and not state["busy"] and time.time() - state["last"] > IDLE_UNLOAD:
            with lock:
                if not state["busy"]:
                    unload()


def mt_has(name):
    return os.path.isfile(os.path.join(MT_DIR, MT_MODELS[name][0], "model.bin"))


def mt_available():
    """línguas de chegada possíveis ("pt") e de partida ("en" ou "any")"""
    if not mt_has("en-pt"):
        return {"to": [], "from": []}
    return {"to": ["pt"], "from": ["any"] if mt_has("mul-en") else ["en"]}


def get_translator(name):
    """(tradutor, tokenizador de partida, tokenizador de chegada, marcador) — carregado na 1.ª vez"""
    if name in mt["models"]:
        return mt["models"][name]
    import ctranslate2
    import sentencepiece as spm
    folder, tag = MT_MODELS[name]
    d = os.path.join(MT_DIR, folder)
    threads = max(1, min(8, (os.cpu_count() or 2) // 2))
    tr = ctranslate2.Translator(d, device="cpu", compute_type="int8", inter_threads=1, intra_threads=threads)
    item = (tr, spm.SentencePieceProcessor(model_file=os.path.join(d, "source.spm")),
            spm.SentencePieceProcessor(model_file=os.path.join(d, "target.spm")), tag)
    mt["models"][name] = item
    log(f"tradutor {folder} carregado (processador, {threads} threads)")
    return item


def run_model(name, lines):
    tr, sp_src, sp_tgt, tag = get_translator(name)
    out = [""] * len(lines)
    todo = [(i, l.strip()) for i, l in enumerate(lines) if l and l.strip()]
    for k in range(0, len(todo), 32):  # lotes de 32 frases
        part = todo[k:k + 32]
        # Marian: marcador da língua + texto + </s> (sem o </s> alguns modelos ficam em ciclo)
        toks = [[tag] + sp_src.encode(l, out_type=str)[:400] + ["</s>"] for _, l in part]
        res = tr.translate_batch(toks, beam_size=4, max_decoding_length=256, no_repeat_ngram_size=3)
        for (i, _), r in zip(part, res):
            out[i] = sp_tgt.decode(r.hypotheses[0]).strip()
    return out


def looks_untranslated(src, en):
    """o modelo não conhece a língua: devolve "⁇" ou o texto quase igual ao original"""
    bad = 0
    for a, b in zip(src, en):
        if not a.strip():
            continue
        if "\u2047" in b or not b.strip():
            bad += 1
            continue
        non_latin = sum(1 for ch in b if ch.isalpha() and ord(ch) > 0x24F)
        letters = sum(1 for ch in b if ch.isalpha()) or 1
        if non_latin / letters > 0.3:
            bad += 1
    total = sum(1 for a in src if a.strip()) or 1
    return bad / total > 0.2


def translate_lines(lines, to, src="en"):
    """→ português de Portugal. Outra língua passa primeiro para inglês. None = língua desconhecida do modelo"""
    if src and src != "en":
        en = run_model("mul-en", lines)
        if looks_untranslated(lines, en):
            return None
        lines = en
    return [x.replace("\u2047", "").strip() for x in run_model("en-pt", lines)]


def pad_or_trim_frames(feats, frames):
    """espectrograma com exatamente 30 s (o que o codificador do Whisper espera)"""
    import numpy as np
    if feats.shape[-1] >= frames:
        return feats[..., :frames]
    return np.pad(feats, [(0, 0)] * (feats.ndim - 1) + [(0, frames - feats.shape[-1])])


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"  # a resposta acaba quando a ligação fecha (streaming sem Content-Length)

    def log_message(self, fmt, *args):  # sem uma linha por pedido de /health
        if not self.path.startswith("/health"):
            log(self.address_string(), fmt % args)

    def send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            log("a API desistiu antes da resposta")

    def do_GET(self):
        if urlparse(self.path).path != "/health":
            return self.send_json(404, {"error": "não encontrado"})
        device = state["device"] or pick_device()
        self.send_json(200, {
            "ok": True,
            "device": device,
            "gpus": cuda_count(),
            "compute_type": state["compute"] or pick_compute(device),
            "model": state["name"] or DEFAULT_MODEL,
            "loaded": state["model"] is not None,
            "busy": state["busy"],
            "note": state["note"],
            "models": MODELS,
            "translate": mt_available()["to"],        # línguas para onde sabe traduzir
            "translate_from": mt_available()["from"],  # ["any"] = de qualquer língua; ["en"] = só do inglês
            "detect": True,  # POST /detect: só a língua falada (imagens antigas não têm)
        })

    def read_body(self, out):
        """corpo para o ficheiro: com Content-Length ou em pedaços (chunked — é o que a API manda)"""
        total = 0
        if "chunked" in (self.headers.get("Transfer-Encoding") or "").lower():
            while True:
                line = self.rfile.readline(1024)
                if not line:
                    raise ValueError("corpo incompleto")
                size = int(line.split(b";")[0].strip() or b"0", 16)
                if size == 0:
                    while self.rfile.readline(1024) not in (b"\r\n", b"\n", b""):
                        pass
                    break
                left = size
                while left:
                    chunk = self.rfile.read(min(left, 1 << 20))
                    if not chunk:
                        raise ValueError("corpo incompleto")
                    out.write(chunk)
                    left -= len(chunk)
                total += size
                if total > MAX_BODY:
                    raise ValueError("som demasiado grande")
                self.rfile.readline(16)  # \r\n depois de cada pedaço
        else:
            left = int(self.headers.get("Content-Length") or 0)
            if left > MAX_BODY:
                raise ValueError("som demasiado grande")
            while left:
                chunk = self.rfile.read(min(left, 1 << 20))
                if not chunk:
                    raise ValueError("corpo incompleto")
                out.write(chunk)
                left -= len(chunk)
                total += len(chunk)
        if not total:
            raise ValueError("sem som")

    def line(self, obj):
        self.wfile.write((json.dumps(obj, ensure_ascii=False) + "\n").encode())
        self.wfile.flush()

    def do_translate(self):
        try:
            left = int(self.headers.get("Content-Length") or 0)
            if left > 20 * 1024 ** 2:
                return self.send_json(400, {"error": "texto demasiado grande"})
            body = json.loads(self.rfile.read(left) or b"{}")
        except ValueError:
            return self.send_json(400, {"error": "JSON inválido"})
        lines, to = body.get("lines"), str(body.get("to") or "pt")
        src = str(body.get("from") or "en").lower()
        if not isinstance(lines, list) or not all(isinstance(x, str) for x in lines):
            return self.send_json(400, {"error": "lines: lista de textos"})
        can = mt_available()
        if to not in can["to"]:
            return self.send_json(400, {"error": f"sem modelo de tradução para '{to}' (imagem antiga do movies-whisper?)"})
        if src != "en" and "any" not in can["from"]:
            return self.send_json(422, {"error": "unsupported", "detail": "só traduz a partir do inglês"})
        t0 = time.time()
        try:
            with mt_lock:
                out = translate_lines(lines, to, src)
                mt["last"] = time.time()
        except Exception as e:
            log("erro na tradução:", e)
            return self.send_json(500, {"error": str(e)[:500]})
        if out is None:
            log(f"tradução {src}→{to}: língua desconhecida do modelo")
            return self.send_json(422, {"error": "unsupported", "detail": f"o tradutor não conhece '{src}'"})
        log(f"tradução {src}→{to}: {len(lines)} frases em {time.time() - t0:.1f} s")
        self.send_json(200, {"lines": out})

    @staticmethod
    def detect_windows(model, path, max_windows):
        """língua em várias janelas de 30 s só com voz (o VAD tira música e silêncios) → média por língua.
        O faster-whisper sozinho só olha para os primeiros 30 s com voz; aqui conta o bocado inteiro."""
        import numpy as np
        from faster_whisper.audio import decode_audio
        from faster_whisper.vad import get_speech_timestamps, collect_chunks, VadOptions
        fe = model.feature_extractor
        audio = decode_audio(path, sampling_rate=fe.sampling_rate)
        speech = get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=500))
        if speech:
            chunks, _ = collect_chunks(audio, speech)
            audio = np.concatenate(chunks, axis=0)
        n = fe.n_samples  # 30 s
        voice_s = len(audio) / fe.sampling_rate
        windows = [audio[i:i + n] for i in range(0, len(audio), n)][:max_windows]
        windows = [w for w in windows if len(w) >= fe.sampling_rate * 8 or len(windows) == 1]  # pedaços de < 8 s de voz não contam
        totals, per = {}, []
        for w in windows:
            feats = fe(w)
            enc = model.encode(pad_or_trim_frames(feats, fe.nb_max_frames))
            res = model.model.detect_language(enc)[0]
            probs = [(tok[2:-2], p) for tok, p in res]
            per.append(probs[0])
            for code, p in probs:
                totals[code] = totals.get(code, 0.0) + p
        k = max(len(windows), 1)
        ranked = sorted(((c, p / k) for c, p in totals.items()), key=lambda x: -x[1])
        return ranked, per, voice_s

    def do_detect(self, u):
        """língua falada num bocado de som (≈ 1 min): só a deteção do Whisper, sem transcrever.
        Ocupado com uma legenda → 409 (a API tenta mais tarde; isto nunca passa à frente)."""
        q = {k: v[-1] for k, v in parse_qs(u.query).items()}
        name = q.get("model") or DEFAULT_MODEL
        if name not in MODELS:
            return self.send_json(400, {"error": f"modelo desconhecido: {name}"})
        left = int(self.headers.get("Content-Length") or 0)
        if not left or left > 50 * 1024 ** 2:
            return self.send_json(400, {"error": "som em falta ou demasiado grande (máx. 50 MB)"})
        fd, path = tempfile.mkstemp(prefix="whisper-detect-", suffix=".audio")
        try:
            with os.fdopen(fd, "wb") as f:
                try:
                    self.read_body(f)
                except ValueError as e:
                    return self.send_json(400, {"error": str(e)})
            if not lock.acquire(blocking=False):
                return self.send_json(409, {"error": "ocupado"})
            state["busy"] = True
            try:
                model = get_model(name)
                t0 = time.time()
                windows = max(1, min(int(q.get("windows") or 4), 10))
                try:
                    ranked, per, voice = self.detect_windows(model, path, windows)
                except Exception as e:  # versão do faster-whisper diferente: deteção simples (primeiros 30 s com voz)
                    log("deteção por janelas falhou, a usar a simples:", e)
                    _, info = model.transcribe(path, beam_size=1, vad_filter=True, vad_parameters={"min_silence_duration_ms": 500})
                    ranked, per, voice = sorted(info.all_language_probs or [], key=lambda x: -x[1]), [(info.language, info.language_probability)], None
                lang, prob = ranked[0] if ranked else (None, 0.0)
                log(f"deteção {name}: {lang} ({prob:.2f}) em {len(per)} janela(s) {[f'{c} {p:.2f}' for c, p in per]} em {time.time() - t0:.1f} s")
                self.send_json(200, {
                    "language": lang,
                    "probability": round(prob, 3),  # média das janelas
                    "top": [[c, round(p, 3)] for c, p in ranked[:3]],
                    "windows": [[c, round(p, 3)] for c, p in per],  # a melhor de cada janela de 30 s
                    "voice_seconds": round(voice, 1) if voice is not None else None,
                    "model": name,
                })
            except Exception as e:
                log("erro na deteção:", e)
                self.send_json(500, {"error": str(e)[:500]})
            finally:
                state["busy"] = False
                state["last"] = time.time()
                lock.release()
        finally:
            try:
                os.unlink(path)
            except OSError:
                pass

    def do_POST(self):
        u = urlparse(self.path)
        if u.path == "/translate":
            return self.do_translate()
        if u.path == "/detect":
            return self.do_detect(u)
        if u.path != "/transcribe":
            return self.send_json(404, {"error": "não encontrado"})
        q = {k: v[-1] for k, v in parse_qs(u.query).items()}
        task = q.get("task", "transcribe")
        if task not in ("transcribe", "translate"):
            return self.send_json(400, {"error": "task: transcribe ou translate"})
        name = q.get("model") or DEFAULT_MODEL
        if name not in MODELS:
            return self.send_json(400, {"error": f"modelo desconhecido: {name}"})
        language = (q.get("language") or "").strip() or None
        words = q.get("words", "1") != "0"

        fd, path = tempfile.mkstemp(prefix="whisper-", suffix=".audio")
        try:
            with os.fdopen(fd, "wb") as f:
                try:
                    self.read_body(f)
                except ValueError as e:
                    return self.send_json(400, {"error": str(e)})
            # resposta começa já: carregar o modelo pela 1.ª vez pode demorar (descarrega 0,5–3 GB)
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson")
            self.end_headers()
            self.line({"type": "start"})
            with lock:
                state["busy"] = True
                try:
                    self.transcribe(path, name, task, language, words)
                except (BrokenPipeError, ConnectionResetError):
                    log("a API desistiu (cancelada)")
                except Exception as e:
                    log("erro:", e)
                    try:
                        self.line({"type": "error", "error": str(e)[:500]})
                    except Exception:
                        pass
                finally:
                    state["busy"] = False
                    state["last"] = time.time()
        finally:
            try:
                os.unlink(path)
            except OSError:
                pass

    def transcribe(self, path, name, task, language, words):
        model = get_model(name)
        t0 = time.time()
        beam = 5 if state["device"] == "cuda" else 1
        segments, info = model.transcribe(
            path, task=task, language=language, beam_size=beam,
            vad_filter=True, vad_parameters={"min_silence_duration_ms": 500},
            word_timestamps=words, condition_on_previous_text=False,
        )
        self.line({"type": "info", "language": info.language, "probability": round(info.language_probability, 3),
                   "duration": round(info.duration, 2), "device": state["device"], "model": name})
        n = 0
        for s in segments:  # gerador: cada frase sai assim que é reconhecida
            text = (s.text or "").strip()
            if not text:
                continue
            seg = {"type": "seg", "s": round(s.start, 2), "e": round(s.end, 2), "text": text}
            if words and s.words:
                seg["words"] = [[round(w.start, 2), round(w.end, 2)] for w in s.words]
            self.line(seg)
            n += 1
        self.line({"type": "done", "segments": n, "seconds": round(time.time() - t0, 1)})
        log(f"{task} {name}: {n} frases em {time.time() - t0:.0f} s ({info.duration:.0f} s de som, {info.language})")


def main():
    os.makedirs(MODELS_DIR, exist_ok=True)
    threading.Thread(target=idle_watch, daemon=True).start()
    port = int(os.environ.get("PORT", "9000"))
    log(f"Whisper pronto na porta {port} — {pick_device()} ({cuda_count()} gráfica(s) NVIDIA), modelo por defeito {DEFAULT_MODEL}"
        f", tradução: {('de ' + '/'.join(mt_available()['from']) + ' para ' + '/'.join(mt_available()['to'])) if mt_available()['to'] else 'nenhuma'}")
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
