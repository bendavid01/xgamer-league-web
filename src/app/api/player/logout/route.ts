import { allowedOrigin, endpoint, HttpError, response } from "@/lib/api";
import { revokePlayerSession } from "@/lib/player-account";
import {
  clearedSessionCookie,
  clearedSessionHintCookie,
  readCookie,
  SESSION_COOKIE,
} from "@/lib/player-auth";

/**
 * POST → signs the player out: the session is ended on the server (every
 * session of that player, copies included; F3) and the cookies are cleared.
 * The cookies are cleared even when the server step fails, which answers 503
 * so the player knows other devices may still be signed in.
 */
export async function POST(request: Request) {
  return endpoint(async () => {
    if (!allowedOrigin(request.headers.get("origin")))
      throw new HttpError(403, "Invalid request origin.");
    let res: Response;
    try {
      await revokePlayerSession(readCookie(request, SESSION_COOKIE));
      res = response({ ok: true });
    } catch {
      res = response(
        {
          error:
            "Signed out on this device. Other devices could not be signed out; try again later.",
        },
        503,
      );
    }
    res.headers.append("Set-Cookie", clearedSessionCookie());
    res.headers.append("Set-Cookie", clearedSessionHintCookie());
    return res;
  });
}
