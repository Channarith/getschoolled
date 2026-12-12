import { NextRequest } from "next/server";

import { proxyService } from "../../../lib/bffProxy";

export const dynamic = "force-dynamic";

const ORIGIN = process.env.COURSE_STUDIO_ORIGIN || "http://127.0.0.1:8040";

type Ctx = { params: { path: string[] } };

function forward(request: NextRequest, ctx: Ctx) {
  return proxyService(ORIGIN, request, ["api", "studio", ...ctx.params.path]);
}

export function GET(request: NextRequest, ctx: Ctx) {
  return forward(request, ctx);
}
export function POST(request: NextRequest, ctx: Ctx) {
  return forward(request, ctx);
}
export function PUT(request: NextRequest, ctx: Ctx) {
  return forward(request, ctx);
}
export function PATCH(request: NextRequest, ctx: Ctx) {
  return forward(request, ctx);
}
export function DELETE(request: NextRequest, ctx: Ctx) {
  return forward(request, ctx);
}
