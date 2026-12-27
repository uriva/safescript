// Task 7: HTTP mini-app with auth, body validation, and storage (TypeScript)
// Standalone Request -> Response handler with parity to createHttpHandler + 07_http_mini_app.ss.

export type Note = {
  readonly id: string;
  readonly title: string;
  readonly priority: "low" | "medium" | "high";
  readonly createdBy: string;
};

export type NoteStore = {
  readonly loadNote: (id: string) => Promise<Note | null>;
  readonly saveNote: (note: Note) => Promise<void>;
  readonly loadAllNotes: () => Promise<readonly Note[]>;
};

const jsonRes = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const VALID_PRIORITIES = ["low", "medium", "high"] as const;
const noteByIdPattern = new URLPattern({ pathname: "/notes/:id" });
const notesPattern = new URLPattern({ pathname: "/notes" });

const authenticate = (
  req: Request,
): { readonly ok: true; readonly caller: string } | {
  readonly ok: false;
  readonly response: Response;
} => {
  const header = req.headers.get("authorization") ?? "";
  if (header !== "Bearer dev-token-synthetic") {
    return { ok: false, response: jsonRes(401, { error: "unauthorized" }) };
  }
  return { ok: true, caller: "admin" };
};

const validateNoteBody = (
  raw: unknown,
):
  | {
    readonly ok: true;
    readonly title: string;
    readonly priority: Note["priority"];
  }
  | { readonly ok: false; readonly message: string } => {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "Request body must be a JSON object" };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.title === undefined) {
    return { ok: false, message: "title: is required" };
  }
  if (typeof obj.title !== "string") {
    return { ok: false, message: "title: expected string" };
  }
  const title = obj.title.trim();
  if (title.length < 1) {
    return { ok: false, message: "title: must be at least 1 characters" };
  }
  if (title.length > 80) {
    return { ok: false, message: "title: must be at most 80 characters" };
  }
  if (obj.priority === undefined) {
    return { ok: false, message: "priority: is required" };
  }
  if (!VALID_PRIORITIES.includes(obj.priority as Note["priority"])) {
    return {
      ok: false,
      message: `priority: must be one of ${VALID_PRIORITIES.join(", ")}`,
    };
  }
  return {
    ok: true,
    title,
    priority: obj.priority as Note["priority"],
  };
};

export const createTsNotesHandler = (
  store: NoteStore,
): (req: Request) => Promise<Response> =>
async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  const byId = noteByIdPattern.exec(url);

  if (req.method === "POST" && byId) {
    const auth = authenticate(req);
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(byId.pathname.groups.id ?? "");
    const rawText = await req.text();
    const parsed = (() => {
      if (!rawText) return { ok: true as const, value: null };
      try {
        return { ok: true as const, value: JSON.parse(rawText) as unknown };
      } catch {
        return { ok: false as const, value: null };
      }
    })();
    if (!parsed.ok) {
      return jsonRes(400, {
        error: {
          code: "invalid_json",
          message: "Request body must be valid JSON",
        },
      });
    }
    const validated = validateNoteBody(parsed.value);
    if (!validated.ok) {
      return jsonRes(400, {
        error: { code: "validation_error", message: validated.message },
      });
    }
    const existing = await store.loadNote(id);
    if (existing !== null) {
      return jsonRes(409, { error: "already_exists", id });
    }
    const note: Note = {
      id,
      title: validated.title,
      priority: validated.priority,
      createdBy: auth.caller,
    };
    await store.saveNote(note);
    return jsonRes(201, note);
  }

  if (req.method === "GET" && byId) {
    const auth = authenticate(req);
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(byId.pathname.groups.id ?? "");
    const found = await store.loadNote(id);
    if (found === null) {
      return jsonRes(404, { error: "not_found", id });
    }
    return jsonRes(200, found);
  }

  if (req.method === "GET" && notesPattern.exec(url)) {
    const auth = authenticate(req);
    if (!auth.ok) return auth.response;

    const all = await store.loadAllNotes();
    const priority = url.searchParams.get("priority") ?? "";
    const filtered = priority === ""
      ? all
      : all.filter((n) => n.priority === priority);
    const sorted = [...filtered].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    );
    return jsonRes(200, { notes: sorted, count: sorted.length });
  }

  return jsonRes(404, { error: "Not found", code: "NOT_FOUND" });
};
