export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/api/hello") {
      return Response.json(
        {
          ok: true,
          message: "Hello, World from Cloudflare Workers!",
          domain: "westlake.sarl",
          timestamp: new Date().toISOString(),
        },
        {
          headers: {
            "content-type": "application/json; charset=utf-8",
          },
        }
      );
    }

    return new Response("Not Found", { status: 404 });
  },
};
