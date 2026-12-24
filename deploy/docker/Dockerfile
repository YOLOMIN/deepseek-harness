FROM debian:bookworm-slim

ARG DSH_VERSION=0.2.1-rc.2
ARG DSH_SOURCE_REVISION=unknown

LABEL org.opencontainers.image.title="DeepSeek Harness for SCMMS" \
      org.opencontainers.image.version="$DSH_VERSION" \
      org.opencontainers.image.revision="$DSH_SOURCE_REVISION"

RUN sed -i 's|deb.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl tini \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 dsh \
    && useradd --uid 10001 --gid dsh --no-create-home --home-dir /var/lib/dsh dsh

COPY dsh-runtime.tar.gz /tmp/dsh-runtime.tar.gz
COPY entrypoint.sh /usr/local/bin/dsh-entrypoint.sh

RUN mkdir -p /tmp/dsh-dist \
    && tar -xzf /tmp/dsh-runtime.tar.gz -C /tmp/dsh-dist \
    && /tmp/dsh-dist/install.sh /opt/dsh /etc/dsh /var/lib/dsh \
    && release=$(find /opt/dsh/releases -mindepth 1 -maxdepth 1 -type d | head -1) \
    && ln -s "$release" /opt/dsh/current \
    && chown -R dsh:dsh /etc/dsh /var/lib/dsh \
    && chmod 755 /usr/local/bin/dsh-entrypoint.sh \
    && rm -rf /tmp/dsh-dist /tmp/dsh-runtime.tar.gz

ENV DSH_CONFIG_DIR=/etc/dsh \
    DSH_HOME=/var/lib/dsh \
    DSH_HOST=127.0.0.1 \
    DSH_PORT=3080 \
    DSH_GATEWAY_HOST=127.0.0.1 \
    DSH_GATEWAY_PORT=3081

USER dsh
VOLUME ["/var/lib/dsh"]
EXPOSE 3080 3081
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
  CMD curl -fsS "http://${DSH_HOST:-127.0.0.1}:${DSH_GATEWAY_PORT:-3081}/health" >/dev/null || exit 1
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/dsh-entrypoint.sh"]
