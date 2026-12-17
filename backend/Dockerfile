FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache wget python3 py3-pip py3-lxml \
  && pip3 install --no-cache-dir --break-system-packages python-docx openpyxl

COPY package.json ./
RUN npm install --omit=dev

COPY src ./src

RUN mkdir -p /app/storage/scripts /app/storage/bundles /app/storage/projects /app/storage/logos

EXPOSE 4000

CMD ["node", "src/server.js"]
