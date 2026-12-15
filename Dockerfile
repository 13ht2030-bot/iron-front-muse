FROM node:22-alpine

WORKDIR /app
COPY --chown=node:node . .

USER node
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8765

EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1

CMD ["node", "server.js"]
