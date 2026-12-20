import { main } from "./cli";

main(process.argv.slice(2)).then(
  (code) => {
    // Supabase keeps refresh timers and sockets open; a finished command should not wait for them.
    process.exit(code);
  },
  (error: unknown) => {
    process.stderr.write(`orx: ${(error as Error).message}\n`);
    process.exit(1);
  },
);
