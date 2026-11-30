# -------- base --------
FROM node:20-alpine AS base
WORKDIR /app
COPY package*.json ./

# -------- development --------
FROM base AS development
ENV NODE_ENV=development
RUN npm install
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev"]

# -------- build --------
FROM base AS build
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1
ARG NEXT_PUBLIC_META_APP_ID=
ARG NEXT_PUBLIC_META_LOGIN_CONFIG_ID=
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_PUBLIC_META_APP_ID=$NEXT_PUBLIC_META_APP_ID
ENV NEXT_PUBLIC_META_LOGIN_CONFIG_ID=$NEXT_PUBLIC_META_LOGIN_CONFIG_ID
RUN npm ci
COPY . .
RUN npm run build

# -------- production --------
FROM node:20-alpine AS production
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
COPY --from=build /app/public ./public
COPY --from=build /app/.next ./.next
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package*.json ./
EXPOSE 3000
USER node
CMD ["sh", "-c", "npx next start -H 0.0.0.0 -p ${PORT:-3000}"]
