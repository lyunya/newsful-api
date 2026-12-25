import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import handler from "../netlify/functions/api.js";

const realFetch = globalThis.fetch;
const RSS = `<rss><channel><item><title>Headline</title><link>https://example.com/a</link></item></channel></rss>`;

before(() => {
  globalThis.fetch = async () => new Response(RSS);
});
after(() => {
  globalThis.fetch = realFetch;
});

function invoke(path, init) {
  return handler(new Request(`https://api.example${path}`, init), {
    ip: "203.0.113.9",
  });
}

test("Netlify function serves news with durable CDN caching", async () => {
  const res = await invoke("/api/news");

  assert.equal(res.status, 200);
  assert.equal((await res.json()).liberal[0].title, "Headline");
  assert.match(res.headers.get("netlify-cdn-cache-control"), /durable/);
});

test("Netlify function passes query strings through", async () => {
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return new Response(RSS);
  };
  const res = await invoke("/api/news?q=rate%20cuts");

  assert.equal(res.status, 200);
  assert.ok(urls.some((url) => url.includes("rate+cuts")));
});

test("Netlify function answers CORS preflights", async () => {
  const res = await invoke("/api/news", {
    method: "OPTIONS",
    headers: {
      origin: "https://newsful.netlify.app",
      "access-control-request-method": "GET",
    },
  });

  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
});

// Production behaviour depends on NODE_ENV at import time, so check it in a
// fresh process started the way Netlify does: with NODE_ENV unset.
function runAsNetlify(script, extraEnv = {}) {
  const { NODE_ENV, JWT_SECRET, DATABASE_URL, ...env } = process.env;
  const { stdout, stderr } = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `globalThis.fetch = async () => new Response(${JSON.stringify(RSS)});
       const { default: handler } = await import("./netlify/functions/api.js");
       const get = async (path, ip = "203.0.113.9") => {
         const request = new Request("https://api.example" + path);
         const res = await handler(request, { ip });
         return {
           status: res.status,
           headers: Object.fromEntries(res.headers),
           body: await res.text(),
         };
       };
       ${script}
       process.exit(0);`,
    ],
    {
      env: { ...env, DOTENV_CONFIG_PATH: "/dev/null", ...extraEnv },
      encoding: "utf8",
    },
  );
  const line = stdout.split("\n").find((text) => text.startsWith("RESULT "));
  assert.ok(line, stderr);
  return JSON.parse(line.slice("RESULT ".length));
}

test("without its secrets, only the account routes refuse to run", () => {
  const { news, accounts } = runAsNetlify(
    `const news = await get("/api/news");
     const accounts = await get("/api/saved-articles");
     console.log("RESULT " + JSON.stringify({ news, accounts }));`,
  );
  assert.equal(news.status, 200);
  assert.equal(accounts.status, 500);
  assert.match(accounts.body, /JWT_SECRET is not set/);
});

test("Netlify function rate limits by the real client address", () => {
  const remaining = runAsNetlify(
    `const left = [];
     for (const ip of ["203.0.113.1", "203.0.113.2", "203.0.113.1"]) {
       const res = await get("/api/news", ip);
       left.push(Number(res.headers.ratelimit.match(/r=(\\d+)/)[1]));
     }
     console.log("RESULT " + JSON.stringify(left));`,
    { JWT_SECRET: "test-only", DATABASE_URL: "postgresql://localhost/unused" },
  );
  assert.deepEqual(remaining, [59, 59, 58]);
});
