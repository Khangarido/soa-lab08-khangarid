# --- Build stage ---
FROM node:18-alpine

WORKDIR /app

# Эхлээд dependency татна (кэш ашиглахын тулд)
COPY package.json .
RUN npm install --production

# Дараа код хуулна
COPY src/ ./src/

EXPOSE 3000

# Нууц мэдээлэл environment variable-аар дамжина
ENTRYPOINT ["node", "src/gateway.js"]
