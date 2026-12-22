FROM node:22-slim
WORKDIR /app
COPY server.mjs .
ENV PROXY_PORT=2375
EXPOSE 2375
CMD ["node", "server.mjs"]
