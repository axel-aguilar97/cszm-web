# cszm-proxy: WebRTC DataChannel <-> UDP (Go + Pion)
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/cszm-proxy .

FROM alpine:3.25
RUN adduser -D -H cszm
COPY --from=build /out/cszm-proxy /usr/local/bin/cszm-proxy
USER cszm
EXPOSE 8080/tcp 8443/udp
ENTRYPOINT ["/usr/local/bin/cszm-proxy"]
