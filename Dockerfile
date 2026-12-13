# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS frontend
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json vite.config.mjs ./
COPY frontend ./frontend
RUN QUIETZONE_BUILD_TREE=1 npm run build

FROM --platform=$BUILDPLATFORM golang:1.25-bookworm AS backend
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /quietzone ./cmd/quietzone

FROM scratch
WORKDIR /suite
COPY --from=backend /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=backend /quietzone /quietzone
COPY frontend/tree.html ./frontend/
COPY voice-lab-03.html ./
COPY lab/ ./lab/
COPY --from=frontend /src/lab/tree-ui.mjs /src/lab/tree-ui.css ./lab/
EXPOSE 8444
ENTRYPOINT ["/quietzone"]
CMD ["-container","-listen",":8444","-db","/data/channels.sqlite"]
