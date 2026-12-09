FROM node:26-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_TURNSTILE_SITE_KEY=""
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_TURNSTILE_SITE_KEY=$NEXT_PUBLIC_TURNSTILE_SITE_KEY \
    NEXT_TELEMETRY_DISABLED=1
RUN SUPABASE_SERVICE_ROLE_KEY=build-placeholder RESEND_API_KEY=build-placeholder \
    RESEND_FROM_EMAIL=build-placeholder UPSTASH_REDIS_REST_URL=https://build-placeholder.invalid \
    UPSTASH_REDIS_REST_TOKEN=build-placeholder TURNSTILE_SECRET_KEY=build-placeholder \
    XENDIT_SECRET_KEY=build-placeholder PEEKA_FORWARD_SECRET=build-placeholder \
    ADMIN_PASSWORD=build-placeholder \
    PAYMENT_SERVICE_URL=https://build-placeholder.invalid PAYMENT_APP_KEY=build-placeholder \
    PAYMENT_WEBHOOK_SECRET=build-placeholder \
    npm run build

FROM node:26-alpine
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
