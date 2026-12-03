/**
 * PM2 Production Configuration for EventPath-Backend-v2
 * Tuned for AWS Lightsail (2 vCPU, 2 GB RAM, Nginx reverse proxy, port 5000).
 */
module.exports = {
  apps: [
    {
      name: 'eventpath-backend',
      script: './server.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      autorestart: true,
      min_uptime: '10s',
      max_restarts: 10,
      restart_delay: 3000,
      exp_backoff_restart_delay: 100,
      // 700M threshold leaves ~1.3GB for OS, Nginx, and burst upload buffers on a 2GB RAM server
      max_memory_restart: '700M',
      // Exceeds server.js SHUTDOWN_TIMEOUT_MS (10s) so graceful HTTP + PG pool close completes before SIGKILL
      kill_timeout: 12000,
      listen_timeout: 8000,
      merge_logs: true,
      time: true,
      out_file: './logs/pm2-out.log',
      error_file: './logs/pm2-error.log',
      env: {
        NODE_ENV: 'production',
        PORT: 5000,
      },
    },
  ],
};
