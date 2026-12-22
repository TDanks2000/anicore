const path = require("node:path");

module.exports = {
  apps: [
    {
      name: "anicore-api",
      cwd: path.join(__dirname, "apps/api"),
      script: "src/index.ts",
      interpreter: "bun",
      // The API owns the sync scheduler; keep a single instance.
      instances: 1,
      exec_mode: "fork",
      watch: false,
      autorestart: true,
      // Back off after repeated crashes, but never give up: nobody is watching.
      exp_backoff_restart_delay: 1000,
      max_restarts: Number.MAX_SAFE_INTEGER,
      // Sync children have up to five seconds to stop before the database closes.
      kill_timeout: 10000,
      time: true,
      env: {
        NODE_ENV: "production",
      },
    },
    {
      name: "anicore-web",
      cwd: __dirname,
      script: "serve",
      instances: 1,
      exec_mode: "fork",
      watch: false,
      autorestart: true,
      // Back off after repeated crashes, but never give up: nobody is watching.
      exp_backoff_restart_delay: 1000,
      max_restarts: Number.MAX_SAFE_INTEGER,
      time: true,
      env: {
        NODE_ENV: "production",
        PM2_SERVE_PATH: path.join(__dirname, "apps/web/dist"),
        PM2_SERVE_PORT: 5173,
        PM2_SERVE_SPA: "true",
        PM2_SERVE_HOMEPAGE: "/index.html",
      },
    },
  ],
};
