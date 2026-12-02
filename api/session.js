import { makeSession } from "../server/auth.mjs";

export default { fetch: makeSession() };
