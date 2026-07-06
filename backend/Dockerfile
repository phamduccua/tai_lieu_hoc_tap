# Backend API (Node.js + Express)
FROM node:20-alpine

WORKDIR /app

# Cài dependencies trước để tận dụng layer cache
COPY package*.json ./
RUN npm install --omit=dev

# Copy source
COPY . .

EXPOSE 3000

CMD ["node", "main.js"]
