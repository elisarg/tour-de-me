# How Hugging Face runs Tour-de-me.
#
# The app has no npm dependencies at all, so there is nothing to install and
# no build step — this just copies the files in and starts the same server.js
# that runs on a laptop.

FROM node:22-alpine

WORKDIR /app
COPY . .

# Hugging Face Spaces routes traffic to port 7860, and a container has to
# listen on every interface rather than only on itself, or the platform
# cannot reach it. Both are read by server.js from the environment, so no
# code changes: locally it still defaults to 127.0.0.1:8765.
ENV HOST=0.0.0.0
ENV PORT=7860

# The server writes its AI log and its daily call tally here. Both are
# wrapped in try/catch, so a read-only disk degrades rather than crashes —
# but giving it a writable folder means the usage cap survives a restart.
RUN mkdir -p /app/logs && chmod 777 /app/logs

EXPOSE 7860
CMD ["node", "server.js"]
