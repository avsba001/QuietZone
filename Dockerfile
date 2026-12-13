FROM node:22-bookworm AS base
WORKDIR /suite
COPY lab-server.cjs index.html voice-lab-03.html ./
COPY ws/ ./ws/
COPY lab/ ./lab/
EXPOSE 8444
CMD ["node","lab-server.cjs"]
