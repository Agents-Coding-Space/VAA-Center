FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache wget

COPY package.json ./
RUN npm install --omit=dev

COPY src ./src

RUN mkdir -p /app/storage/scripts /app/storage/bundles /app/storage/projects

EXPOSE 4000

CMD ["node", "src/server.js"]
