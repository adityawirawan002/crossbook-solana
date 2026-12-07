// Cloudflare Worker entrypoint. The default export is a plain object with a
// `fetch` property — never an instance method bound to a class.
import { handleRequest } from './app.mjs';

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
