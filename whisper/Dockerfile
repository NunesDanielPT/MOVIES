# MOVIESFLIX — Whisper (faster-whisper / CTranslate2). Opcional: só para servidores que o querem usar.
# Com gráfica NVIDIA (NVIDIA Container Toolkit) usa CUDA; sem gráfica corre no processador (bem mais devagar).

# --- 1) tradução para português: converte modelos oficiais OPUS-MT (Helsinki-NLP) para CTranslate2:
#   en-pt  — opus-mt-tc-big-en-pt (CC-BY 4.0): inglês → português de Portugal
#   mul-en — opus-mt-tc-bible-big-mul-deu_eng_fra_por_spa (Apache 2.0): centenas de línguas → inglês
# Corre só na construção (o PyTorch e o transformers não vão para a imagem final). Os ficheiros não dependem
# do processador, por isso converte-se uma vez na plataforma de quem constrói.
FROM --platform=$BUILDPLATFORM python:3.11-slim AS mt
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch \
 && pip install "ctranslate2>=4.4,<5" "transformers>=4.40,<5" sentencepiece
# revisão fixa: a imagem sai sempre com o mesmo modelo
ARG MT_EN_PT_REVISION=9f2863d807ecf91a374bdbecb8d01e402e90622e
ARG MT_MUL_EN_REVISION=b3513c3e0d2a02cba345698ffb2a8f39a010c264
RUN ct2-transformers-converter --model Helsinki-NLP/opus-mt-tc-big-en-pt --revision "$MT_EN_PT_REVISION" \
      --output_dir /opt/mt/en-pt --quantization int8 --copy_files source.spm target.spm README.md \
 && rm -rf /root/.cache
RUN ct2-transformers-converter --model Helsinki-NLP/opus-mt-tc-bible-big-mul-deu_eng_fra_por_spa --revision "$MT_MUL_EN_REVISION" \
      --output_dir /opt/mt/mul-en --quantization int8 --copy_files source.spm target.spm \
 && rm -rf /root/.cache

# --- 2) serviço
FROM python:3.11-slim
ARG TARGETARCH
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
# o PyAV (dependência do faster-whisper) já traz o ffmpeg; as bibliotecas CUDA (cuBLAS + cuDNN 9) vêm do pip,
# só em amd64 (é onde há gráficas NVIDIA nos servidores caseiros)
# av<19: o PyAV 19 deixou de aceitar o argumento metadata_errors que o faster-whisper 1.2 usa ao ler o som
RUN pip install "faster-whisper>=1.2,<2" "av>=11,<19" sentencepiece \
 && if [ "$TARGETARCH" = "amd64" ]; then pip install "nvidia-cublas-cu12>=12.4,<13" "nvidia-cudnn-cu12>=9.1,<10"; fi
ENV LD_LIBRARY_PATH=/usr/local/lib/python3.11/site-packages/nvidia/cublas/lib:/usr/local/lib/python3.11/site-packages/nvidia/cudnn/lib \
    NVIDIA_DRIVER_CAPABILITIES=compute,utility \
    WHISPER_MODELS_DIR=/models HF_HOME=/models/hf MT_DIR=/opt/mt PORT=9000
COPY --from=mt /opt/mt /opt/mt
WORKDIR /app
COPY server.py .
VOLUME /models
EXPOSE 9000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:9000/health',timeout=4)" || exit 1
CMD ["python", "server.py"]
