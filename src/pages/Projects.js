import { useEffect, useState, useContext } from "react";
import * as XLSX from "xlsx";
import { getProjects, getClients, getTodos } from "../services/api";
import { AuthContext } from "../context/AuthContext";
import TemplatesModal, { saveProjectAsTemplate } from "../components/ProjectTemplates";

const API_URL = process.env.REACT_APP_API_URL || "http://localhost:1337";

const PROJECT_DOT = { Todo: "bg-red-500", "In-Progress": "bg-blue-500", Done: "bg-green-500" };
const TODO_DOT = {
  todo: "bg-red-500",
  "in-progress": "bg-blue-500",
  review: "bg-yellow-500",
  done: "bg-green-500",
};
const TODO_ORDER = { review: 0, todo: 1, "in-progress": 2, done: 3 };
const PROJECT_ORDER = { "In-Progress": 0, Todo: 1, Done: 2 };

const shortDate = (iso) => {
  if (!iso) return "–";
  const [, m, d] = String(iso).split("-");
  return `${Number(d)}.${Number(m)}.`;
};

export default function Projects() {
  const { role, token } = useContext(AuthContext);
  const isSuperAdmin = role?.toLowerCase() === "backoffice manager";
  const [statusFilter, setStatusFilter] = useState("All");
  const [clientFilter, setClientFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [projects, setProjects] = useState([]);
  const [clients, setClients] = useState([]);
  const [todos, setTodos] = useState([]);
  const [expandedProject, setExpandedProject] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [notice, setNotice] = useState("");

  const handleSaveAsTemplate = async (proj) => {
    const name = window.prompt("Template name", proj.name);
    if (!name) return;
    try {
      await saveProjectAsTemplate(proj.documentId, name);
      setNotice(`Saved "${name}" as a template.`);
    } catch (err) {
      setNotice(`Failed to save template${err?.response?.status ? ` (HTTP ${err.response.status})` : ""}.`);
    }
  };
  const [form, setForm] = useState({
    name: "",
    description: "",
    clients: [],
    startDate: "",
    endDate: "",
  });

  useEffect(() => {
    fetchAllData();
  }, []);

  const fetchAllData = async () => {
    const [projectRes, clientRes, todoRes] = await Promise.all([
      getProjects(),
      getClients(),
      getTodos(),
    ]);

    const fetchedTodos = todoRes.data.data;
    const fetchedProjects = projectRes.data.data.map((project) => {
      const relatedTodos = fetchedTodos.filter((todo) => todo.project?.id === project.id);
      const allDone = relatedTodos.length > 0 && relatedTodos.every((todo) => todo.position === "done");
      const anyInProgress = relatedTodos.some((todo) => todo.position === "in-progress" || todo.position === "review");
      const anyTodo = relatedTodos.some((todo) => todo.position === "todo");

      let newPosition = "Todo";
      if (allDone) newPosition = "Done";
      else if (anyInProgress) newPosition = "In-Progress";
      else if (anyTodo) newPosition = "Todo";

      return { ...project, position: newPosition, todos: relatedTodos };
    });

    setTodos(fetchedTodos);
    setProjects(fetchedProjects);
    setClients(clientRes.data.data);
  };

  const handleExportToExcel = () => {
    const exportData = [];

    projects.forEach((project) => {
      const relatedTodos = todos.filter((todo) => todo.project?.id === project.id);
      if (relatedTodos.length === 0) {
        exportData.push({
          Project: project.name,
          Description: project.description,
          Clients: project.clients?.map((c) => c.Client).join(", ") || "N/A",
          StartDate: project.startDate,
          EndDate: project.endDate,
          Position: project.position,
          TodoTitle: "",
          TodoStatus: "",
          TodoDueDate: "",
          TodoAssignee: "",
        });
      } else {
        relatedTodos.forEach((todo) => {
          exportData.push({
            Project: project.name,
            Description: project.description,
            Clients: project.clients?.map((c) => c.Client).join(", ") || "N/A",
            StartDate: project.startDate,
            EndDate: project.endDate,
            Position: project.position,
            TodoTitle: todo.title,
            TodoStatus: todo.position,
            TodoDueDate: todo.dueDate,
            TodoAssignee: todo.assignee?.username || "Unassigned",
          });
        });
      }
    });

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Projects & Todos");
    XLSX.writeFile(workbook, "projects_and_todos.xlsx");
  };

  const handleEdit = (proj) => {
    setForm({
      name: proj.name || "",
      description: proj.description || "",
      clients: proj.clients?.map((c) => c.documentId) || [],
      startDate: proj.startDate || "",
      endDate: proj.endDate || "",
    });
    setEditingProjectId(proj.documentId);
    setModalOpen(true);
  };

  const handleClone = async (proj) => {
    try {
      // Create new project first
      const newProjectRes = await fetch(`${API_URL}/api/projects`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          data: {
            name: `${proj.name} (Copy)`,
            description: proj.description,
            clients: proj.clients.map((c) => c.documentId),
            startDate: proj.startDate,
            endDate: proj.endDate,
          },
        }),
      });
      const newProject = await newProjectRes.json();

      // Duplicate todos into new project
      const relatedTodos = todos.filter((t) => t.project?.id === proj.id);
      for (let todo of relatedTodos) {
        await fetch(`${API_URL}/api/todos`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            data: {
              title: todo.title,
              description: todo.description,
              dueDate: todo.dueDate,
              position: todo.position,
              assignee: todo.assignee?.id,
              project: newProject.data.id, // link to new project
            },
          }),
        });
      }

      fetchAllData();
    } catch (err) {
      console.error("Failed to clone project:", err);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Are you sure you want to delete this project?")) return;
    try {
      await fetch(`${API_URL}/api/projects/${id}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      await fetchAllData();
    } catch (error) {
      console.error("Failed to delete project:", error);
    }
  };

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zagreb" }).format(new Date());

  const visibleProjects = projects
    .filter((proj) => {
      const matchesStatus = statusFilter === "All" || proj.position === statusFilter;
      const clientIds = proj.clients?.map((c) => c.documentId) || [];
      const matchesClient = clientFilter === "All" || clientIds.includes(clientFilter);
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        proj.name?.toLowerCase().includes(q) ||
        proj.description?.toLowerCase().includes(q) ||
        proj.clients?.some((c) => c.Client?.toLowerCase().includes(q));
      return matchesStatus && matchesClient && matchesSearch;
    })
    .sort(
      (a, b) =>
        (PROJECT_ORDER[a.position] ?? 9) - (PROJECT_ORDER[b.position] ?? 9) ||
        String(a.endDate || "9999").localeCompare(String(b.endDate || "9999"))
    );

  return (
    <div className="py-2 sm:p-6">
      <div className="mb-4 flex flex-wrap gap-2 sm:gap-3 items-center">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="p-2 border rounded"
        >
          <option value="All">Status</option>
          <option value="Todo">Todo</option>
          <option value="In-Progress">In-Progress</option>
          <option value="Done">Done</option>
        </select>

        <select
          value={clientFilter}
          onChange={(e) => setClientFilter(e.target.value)}
          className="p-2 border rounded"
        >
          <option value="All">Clients</option>
          {clients.map((client) => (
            <option key={client.documentId} value={client.documentId}>
              {client.Client}
            </option>
          ))}
        </select>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search projects or clients"
          className="p-2 border rounded flex-1 min-w-[10rem]"
        />

        {isSuperAdmin && (
          <>
            <button
              onClick={handleExportToExcel}
              className="bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700"
            >
              ⬇️ Export to Excel
            </button>
            <button
              onClick={() => {
                setForm({ name: "", description: "", clients: [], startDate: "", endDate: "" });
                setEditingProjectId(null);
                setModalOpen(true);
              }}
              className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
            >
              + Add Project
            </button>
            <button
              onClick={() => setTemplatesOpen(true)}
              className="bg-gray-200 text-gray-800 px-4 py-2 rounded hover:bg-gray-300"
            >
              From template
            </button>
          </>
        )}
      </div>

      {notice && (
        <div className="mb-4 p-2 rounded bg-blue-50 text-sm flex justify-between gap-2">
          <span>{notice}</span>
          <button onClick={() => setNotice("")} className="text-gray-500">×</button>
        </div>
      )}

      <TemplatesModal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        clients={clients}
        onCreated={fetchAllData}
      />

      {visibleProjects.length === 0 && (
        <div className="text-sm text-gray-500 border rounded bg-white p-4 text-center">
          No projects match these filters.
        </div>
      )}

      {visibleProjects.length > 0 && (
        <ul className="border rounded bg-white divide-y overflow-hidden">
          {visibleProjects.map((proj) => {
            const projectTodos = todos.filter((todo) => todo.project?.id === proj.id);
            const count = (pos) => projectTodos.filter((t) => t.position === pos).length;
            const done = count("done");
            const review = count("review");
            const total = projectTodos.length;
            const pct = total ? Math.round((done / total) * 100) : 0;
            const late = projectTodos.filter(
              (t) => !["done", "review"].includes(t.position) && t.dueDate && t.dueDate < today
            ).length;
            const clientNames = proj.clients?.map((c) => c.Client) || [];
            const clientSummary = !clientNames.length
              ? "No clients"
              : clientNames.length <= 2
              ? clientNames.join(", ")
              : `${clientNames.slice(0, 2).join(", ")} +${clientNames.length - 2}`;
            const open = expandedProject === proj.id;
            const sortedTodos = [...projectTodos].sort(
              (a, b) =>
                (TODO_ORDER[a.position] ?? 9) - (TODO_ORDER[b.position] ?? 9) ||
                String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999"))
            );

            return (
              <li key={proj.documentId} className={open ? "bg-gray-50" : ""}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setExpandedProject(open ? null : proj.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setExpandedProject(open ? null : proj.id);
                    }
                  }}
                  className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-gray-50"
                >
                  <span
                    className={`shrink-0 w-2.5 h-2.5 rounded-full ${PROJECT_DOT[proj.position] || "bg-gray-400"}`}
                    title={proj.position}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{proj.name}</div>
                    <div className="text-xs text-gray-500 truncate">{clientSummary}</div>
                  </div>

                  <div className="hidden sm:flex items-center gap-3 shrink-0 text-xs">
                    {review > 0 && <span className="text-yellow-800 font-semibold">🔍 {review}</span>}
                    {late > 0 && <span className="text-red-600 font-semibold">Late {late}</span>}
                  </div>

                  <div className="shrink-0 w-24 sm:w-32" title={`${done} of ${total} ToDos done`}>
                    <div className="h-1.5 rounded bg-gray-200 overflow-hidden">
                      <div className="h-full bg-green-500" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5 text-right">
                      {done}/{total} done
                    </div>
                  </div>

                  <span className="text-xs text-gray-500 shrink-0 w-16 text-right hidden sm:inline">
                    {shortDate(proj.endDate)}
                  </span>
                  <span className="text-gray-400 text-xs shrink-0 w-3">{open ? "▲" : "▼"}</span>
                </div>

                {open && (
                  <div className="px-3 pb-3 pl-8 space-y-2 text-sm">
                    {proj.description && (
                      <div className="text-gray-700 whitespace-pre-line break-words">{proj.description}</div>
                    )}
                    <div className="text-xs text-gray-500">
                      {proj.startDate || "?"} → {proj.endDate || "?"} · {total} ToDos · {done} done · {review} in review
                      {late > 0 && <span className="text-red-600 font-semibold"> · {late} late</span>}
                    </div>
                    {clientNames.length > 0 && (
                      <div className="text-xs text-gray-700">
                        <strong>Clients ({clientNames.length}):</strong> {clientNames.join(", ")}
                      </div>
                    )}

                    {sortedTodos.length > 0 && (
                      <ul className="border rounded bg-white divide-y">
                        {sortedTodos.map((todo) => {
                          const isLate =
                            !["done", "review"].includes(todo.position) && todo.dueDate && todo.dueDate < today;
                          return (
                            <li key={todo.id} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                              <span className={`shrink-0 w-2 h-2 rounded-full ${TODO_DOT[todo.position] || TODO_DOT.todo}`} />
                              <span className="flex-1 min-w-0 truncate">{todo.title}</span>
                              <span className="text-gray-500 truncate max-w-[30%]">
                                {todo.assignee?.username || "Unassigned"}
                              </span>
                              <span className={`shrink-0 w-14 text-right ${isLate ? "text-red-600 font-semibold" : "text-gray-500"}`}>
                                {shortDate(todo.dueDate)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {isSuperAdmin && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                        <button onClick={() => handleEdit(proj)} className="text-blue-600 text-sm font-medium">
                          Edit
                        </button>
                        <button onClick={() => handleClone(proj)} className="text-yellow-600 text-sm">
                          Clone
                        </button>
                        <button onClick={() => handleSaveAsTemplate(proj)} className="text-gray-600 text-sm">
                          Save as template
                        </button>
                        <button onClick={() => handleDelete(proj.documentId)} className="text-red-600 text-sm ml-auto">
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {modalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-40 z-50 flex justify-center items-start sm:items-center p-3 sm:p-6 overflow-y-auto">
          <div className="bg-white w-full max-w-md rounded-lg shadow-lg p-4 sm:p-6 relative my-4 sm:my-0">
            <button
              onClick={() => setModalOpen(false)}
              className="absolute top-2 right-2 w-9 h-9 flex items-center justify-center text-gray-400 hover:text-gray-700 text-2xl"
            >
              &times;
            </button>
            <h2 className="text-xl font-semibold mb-4">
              {editingProjectId ? "Edit Project" : "Add Project"}
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();

                const url = editingProjectId
                  ? `${API_URL}/api/projects/${editingProjectId}`
                  : `${API_URL}/api/projects`;

                const payload = {
                  name: form.name,
                  description: form.description,
                  clients: form.clients,
                  startDate: form.startDate,
                  endDate: form.endDate,
                };

                // preserve todos on edit
                if (editingProjectId) {
                  const projectToEdit = projects.find((p) => p.documentId === editingProjectId);
                  if (projectToEdit?.todos) {
                    payload.todos = projectToEdit.todos.map((t) => t.documentId);
                  }
                }

                try {
                  await fetch(url, {
                    method: editingProjectId ? "PUT" : "POST",
                    headers: {
                      "Content-Type": "application/json",
                      Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify({ data: payload }),
                  });

                  await fetchAllData();
                  setModalOpen(false);
                  setForm({ name: "", description: "", clients: [], startDate: "", endDate: "" });
                  setEditingProjectId(null);
                } catch (err) {
                  console.error("Failed to save project:", err);
                }
              }}
              className="space-y-4"
            >
              <input
                type="text"
                className="w-full border p-2 rounded"
                placeholder="Project Name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
              <textarea
                className="w-full border p-2 rounded"
                placeholder="Description"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                required
              />
                <div className="border rounded p-3 max-h-40 overflow-y-auto space-y-2">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-sm font-medium text-gray-700">
                    Select Clients ({form.clients.length}/{clients.length})
                  </p>
                  {clients.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setForm({
                          ...form,
                          clients:
                            form.clients.length === clients.length
                              ? []
                              : clients.map((c) => c.documentId || c.id),
                        })
                      }
                      className="text-xs text-blue-600 underline"
                    >
                      {form.clients.length === clients.length ? "Clear all" : "Select all"}
                    </button>
                  )}
                </div>
                {clients.map((client) => (
                  <label
                    key={client.documentId || client.id}
                    className="flex items-center space-x-2 cursor-pointer hover:bg-gray-50 p-1 rounded"
                  >
                    <input
                      type="checkbox"
                      value={client.documentId || client.id}
                      checked={form.clients.includes(client.documentId || client.id)}
                      onChange={(e) => {
                        const value = e.target.value;
                        if (form.clients.includes(value)) {
                          setForm({
                            ...form,
                            clients: form.clients.filter((c) => c !== value),
                          });
                        } else {
                          setForm({ ...form, clients: [...form.clients, value] });
                        }
                      }}
                      className="rounded text-blue-600"
                    />
                    <span className="text-gray-800">{client.Client}</span>
                  </label>
                ))}
              </div>
              <input
                type="date"
                className="w-full border p-2 rounded"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                required
              />
              <input
                type="date"
                className="w-full border p-2 rounded"
                value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                required
              />
              <button type="submit" className="bg-blue-600 text-white w-full py-2 rounded">
                {editingProjectId ? "Update Project" : "Create Project"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
