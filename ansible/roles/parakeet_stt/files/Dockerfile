FROM docker.io/library/python:3.13-slim

RUN pip install --no-cache-dir wyoming==1.12.0 sherpa-onnx==2.0.4 numpy==2.5.5 \
    && useradd --system --uid 10300 --home-dir /data stt \
    && mkdir /data && chown stt /data

COPY server.py /app/server.py
USER stt
EXPOSE 10300
ENTRYPOINT ["python3", "/app/server.py"]
