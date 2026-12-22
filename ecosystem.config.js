module.exports = {
  apps: [
    {
      name: 'sistema-market-nube-api',
      script: 'server.js',
      instances: 'max',
      exec_mode: 'cluster',
      autorestart: true,
      watch: false,
      env: {
        NODE_ENV: 'production',
        PORT: 5000,
        RUN_WORKERS_IN_API: 'false',
      },
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      error_file: 'logs/err.log',
      out_file: 'logs/out.log',
    },
    {
      name: 'sistema-market-nube-worker',
      script: 'worker.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      env: {
        NODE_ENV: 'production',
      },
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      error_file: 'logs/worker-err.log',
      out_file: 'logs/worker-out.log',
    },
  ],
}
