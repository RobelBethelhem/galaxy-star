# Caddy with Brotli compression. Stock Caddy compresses with zstd and gzip only;
# github.com/ueffel/caddy-brotli adds the `br` encoder used in deploy/Caddyfile.
FROM caddy:2.11.7-builder AS builder
RUN xcaddy build --with github.com/ueffel/caddy-brotli

FROM caddy:2.11.7
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
