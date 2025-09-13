# ---- build ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_DEFAULT_API_BASE_URL
ENV VITE_DEFAULT_API_BASE_URL=${VITE_DEFAULT_API_BASE_URL}
RUN VITE_DEFAULT_API_BASE_URL=$VITE_DEFAULT_API_BASE_URL npm run build

# ---- runtime ----
FROM nginx:alpine
# Listen on 8080 for Cloud Run
RUN sed -i 's/listen       80;/listen       8080;/' /etc/nginx/conf.d/default.conf
# Single Page App fallback to index.html
RUN printf "server { listen 8080; server_name _; root /usr/share/nginx/html; location / { try_files \$uri /index.html; } }" > /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
