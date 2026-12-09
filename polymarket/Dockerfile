FROM node:20-alpine
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DATA_DIR=/data TRUST_PROXY=1
WORKDIR /app
COPY server.js predictor.js tracker.js billing.js paypal.js mailer.js package.json ./
COPY public ./public
COPY model ./model
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1
CMD ["node", "server.js"]
