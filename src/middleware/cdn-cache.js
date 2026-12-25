// Lets the CDN answer repeat requests so most visitors never reach the
// function; stale copies are served while a fresh one is fetched. "durable"
// shares each copy across all of Netlify's edge locations.
export function setCdnCache(res) {
  res.set({
    'Cache-Control': 'public, max-age=60',
    'Netlify-CDN-Cache-Control':
      'public, durable, s-maxage=300, stale-while-revalidate=600',
  });
}
