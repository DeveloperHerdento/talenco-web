import { NextRequest, NextResponse } from "next/server";
import { ADMIN_COOKIE_NAME, clearSessionCookieHeader } from "@/lib/admin-auth";

export async function POST(request: NextRequest) {
  const currentToken = request.cookies.get(ADMIN_COOKIE_NAME)?.value;
  const response = NextResponse.redirect(
    new URL("/admin/login", request.url),
    303,
  );
  response.headers.append(
    "Set-Cookie",
    await clearSessionCookieHeader(currentToken),
  );
  return response;
}
