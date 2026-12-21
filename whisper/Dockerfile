# MOVIESFLIX — Whisper (faster-whisper / CTranslate2). Opcional: só para servidores que o querem usar.
# Com gráfica NVIDIA (NVIDIA Container Toolkit) usa CUDA; sem gráfica corre no processador (bem mais devagar).
FROM python:3.11-slim
ARG TARGETARCH
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
# o PyAV (dependência do faster-whisper) já traz o ffmpeg; as bibliotecas CUDA (cuBLAS + cuDNN 9) vêm do pip,
# só em amd64 (é onde há gráficas NVIDIA nos servidores caseiros)
# av<19: o PyAV 19 deixou de aceitar o argumento metadata_errors que o faster-whisper 1.2 usa ao ler o som
RUN pip install "faster-whisper>=1.2,<2" "av>=11,<19" \
 && if [ "$TARGETARCH" = "amd64" ]; then pip install "nvidia-cublas-cu12>=12.4,<13" "nvidia-cudnn-cu12>=9.1,<10"; fi
ENV LD_LIBRARY_PATH=/usr/local/lib/python3.11/site-packages/nvidia/cublas/lib:/usr/local/lib/python3.11/site-packages/nvidia/cudnn/lib \
    NVIDIA_DRIVER_CAPABILITIES=compute,utility \
    WHISPER_MODELS_DIR=/models HF_HOME=/models/hf PORT=9000
WORKDIR /app
COPY server.py .
VOLUME /models
EXPOSE 9000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:9000/health',timeout=4)" || exit 1
CMD ["python", "server.py"]
