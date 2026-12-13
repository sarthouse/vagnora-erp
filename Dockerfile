# Vagnora ERP — imagen de producción (monoinstancia, SQLite)
# Sin dependencias runtime: no hay `npm install` que correr.
FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app

COPY . .

RUN mkdir -p /app/db /app/src/uploads /app/logs

# Persistentes: bases SQLite + adjuntos/imágenes + logs (montar volúmenes ahí).
VOLUME ["/app/db", "/app/src/uploads", "/app/logs"]

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "server.js"]
