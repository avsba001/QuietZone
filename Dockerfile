FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /suite
COPY lab-server.cjs index.html voice-lab-03.html ./
COPY ws/ ./ws/
COPY lab/ ./lab/
EXPOSE 8444
CMD ["node","lab-server.cjs"]
