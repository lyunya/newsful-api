// Netlify entry point: every path comes here and the default handler from
// src/app.js takes it from there.
import '../../src/netlify-env.js';
import serverless from 'serverless-http';
import app from '../../src/app.js';

// serverless-http speaks AWS's event format, so translate to and from the web
// Request/Response that Netlify uses. (Exporting an AWS-style `handler`
// instead makes Netlify convert the bundle to CommonJS, which breaks
// postgrator.)
const handle = serverless(app);

export default async (request, context) => {
  const url = new URL(request.url);
  const result = await handle(
    {
      version: '2.0',
      rawPath: url.pathname,
      rawQueryString: url.search.slice(1),
      headers: Object.fromEntries(request.headers),
      body: await request.text(),
      isBase64Encoded: false,
      requestContext: {
        // Becomes req.ip, which the rate limits key on.
        http: { method: request.method, sourceIp: context.ip },
      },
    },
    context
  );

  const body = result.isBase64Encoded
    ? Buffer.from(result.body, 'base64')
    : result.body;
  return new Response(body || null, {
    status: result.statusCode,
    headers: result.headers,
  });
};

export const config = { path: '/*', preferStatic: true };
