// Task 7: HTTP mini-app with auth, bodySchema validation, and storage (Safescript)
// Hosted via createRuntime + createHttpHandler; GET routes declare readOnly: true.

routes = () => [
  {
    method: "POST",
    path: "/notes/:id",
    module: "07_http_mini_app.ss",
    fn: "createNote",
    auth: "bearer",
    bodySchema: {
      title: { type: "string", trim: true, min: 1, max: 80, required: true },
      priority: { enum: ["low", "medium", "high"], required: true },
    },
  },
  {
    method: "GET",
    path: "/notes/:id",
    module: "07_http_mini_app.ss",
    fn: "getNote",
    auth: "bearer",
    readOnly: true,
  },
  {
    method: "GET",
    path: "/notes",
    module: "07_http_mini_app.ss",
    fn: "listNotes",
    auth: "bearer",
    readOnly: true,
  },
]

authorize = (headers) => {
  header = headers["authorization"] ?? ""
  if header != "Bearer dev-token-synthetic" {
    return { ok: false, status: 401, body: { error: "unauthorized" } }
  }
  return { ok: true, context: { caller: "admin" } }
}

createNote = (params, body, caller) => {
  existing = loadNote({ id: params.id })
  if existing.found {
    return { status: 409, body: { error: "already_exists", id: params.id } }
  }
  note = {
    id: params.id,
    title: body.title,
    priority: body.priority,
    createdBy: caller,
  }
  saveNote({ note })
  return { status: 201, body: note }
}

getNote = (params) => {
  res = loadNote({ id: params.id })
  if !res.found {
    return { status: 404, body: { error: "not_found", id: params.id } }
  }
  return { status: 200, body: res.note }
}

listNotes = (query) => {
  all = loadAllNotes({}).notes
  priority = query.priority ?? ""
  filtered = priority == "" ? all : filter((n) => n.priority == priority, all)
  sorted = sortBy((n) => n.id, filtered)
  return { status: 200, body: { notes: sorted, count: sorted.length } }
}
