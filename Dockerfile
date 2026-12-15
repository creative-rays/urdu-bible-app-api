FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY src/lib ./src/lib
USER node
EXPOSE 8787
CMD ["npm", "start"]
