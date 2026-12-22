import { DEFAULT_SERVER_PORT } from "./protocol.js";
import { createServer } from "./server.js";

const port = Number(process.env.PORT || DEFAULT_SERVER_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`PORT must be an integer from 1 to 65535, got "${process.env.PORT}".`);
  process.exit(1);
}

const server = createServer({ port });
try {
  console.log(`BuzzerTogether server listening on port ${await server.listen()}`);
} catch (error) {
  if (error.code !== "EADDRINUSE") throw error;
  console.error(`Port ${port} is already in use. Stop the other program or set PORT (see the README).`);
  process.exit(1);
}
