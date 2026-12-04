FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY . .

RUN mkdir -p /app/storage/uploads /app/storage/results

EXPOSE 3000

CMD ["npm", "run", "start:api"]
