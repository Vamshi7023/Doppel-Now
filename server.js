const http = require('node:http');
const { handleRequest } = require('./src/routes');
const { clearAllTimers } = require('./src/scheduler');

function createServer() {
  return http.createServer((req, res) => {
    handleRequest(req, res);
  });
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const server = createServer();

  server.listen(PORT, () => {
    console.log(`Monthly Reminders & Payment Prototype listening at http://localhost:${PORT}`);
  });

  process.on('SIGINT', () => {
    clearAllTimers();
    server.close(() => process.exit(0));
  });
}

module.exports = { createServer };
