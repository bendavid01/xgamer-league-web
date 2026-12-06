import { body, endpoint, HttpError, response } from "@/lib/api";
import { clientIp } from "@/lib/client-ip";
import {
  login,
  loginInput,
  requirePlayerAuthConfigured,
} from "@/lib/player-account";
import {
  SESSION_SECONDS,
  sessionCookie,
  sessionHintCookie,
  signSession,
} from "@/lib/player-auth";

/** POST { xgId, password } → sets the player session cookie. */
export async function POST(request: Request) {
  return endpoint(async () => {
    requirePlayerAuthConfigured();
    const parsed = loginInput.safeParse(await body(request));
    if (!parsed.success)
      throw new HttpError(400, "Enter your XG ID and password.");
    const who = await login(parsed.data, clientIp(request));
    const res = response({ ok: true, xgId: who.xgId });
    res.headers.append("Set-Cookie", sessionCookie(signSession(who, who.iat)));
    res.headers.append(
      "Set-Cookie",
      sessionHintCookie(who.iat + SESSION_SECONDS),
    );
    return res;
  });
}
