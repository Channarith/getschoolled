import { NextRequest, NextResponse } from "next/server";

// The web server's rewrites forward GET and drop POST with 405. These handlers
// carry every method, including the session cookie, to the service in the cluster.

const HOP = new Set(["host", "connection", "content-length", "transfer-encoding"]);

export async function proxyService(
  origin: string,
  request: NextRequest,
  path: string[],
): Promise<NextResponse> {
  if (path.some((part) => !part || part === "." || part === ".." || /[\\/]/.test(part))) {
    return NextResponse.json({ detail: "invalid path" }, { status: 400 });
  }
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP.has(key.toLowerCase())) headers.set(key, value);
  });
  const target = `${origin.replace(/\/$/, "")}/${path.map(encodeURIComponent).join("/")}${request.nextUrl.search}`;
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers,
    cache: "no-store",
    redirect: "manual",
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
    init.duplex = "half";
  }
  try {
    const upstream = await fetch(target, init);
    const out = new Headers();
    const type = upstream.headers.get("content-type");
    if (type) out.set("content-type", type);
    const setCookies = typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie()
      : [];
    for (const cookie of setCookies) out.append("set-cookie", cookie);
    if (!setCookies.length) {
      const one = upstream.headers.get("set-cookie");
      if (one) out.append("set-cookie", one);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers: out });
  } catch (error) {
    return NextResponse.json({ detail: `service unavailable: ${String(error)}` }, { status: 502 });
  }
}
