FROM nacos/nacos-server:v3.3.0

COPY entrypoint.sh /usr/local/bin/nacos-entrypoint.sh
USER root
RUN chmod 755 /usr/local/bin/nacos-entrypoint.sh

ENV MODE=standalone     NACOS_AUTH_ENABLE=true     NACOS_CONSOLE_PORT=8080     NACOS_AI_REGISTRY_PORT=9080

VOLUME ["/home/nacos/data", "/home/nacos/logs"]
EXPOSE 8080 8848 9080 9848
ENTRYPOINT ["/usr/local/bin/nacos-entrypoint.sh"]
