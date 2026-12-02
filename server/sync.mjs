import { requireUser } from "./auth.mjs";
import { handler, HttpError, invalidInput, unauthorized, unavailable, upstream, uuid } from "./http.mjs";

const pageSize = 3;

export function makeSync(options) {
  return handler("sync", ["GET"], async ctx => {
    const params = new URL(ctx.request.url).searchParams;
    const mode = params.get("mode") ?? "projects";
    const surveyId = params.get("survey");
    const offset = params.get("offset") ?? "0";
    if (!["plan", "projects", "history"].includes(mode) ||
        !/^(0|[1-9]\d{0,4})$/.test(offset) ||
        (mode === "history" ? !uuid.test(surveyId || "") : surveyId !== null) ||
        [...params.keys()].some(key => !["mode", "survey", "offset"].includes(key) || params.getAll(key).length !== 1)) {
      throw invalidInput();
    }
    const { id, token } = await requireUser(ctx);
    const plan = await upstream(ctx, "/rest/v1/rpc/has_active_pro", { token, method: "POST", body: {} });
    if (plan.status === 401) throw unauthorized();
    if (typeof plan.data !== "boolean") throw unavailable();
    if (mode === "plan") return { pro: plan.data };
    if (!plan.data) throw new HttpError(403, "A sincronização requer o plano Pro.");

    const query = new URLSearchParams({
      select: "survey_id,revision_id,created_at,snapshot",
      owner_id: "eq." + id,
      order: "created_at.desc,revision_id.desc,survey_id.desc",
      limit: String(pageSize),
      offset,
    });
    if (surveyId !== null) query.set("survey_id", "eq." + surveyId);
    const rows = await upstream(ctx, "/rest/v1/survey_revisions?" + query, { token });
    if (rows.status === 401) throw unauthorized();
    if (!Array.isArray(rows.data)) throw unavailable();
    return { records: rows.data, nextOffset: rows.data.length === pageSize && Number(offset) + pageSize < 100000
      ? Number(offset) + pageSize : null };
  }, options);
}
