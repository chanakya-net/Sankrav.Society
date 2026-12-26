FROM mcr.microsoft.com/dotnet/sdk:11.0.101@sha256:d50f6bd1a60bcc7a16eb0ea542e5663a7ddba5308a35f106c53e5c4465873831 AS backend
WORKDIR /source
COPY eng/identity/ eng/identity/
RUN cd eng/identity && sha256sum -c SHA256SUMS
COPY scripts/quality/SourceSizeAnalyzer.cs scripts/quality/
COPY .editorconfig .
COPY src/backend/ src/backend/
WORKDIR /source/src/backend
RUN --mount=type=cache,target=/root/.nuget/packages ./generate-release.sh && \
    dotnet publish sankrav-society/Sankrav.Society.Api -c Release --no-restore -o /publish

FROM mcr.microsoft.com/dotnet/aspnet:11.0.1 AS api
WORKDIR /app
COPY --from=backend /publish/ .
RUN mkdir -m 700 /keys && chown app:app /keys
USER $APP_UID
ENTRYPOINT ["dotnet", "Sankrav.Society.Api.dll"]

FROM node:24-alpine AS frontend
WORKDIR /web
RUN npm install -g bun@1.4.5
COPY src/frontend/ .
RUN bun install --frozen-lockfile && bun run build

FROM caddy:2-alpine AS web
COPY --from=frontend /web/sankrav-society/dist/sankrav-society/browser/ /srv/
COPY src/docker/Caddyfile /etc/caddy/Caddyfile
