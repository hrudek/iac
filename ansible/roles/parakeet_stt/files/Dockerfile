FROM docker.io/library/python:3.13.18-slim-trixie@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7

RUN pip install --no-cache-dir wyoming==1.12.0 sherpa-onnx==2.0.4 numpy==2.5.5 faster-whisper==1.2.1 \
    && useradd --system --uid 10300 --home-dir /data stt \
    && mkdir /data && chown stt /data

COPY server.py /app/server.py
USER stt
EXPOSE 10300
ENTRYPOINT ["python3", "/app/server.py"]
